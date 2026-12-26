import { afterEach, describe, expect, it, vi } from 'vitest'

vi.mock('@prisma/client', () => ({
  PrismaClient: class {
    $queryRawUnsafe() { return Promise.resolve([{ database: 'same_database', current_user: 'test_user' }]) }
    $disconnect() { return Promise.resolve() }
  },
}))

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllEnvs()
})

describe('staging cross-tenant pilot', () => {
  it('does not report isolation as passed just because two sessions connect', async () => {
    vi.stubEnv('STAGING_DATABASE_A_URL', 'postgresql://test:test@localhost/test')
    vi.stubEnv('STAGING_DATABASE_B_URL', 'postgresql://test:test@localhost/test')
    const output = vi.spyOn(console, 'log').mockImplementation(() => {})
    const previousExitCode = process.exitCode
    try {
      await import('./staging-cross-tenant-pilot.mjs')
      expect(JSON.parse(output.mock.calls[0][0])).toMatchObject({ status: 'INCONCLUSIVE' })
      expect(process.exitCode).toBe(1)
    } finally {
      process.exitCode = previousExitCode
    }
  })
})