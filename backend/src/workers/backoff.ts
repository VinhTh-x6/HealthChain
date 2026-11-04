/**
 * Exponential backoff có jitter: `min(base · 2^attempt, max)` cộng ngẫu nhiên tối đa 20%
 * (tránh mọi job cùng thử lại một lúc sau sự cố mạng).
 */
export function computeBackoffMs(attempt: number, baseMs: number, maxMs: number, random: () => number = Math.random): number {
  const exp = Math.min(maxMs, baseMs * 2 ** Math.max(0, attempt));
  return Math.round(exp + exp * 0.2 * random());
}
