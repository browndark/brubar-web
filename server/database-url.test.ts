import { describe, expect, it } from 'vitest'
import { normalizeRenderInternalDatabaseUrl, normalizeTenantDatabaseUrl } from './database-url.ts'

describe('normalizeRenderInternalDatabaseUrl', () => {
  it('requires TLS for a Render internal PostgreSQL URL', () => {
    expect(normalizeRenderInternalDatabaseUrl('postgresql://user:password@dpg-example-a/database')).toBe('postgresql://user:password@dpg-example-a/database?sslmode=require')
  })

  describe('normalizeTenantDatabaseUrl', () => {
    it('allows authenticated loopback databases only in development', () => {
      const url = 'postgresql://test:secret@127.0.0.1:5432/brubar_test'
      expect(normalizeTenantDatabaseUrl(url, 'development')).toBe(url)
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
})
