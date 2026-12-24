import { afterEach, describe, expect, it, vi } from 'vitest'
import { randomUUID } from 'node:crypto'
import { renderSource } from './neon-migrate.mjs'
import { projectAccess, projectMap } from './neon-projects.mjs'
import { databaseResourceId, directUrl, neonUrl } from '../server/database-url.ts'

const shop = randomUUID()
const host = 'ep-lab-123.c-2.us-west-2.aws.neon.tech'
const example = (domain, role = 'test', name = 'neondb') => {
  const url = new URL('postgresql://' + domain + '/' + name)
  url.username = role
  url.password = randomUUID()
  return url.href
}
afterEach(() => {
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
})
describe('Render to Neon', () => {
  it('checks the source identity before replacing an internal address', () => {
    const original = example('dpg-fixture-a')
    const external = example('dpg-fixture-a.oregon-postgres.render.com')
    expect(new URL(renderSource(original, external)).searchParams.get('sslmode')).toBe('require')
    expect(() => renderSource(original, example('dpg-fixture-b.oregon-postgres.render.com'))).toThrow()
    expect(() => renderSource(original, example('dpg-fixture-a.oregon-postgres.render.com','test','another'))).toThrow()
    expect(() => renderSource(example('localhost'))).toThrow()
  })
  it('requires an exact project mapping including the master', () => {
    expect(projectMap(['master', shop], { master: 'a', [shop]: 'b' })).toEqual(['a','b'])
    expect(() => projectMap(['master', shop], { master: 'a', [shop]: 'a' })).toThrow()
    expect(() => projectMap(['master', shop], { master: 'a' })).toThrow()
  })
  it('normalizes pool and direct identities while keeping different databases separate', () => {
    const pooled = neonUrl(example(host), true)
    expect(new URL(pooled).hostname).toContain('-pooler.')
    expect(new URL(directUrl(pooled)).hostname).toBe(host)
    expect(databaseResourceId(pooled)).toBe(databaseResourceId(directUrl(pooled)))
    expect(databaseResourceId(pooled)).not.toBe(databaseResourceId(example(host,'test','another')))
    expect(() => neonUrl(example(host) + '?options=ignored', true)).toThrow()
  })
  it('scopes project lookup and rotates only the application role on the matched branch', async () => {
    vi.stubEnv('NEON_ORG_ID','org-lab')
    vi.stubEnv('NEON_REGION','aws-us-west-2')
    vi.stubEnv('NEON_API_KEY',randomUUID())
    const calls = []
    vi.stubGlobal('fetch', async (route, init) => {
      const url = new URL(route)
      calls.push([init.method, url.pathname])
      if (url.pathname.endsWith('/projects')) {
        expect(url.searchParams.get('org_id')).toBe('org-lab')
        return Response.json({ projects: [{ id:'proj-test', name:'brubar-master', pg_version:18, region_id:'aws-us-west-2' }] })
      }
      if (url.pathname.endsWith('/endpoints')) return Response.json({ endpoints: [{ id:'ep-lab-123', type:'read_write', branch_id:'br-lab' }] })
      if (url.pathname.endsWith('/reset_password')) return Response.json({ operations: [{ status:'finished' }] })
      return Response.json({ uri: example(host,url.searchParams.get('role_name')) })
    })
    await expect(projectAccess('proj-test',shop)).rejects.toThrow(/Unexpected project/)
    const access = await projectAccess('proj-test','master')
    const result = new URL(await access.rotate())
    expect(result.username).toBe('brubar_master')
    expect(result.hostname).toContain('-pooler.')
    expect(calls.filter(call => call[0] === 'POST')).toEqual([['POST','/api/v2/projects/proj-test/branches/br-lab/roles/brubar_master/reset_password']])
  })
})
