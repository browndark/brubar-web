import { describe, expect, it } from 'vitest'
import { buildSharedTenantDatabaseUrl, buildTenantDatabaseName, normalizeRenderInternalDatabaseUrl, normalizeTenantDatabaseUrl } from './database-url.ts'

describe('normalizeRenderInternalDatabaseUrl', () => {
  it('requires TLS for a Render internal PostgreSQL URL', () => {
    expect(normalizeRenderInternalDatabaseUrl('postgresql://user:password@dpg-example-a/database')).toBe('postgresql://user:password@dpg-example-a/database?sslmode=require')
  })

  describe('normalizeTenantDatabaseUrl', () => {
    it('allows authenticated loopback databases only in development', () => {
      const url = 'postgresql://test:secret@127.0.0.1:5432/brubar_test'
      expect(normalizeTenantDatabaseUrl(url, 'development')).toBe(url)
      expect(normalizeTenantDatabaseUrl(url, 'staging')).toBe(url)
      expect(normalizeTenantDatabaseUrl(url, 'production')).toBeUndefined()
    })

    it('continues to require Render internal URLs outside development', () => {
      const url = 'postgresql://user:password@dpg-example-a/database'
      expect(normalizeTenantDatabaseUrl(url, 'production')).toBe(`${url}?sslmode=require`)
      expect(normalizeTenantDatabaseUrl('postgresql://user:password@localhost/database', 'production')).toBeUndefined()
    })
  })

  it('does not allow public or non-Render hosts', () => {
    expect(normalizeRenderInternalDatabaseUrl('postgresql://user:password@localhost/database')).toBeUndefined()
    expect(normalizeRenderInternalDatabaseUrl('postgresql://user:password@attacker.example/database')).toBeUndefined()
  })

  it('rejects invalid credentials, ports, and non-Postgres protocols', () => {
    expect(normalizeRenderInternalDatabaseUrl('postgresql://user@dpg-example-a/database')).toBeUndefined()
    expect(normalizeRenderInternalDatabaseUrl('postgresql://user:password@dpg-example-a:5433/database')).toBeUndefined()
    expect(normalizeRenderInternalDatabaseUrl('https://user:password@dpg-example-a/database')).toBeUndefined()
  })

  it('forces TLS even if a pasted URL requests SSL disabled', () => {
    const url = normalizeRenderInternalDatabaseUrl('postgresql://user:password@dpg-example-a/database?sslmode=disable')
    expect(url).toBe('postgresql://user:password@dpg-example-a/database?sslmode=require')
  })

  it('builds deterministic database names and URLs for staging tenants', () => {
    const tenantId = '51e6e8e6-7f58-4f36-9a5b-123456789abc'
    expect(buildTenantDatabaseName(tenantId)).toBe('brubar_tenant_51e6e8e67f584f36')
    expect(buildSharedTenantDatabaseUrl('postgresql://admin:secret@127.0.0.1:5432/brubar_dev', tenantId)).toEqual({
      databaseName: 'brubar_tenant_51e6e8e67f584f36',
      databaseUrl: 'postgresql://admin:secret@127.0.0.1:5432/brubar_tenant_51e6e8e67f584f36?sslmode=require',
    })
  })
})
