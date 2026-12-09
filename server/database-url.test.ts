import { describe, expect, it } from 'vitest'
import { normalizeRenderInternalDatabaseUrl } from './database-url.ts'

describe('normalizeRenderInternalDatabaseUrl', () => {
  it('requires TLS for a Render internal PostgreSQL URL', () => {
    expect(normalizeRenderInternalDatabaseUrl('postgresql://user:password@dpg-example-a/database')).toBe('postgresql://user:password@dpg-example-a/database?sslmode=require')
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
