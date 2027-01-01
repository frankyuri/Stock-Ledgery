import crypto from 'node:crypto';

/**
 * 驗證 LINE Webhook 簽章：以 channel secret 對「原始 body」計算 HMAC-SHA256。
 * 不可使用重新序列化的 JSON，空白或跳脫字元不同就會驗證失敗。
 */
export function verifyLineSignature(
  rawBody: Buffer,
  signature: string | string[] | undefined,
  channelSecret: string
): boolean {
  if (!channelSecret || typeof signature !== 'string') return false;
  const expected = crypto.createHmac('sha256', channelSecret).update(rawBody).digest();
  const received = Buffer.from(signature, 'base64');
  return received.length === expected.length && crypto.timingSafeEqual(received, expected);
}
