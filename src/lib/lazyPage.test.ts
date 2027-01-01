import { describe, expect, it, vi } from 'vitest';
import { lazyPage, pageSegment, prefetchPage } from './lazyPage';

describe('lazyPage', () => {
  it('以網址第一段對應頁面', () => {
    expect(pageSegment('/')).toBe('');
    expect(pageSegment('/stock/2330.TW')).toBe('stock');
    expect(pageSegment('settings/data')).toBe('settings');
  });

  it('預先載入只呼叫對應的頁面', async () => {
    const a = vi.fn().mockResolvedValue({ default: () => null });
    const b = vi.fn().mockResolvedValue({ default: () => null });
    lazyPage('a', a, 'A');
    lazyPage('b', b, 'B');
    await prefetchPage('/a/1');
    expect(a).toHaveBeenCalledTimes(1);
    expect(b).not.toHaveBeenCalled();
  });

  it('預先載入失敗或網址不存在時不會丟出錯誤', async () => {
    lazyPage('broken', () => Promise.reject(new Error('offline')), 'Broken');
    await expect(prefetchPage('/broken')).resolves.toBeUndefined();
    await expect(prefetchPage('/nowhere')).resolves.toBeUndefined();
  });
});
