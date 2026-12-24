import { describe, expect, it } from 'vitest'
import { base32Encode, totpCode, verifyTotp } from './totp.ts'

describe('TOTP MFA', () => {
  it('matches the RFC 6238 SHA-1 test vector truncated to six digits', () => {
    const secret = base32Encode(Buffer.from('12345678901234567890'))
    expect(totpCode(secret, 59_000)).toBe('287082')
    expect(verifyTotp(secret, '287082', 59_000)).toBe(true)
    expect(verifyTotp(secret, '287083', 59_000)).toBe(false)
  })

  it('accepts the current code and rejects malformed codes', () => {
    const secret = base32Encode(Buffer.from('brubar-master-mfa-test'))
    const now = Date.parse('2026-12-12T21:47:00.000Z')
    const code = totpCode(secret, now)
    expect(verifyTotp(secret, code, now)).toBe(true)
    expect(verifyTotp(secret, 'abc123', now)).toBe(false)
  })

  it('accepts one adjacent time step for clock drift', () => {
    const secret = base32Encode(Buffer.from('brubar-mfa-drift-test'))
    const now = Date.parse('2026-12-12T21:47:00.000Z')
    const code = totpCode(secret, now - 30_000)
    expect(verifyTotp(secret, code, now)).toBe(true)
  })

  it('rejects codes outside the accepted window', () => {
    const secret = base32Encode(Buffer.from('brubar-mfa-window-test'))
    const now = Date.parse('2026-12-12T21:47:00.000Z')
    const code = totpCode(secret, now - 90_000)
    expect(verifyTotp(secret, code, now)).toBe(false)
  })
})
