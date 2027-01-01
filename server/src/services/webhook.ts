import dns from 'node:dns/promises';
import https from 'node:https';
import { BlockList, isIP, type LookupFunction } from 'node:net';

/**
 * 使用者自訂 Webhook 的安全發送（防 SSRF）
 *
 * 只允許 https 與公開位址；DNS 只解析一次，檢查通過後直接連到該位址，
 * 因此對方無法在檢查與連線之間改變 DNS 結果。不跟隨任何轉址。
 */

const TIMEOUT_MS = 5_000;
const MAX_URL_LENGTH = 512;

export interface ResolvedAddress {
  address: string;
  family: number;
}

export type Resolver = (hostname: string) => Promise<ResolvedAddress[]>;

/** 網址不符合安全規則；訊息可直接顯示給使用者 */
export class WebhookUrlError extends Error {}

const blockedV4 = new BlockList();
for (const [net, prefix] of [
  ['0.0.0.0', 8], // 本機網路
  ['10.0.0.0', 8], // 私有
  ['100.64.0.0', 10], // CGNAT
  ['127.0.0.0', 8], // loopback
  ['169.254.0.0', 16], // link-local（含雲端 metadata）
  ['172.16.0.0', 12], // 私有
  ['192.0.0.0', 24], // IETF 保留
  ['192.0.2.0', 24], // 文件範例
  ['192.88.99.0', 24], // 6to4 relay
  ['192.168.0.0', 16], // 私有
  ['198.18.0.0', 15], // 效能測試
  ['198.51.100.0', 24], // 文件範例
  ['203.0.113.0', 24], // 文件範例
  ['224.0.0.0', 4], // multicast
  ['240.0.0.0', 4], // 保留與廣播
] as const) {
  blockedV4.addSubnet(net, prefix, 'ipv4');
}

// IPv6 採正面表列：只有 2000::/3 是全球單播，ULA、link-local、multicast、
// loopback、IPv4-mapped 與 NAT64 都在範圍之外
const globalV6 = new BlockList();
globalV6.addSubnet('2000::', 3, 'ipv6');

const blockedV6 = new BlockList();
for (const [net, prefix] of [
  ['2001::', 23], // IETF 保留（含 Teredo）
  ['2001:db8::', 32], // 文件範例
  ['2002::', 16], // 6to4，可夾帶私有 IPv4
  ['3fff::', 20], // 文件範例
] as const) {
  blockedV6.addSubnet(net, prefix, 'ipv6');
}

export function isPublicAddress(address: string): boolean {
  switch (isIP(address)) {
    case 4:
      return !blockedV4.check(address, 'ipv4');
    case 6:
      return (
        !address.includes('%') &&
        globalV6.check(address, 'ipv6') &&
        !blockedV6.check(address, 'ipv6')
      );
    default:
      return false;
  }
}

/** 只檢查網址格式，不做 DNS 查詢 */
export function parseWebhookUrl(raw: string): URL {
  if (raw.length > MAX_URL_LENGTH) {
    throw new WebhookUrlError(`Webhook 網址最多 ${MAX_URL_LENGTH} 個字元`);
  }
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new WebhookUrlError('Webhook 網址格式不正確');
  }
  if (url.protocol !== 'https:') {
    throw new WebhookUrlError('Webhook 網址必須以 https:// 開頭');
  }
  if (url.username || url.password) {
    throw new WebhookUrlError('Webhook 網址不可包含帳號或密碼');
  }
  return url;
}

const systemResolver: Resolver = (hostname) => dns.lookup(hostname, { all: true });

/** 解析主機並確認所有位址都是公開位址，回傳之後連線要使用的那一個 */
export async function resolveWebhookTarget(
  url: URL,
  resolver: Resolver = systemResolver
): Promise<ResolvedAddress> {
  const hostname = url.hostname.replace(/^\[|\]$/g, '');
  const family = isIP(hostname);

  let addresses: ResolvedAddress[];
  if (family) {
    addresses = [{ address: hostname, family }];
  } else {
    try {
      addresses = await withTimeout(resolver(hostname));
    } catch {
      throw new WebhookUrlError('無法解析 Webhook 主機名稱');
    }
  }

  if (addresses.length === 0) throw new WebhookUrlError('無法解析 Webhook 主機名稱');
  if (!addresses.every((a) => isPublicAddress(a.address))) {
    throw new WebhookUrlError('Webhook 網址不可指向內部或保留的網路位址');
  }
  return addresses[0];
}

/** 儲存設定前的完整檢查 */
export async function assertWebhookUrl(raw: string, resolver?: Resolver): Promise<void> {
  await resolveWebhookTarget(parseWebhookUrl(raw), resolver);
}

/** 忽略主機名稱，一律回傳已檢查過的位址 */
export function pinnedLookup(target: ResolvedAddress): LookupFunction {
  return (_hostname, options, callback) => {
    if (options.all) callback(null, [target]);
    else callback(null, target.address, target.family);
  };
}

/** 以 JSON POST 到 Webhook；非 2xx（包含轉址）一律視為失敗 */
export async function postWebhook(
  raw: string,
  payload: unknown,
  deps: { resolver?: Resolver; request?: typeof https.request } = {}
): Promise<void> {
  const url = parseWebhookUrl(raw);
  const target = await resolveWebhookTarget(url, deps.resolver);
  const body = Buffer.from(JSON.stringify(payload));
  const request = deps.request ?? https.request;

  await new Promise<void>((resolve, reject) => {
    const req = request(
      url,
      {
        method: 'POST',
        agent: false, // 不重用連線，確保每次都經過上面的檢查
        lookup: pinnedLookup(target),
        signal: AbortSignal.timeout(TIMEOUT_MS),
        headers: {
          'Content-Type': 'application/json',
          'Content-Length': body.length,
          'User-Agent': 'Stocktify-Webhook/1.0',
        },
      },
      (res) => {
        const status = res.statusCode ?? 0;
        res.destroy(); // 不需要回應內容，也避免對方持續傳送資料
        if (status >= 200 && status < 300) resolve();
        else reject(new Error(`Webhook 回應 HTTP ${status}`));
      }
    );
    req.on('error', (err) =>
      reject(err.name === 'TimeoutError' || err.name === 'AbortError' ? new Error('Webhook 連線逾時') : err)
    );
    req.end(body);
  });
}

function withTimeout<T>(promise: Promise<T>): Promise<T> {
  let timer: NodeJS.Timeout;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error('timeout')), TIMEOUT_MS);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}
