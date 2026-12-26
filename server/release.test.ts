import { describe, expect, it } from 'vitest'
import { releaseRevision, validateRemoteStage } from './release.ts'

const staging = {
  BRUBAR_STAGE: 'staging', NODE_ENV: 'production', RENDER_GIT_COMMIT: 'a'.repeat(40),
  WEB_ORIGIN: 'https://web.qa.example.test', DATABASE_URL: 'postgresql://db.example.test/brubar_staging',
}
describe('remote staging', () => {
  it('accepts isolated settings and identifies the build', () => {
    expect(() => validateRemoteStage(staging)).not.toThrow()
    expect(releaseRevision(staging)).toBe(staging.RENDER_GIT_COMMIT)
    expect(releaseRevision({})).toBeNull()
  })
  it.each([
    { DATABASE_URL: 'postgresql://db.example.test/brubar' },
    { WEB_ORIGIN: 'https://brubar-web.onrender.com' },
    { WEB_ORIGIN: 'https://brubar-api.onrender.com' },
    { WEB_ORIGIN: 'http://web.qa.example.test' },
    { RENDER_GIT_COMMIT: 'unknown' },
    { PAYMENT_WEBHOOK_PROVIDER: 'TEST' },
    { SHARED_POSTGRES_ADMIN_URL: 'configured' },
    { NODE_ENV: 'staging' },
  ])('rejects incorrect settings %o', invalid => {
    expect(() => validateRemoteStage({ ...staging, ...invalid })).toThrow()
  })
})
