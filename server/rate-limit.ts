type RateLimitEntry = { count: number; resetAt: number }

export class InMemoryRateLimiter {
  private readonly entries = new Map<string, RateLimitEntry>()
  private readonly now: () => number

  constructor(now = () => Date.now()) {
    this.now = now
  }

  check(key: string, limit: number, windowMs: number) {
    const now = this.now()
    const current = this.entries.get(key)
    if (!current || current.resetAt <= now) {
      this.entries.set(key, { count: 1, resetAt: now + windowMs })
      return { allowed: true, remaining: limit - 1, retryAfterSeconds: 0 }
    }
    if (current.count >= limit) {
      return {
        allowed: false,
        remaining: 0,
        retryAfterSeconds: Math.max(1, Math.ceil((current.resetAt - now) / 1000)),
      }
    }
    current.count += 1
    return { allowed: true, remaining: limit - current.count, retryAfterSeconds: 0 }
  }

  clear() {
    this.entries.clear()
  }
}
