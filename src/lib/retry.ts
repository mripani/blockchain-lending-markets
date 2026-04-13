// src/lib/retry.ts
// Small retry helper for transient RPC failures. Exponential backoff:
// baseDelayMs * 4^(attempt-1). Default attempts = 3, base = 100ms.
// Total worst-case wait: 100 + 400 = 500ms of sleep plus 3 call durations.

export type RetryOptions = {
  attempts?: number;
  baseDelayMs?: number;
};

export async function withRetry<T>(
  fn: () => Promise<T>,
  opts: RetryOptions = {},
): Promise<T> {
  const attempts = opts.attempts ?? 3;
  const baseDelayMs = opts.baseDelayMs ?? 100;

  let lastError: unknown;
  for (let i = 0; i < attempts; i++) {
    try {
      return await fn();
    } catch (err) {
      lastError = err;
      if (i < attempts - 1) {
        const delay = baseDelayMs * Math.pow(4, i);
        await new Promise((resolve) => setTimeout(resolve, delay));
      }
    }
  }
  throw lastError;
}
