import { describe, expect, it } from 'vitest'
import { InMemoryRateLimiter } from './rate-limit.ts'

describe('InMemoryRateLimiter', () => {
  it('blocks repeated login attempts after the configured limit', () => {
    let now = 1_000
    const limiter = new InMemoryRateLimiter(() => now)
    expect(limiter.check('tenant-login:test', 3, 60_000).allowed).toBe(true)
    expect(limiter.check('tenant-login:test', 3, 60_000).allowed).toBe(true)
    expect(limiter.check('tenant-login:test', 3, 60_000).allowed).toBe(true)
    expect(limiter.check('tenant-login:test', 3, 60_000)).toMatchObject({ allowed: false, remaining: 0 })
  })

  it('resets a blocked key after the window expires', () => {
    let now = 1_000
    const limiter = new InMemoryRateLimiter(() => now)
    limiter.check('crm-login:test', 1, 10_000)
    expect(limiter.check('crm-login:test', 1, 10_000).allowed).toBe(false)
    now += 10_001
    expect(limiter.check('crm-login:test', 1, 10_000)).toMatchObject({ allowed: true, remaining: 0 })
  })

  it('prunes expired keys instead of growing forever with rotating emails', () => {
    let now = 1_000
    const limiter = new InMemoryRateLimiter(() => now)
    for (let i = 0; i < 10_001; i += 1) limiter.check(`equipe-login:t:user${i}@bar.com:1.2.3.4`, 10, 60_000)
    expect(limiter.size).toBe(10_001)
    now += 60_001
    limiter.check('equipe-login:t:novo@bar.com:1.2.3.4', 10, 60_000)
    expect(limiter.size).toBe(1)
  })

  it('isolates rate-limit counters by key', () => {
    const limiter = new InMemoryRateLimiter(() => 1_000)
    limiter.check('tenant-login:a', 1, 60_000)
    expect(limiter.check('tenant-login:a', 1, 60_000).allowed).toBe(false)
    expect(limiter.check('tenant-login:b', 1, 60_000).allowed).toBe(true)
  })
})
