import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { MFA_SETUP_TOKEN_KIND, MFA_VERIFY_TOKEN_KIND, databaseFingerprint, hasForeignTenantData, isMfaEnrollmentOpen } from './p0-security.ts'

const secret = 'test-secret-that-is-long-enough-for-hmac'

describe('MFA token purposes', () => {
  it('keeps setup and verify as different token kinds', () => {
    expect(MFA_SETUP_TOKEN_KIND).not.toBe(MFA_VERIFY_TOKEN_KIND)
  })

  it('only opens enrollment while MFA is not active', () => {
    expect(isMfaEnrollmentOpen(false, null)).toBe(true)
    expect(isMfaEnrollmentOpen(false, 'encrypted')).toBe(true)
    expect(isMfaEnrollmentOpen(true, null)).toBe(true)
    // Conta com MFA ativo: setup fechado, mesmo com a senha correta.
    expect(isMfaEnrollmentOpen(true, 'encrypted')).toBe(false)
  })
})

describe('databaseFingerprint', () => {
  it('recognizes the same database across credentials, query and explicit port', () => {
    const first = databaseFingerprint('postgresql://alice:secret-a@dpg-example-a/brubar_tenant?sslmode=require', secret)
    const second = databaseFingerprint('postgresql://bob:secret-b@dpg-example-a:5432/brubar_tenant?connection_limit=5', secret)
    expect(first).toBeDefined()
    expect(second).toBe(first)
  })

  it('separates different databases, hosts and ports', () => {
    const base = databaseFingerprint('postgresql://user:pass@dpg-example-a/brubar_a', secret)
    expect(databaseFingerprint('postgresql://user:pass@dpg-example-a/brubar_b', secret)).not.toBe(base)
    expect(databaseFingerprint('postgresql://user:pass@dpg-example-b/brubar_a', secret)).not.toBe(base)
    expect(databaseFingerprint('postgresql://user:pass@dpg-example-a:5433/brubar_a', secret)).not.toBe(base)
  })

  it('does not leak credentials and rejects non-Postgres values', () => {
    const fingerprint = databaseFingerprint('postgresql://alice:super-secret@dpg-example-a/brubar_a', secret)
    expect(fingerprint).not.toContain('super-secret')
    expect(fingerprint).not.toContain('alice')
    expect(databaseFingerprint('https://example.com/brubar_a', secret)).toBeUndefined()
    expect(databaseFingerprint('not a url', secret)).toBeUndefined()
    expect(databaseFingerprint('postgresql://user:pass@dpg-example-a/', secret)).toBeUndefined()
  })
})

describe('hasForeignTenantData', () => {
  it('accepts a fresh database and the tenant own markers', () => {
    expect(hasForeignTenantData('tenant-a', [], [])).toBe(false)
    expect(hasForeignTenantData('tenant-a', ['user-tenant-a'], ['tenant-a'])).toBe(false)
  })

  it('flags another tenant admin user or sync history', () => {
    expect(hasForeignTenantData('tenant-a', ['user-tenant-b'], [])).toBe(true)
    expect(hasForeignTenantData('tenant-a', [], ['tenant-b'])).toBe(true)
  })
})

describe('public QR routes', () => {
  it('only lets the QR customer confirm receipt of a READY order', () => {
    // O consumidor confirma o recebimento ("Recebi meu pedido"), mas a rota
    // pública só conclui pedido que a cozinha já marcou como READY.
    const server = readFileSync(new URL('./index.ts', import.meta.url), 'utf8')
    expect(server).toContain("app.post('/api/public/:slug/orders/:orderId/complete'")
    expect(server).toContain("order.productionStatus !== 'READY'")
    expect(server).toContain("app.get('/api/public/:slug/orders/:orderId'")
  })
})
