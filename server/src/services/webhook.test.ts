import http from 'node:http';
import type https from 'node:https';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, it, expect, vi } from 'vitest';
import {
  WebhookUrlError,
  assertWebhookUrl,
  isPublicAddress,
  parseWebhookUrl,
  pinnedLookup,
  postWebhook,
  type Resolver,
} from './webhook.js';

const resolvesTo =
  (...addresses: string[]): Resolver =>
  async () =>
    addresses.map((address) => ({ address, family: address.includes(':') ? 6 : 4 }));

describe('isPublicAddress', () => {
  it.each([
    '0.0.0.0',
    '10.1.2.3',
    '100.64.0.1',
    '127.0.0.1',
    '169.254.169.254',
    '172.16.0.1',
    '172.31.255.255',
    '192.168.1.1',
    '198.18.0.1',
    '224.0.0.1',
    '255.255.255.255',
    '::',
    '::1',
    '::ffff:127.0.0.1',
    '::ffff:8.8.8.8',
    '::ffff:7f00:1',
    '64:ff9b::7f00:1',
    'fc00::1',
    'fd12:3456::1',
    'fe80::1',
    'fe80::1%eth0',
    'ff02::1',
    '2001:db8::1',
    '2002:7f00:1::',
    'not-an-ip',
  ])('拒絕 %s', (address) => {
    expect(isPublicAddress(address)).toBe(false);
  });

  it.each(['8.8.8.8', '172.32.0.1', '100.128.0.1', '2606:4700:4700::1111', '2404:6800::1'])(
    '允許 %s',
    (address) => {
      expect(isPublicAddress(address)).toBe(true);
    }
  );
});

describe('parseWebhookUrl', () => {
  it.each([
    'http://example.com/hook',
    'ftp://example.com',
    'https://user:pass@example.com',
    'https://user@example.com',
    'example.com/hook',
    `https://example.com/${'a'.repeat(512)}`,
  ])('拒絕 %s', (url) => {
    expect(() => parseWebhookUrl(url)).toThrow(WebhookUrlError);
  });
});

describe('assertWebhookUrl', () => {
  it('允許解析到公開位址的主機', async () => {
    await expect(
      assertWebhookUrl('https://hooks.example.com/a', resolvesTo('93.184.216.34'))
    ).resolves.toBeUndefined();
  });

  it.each([
    'https://127.0.0.1/',
    'https://2130706433/', // 127.0.0.1 的十進位寫法
    'https://0x7f.1/',
    'https://[::1]/',
    'https://[::ffff:10.0.0.1]/',
    'https://169.254.169.254/latest/meta-data',
  ])('拒絕直接填寫內部位址 %s', async (url) => {
    const resolver = vi.fn(resolvesTo('8.8.8.8'));
    await expect(assertWebhookUrl(url, resolver)).rejects.toThrow(WebhookUrlError);
    expect(resolver).not.toHaveBeenCalled();
  });

  it('任何一個解析結果是內部位址就拒絕', async () => {
    await expect(
      assertWebhookUrl('https://evil.example', resolvesTo('8.8.8.8', '10.0.0.1'))
    ).rejects.toThrow(WebhookUrlError);
  });

  it('無法解析時拒絕', async () => {
    await expect(assertWebhookUrl('https://nope.example', resolvesTo())).rejects.toThrow(
      WebhookUrlError
    );
    await expect(
      assertWebhookUrl('https://nope.example', () => Promise.reject(new Error('ENOTFOUND')))
    ).rejects.toThrow('無法解析');
  });
});

describe('pinnedLookup', () => {
  it('無論查詢哪個主機都回傳已檢查過的位址', () => {
    const lookup = pinnedLookup({ address: '8.8.8.8', family: 4 });
    const single = vi.fn();
    const all = vi.fn();
    lookup('rebind.example', {}, single);
    lookup('rebind.example', { all: true }, all);
    expect(single).toHaveBeenCalledWith(null, '8.8.8.8', 4);
    expect(all).toHaveBeenCalledWith(null, [{ address: '8.8.8.8', family: 4 }]);
  });
});

describe('postWebhook', () => {
  let server: http.Server | undefined;
  afterEach(() => void server?.close());

  /** 把原本要送往外部的請求導到本機測試伺服器，並記錄實際使用的連線選項 */
  async function setup(handler: http.RequestListener) {
    server = http.createServer(handler);
    await new Promise<void>((resolve) => server!.listen(0, '127.0.0.1', resolve));
    const { port } = server.address() as AddressInfo;
    const seen: https.RequestOptions[] = [];
    const request = ((url: URL, options: https.RequestOptions, cb: any) => {
      seen.push(options);
      return http.request(
        { ...options, host: '127.0.0.1', port, path: url.pathname, lookup: undefined },
        cb
      );
    }) as unknown as typeof https.request;
    return { request, seen };
  }

  it('以 JSON 送出，且 DNS 只解析一次並固定連線位址', async () => {
    let body = '';
    const { request, seen } = await setup((req, res) => {
      req.on('data', (chunk) => (body += chunk));
      req.on('end', () => res.writeHead(204).end());
    });
    // 第二次查詢會換成內部位址（DNS rebinding）
    const resolver = vi
      .fn<Resolver>()
      .mockImplementationOnce(resolvesTo('8.8.8.8'))
      .mockImplementation(resolvesTo('127.0.0.1'));

    await postWebhook('https://hooks.example.com/x', { text: '測試' }, { resolver, request });

    expect(JSON.parse(body)).toEqual({ text: '測試' });
    expect(resolver).toHaveBeenCalledTimes(1);
    const connected = vi.fn();
    seen[0].lookup!('hooks.example.com', {}, connected);
    expect(connected).toHaveBeenCalledWith(null, '8.8.8.8', 4);
  });

  it('不跟隨轉址', async () => {
    let hits = 0;
    const { request } = await setup((_req, res) => {
      hits += 1;
      res.writeHead(302, { Location: '/internal' }).end();
    });
    await expect(
      postWebhook('https://hooks.example.com/x', {}, { resolver: resolvesTo('8.8.8.8'), request })
    ).rejects.toThrow('HTTP 302');
    expect(hits).toBe(1);
  });

  it('送出前會重新檢查，解析到內部位址就不連線', async () => {
    const request = vi.fn() as unknown as typeof https.request;
    await expect(
      postWebhook('https://hooks.example.com/x', {}, { resolver: resolvesTo('10.0.0.1'), request })
    ).rejects.toThrow(WebhookUrlError);
    expect(request).not.toHaveBeenCalled();
  });
});
