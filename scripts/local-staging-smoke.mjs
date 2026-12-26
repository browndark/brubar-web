import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { PrismaClient } from '@prisma/client'
import { totpCode } from '../server/totp.ts'

const origin = 'http://127.0.0.1:18787'
const password = 'BrubarLocal123!'
const mfaSecret = 'JBSWY3DPEHPK3PXP'
const fixtures = [
  { email: 'horizonte@staging.example.test', slug: 'horizonte-staging', product: 'produto-a', otherProduct: 'produto-b', table: 'mesa-a' },
  { email: 'lago@staging.example.test', slug: 'lago-staging', product: 'produto-b', otherProduct: 'produto-a', table: 'mesa-b' },
]

async function request(path, options = {}) {
  const response = await fetch(`${origin}${path}`, options)
  return { status: response.status, body: await response.json() }
}

async function login(fixture) {
  const first = await request('/api/auth/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: fixture.email, password }) })
  assert.equal(first.status, 200)
  assert.equal(first.body.mfaRequired, true)
  const verified = await request('/api/auth/mfa/verify', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ mfaToken: first.body.mfaToken, code: totpCode(mfaSecret) }) })
  assert.equal(verified.status, 200)
  assert.ok(verified.body.token)
  return verified.body.token
}

const health = await request('/health')
assert.equal(health.status, 200)
assert.equal(health.body.database, 'connected')

for (const fixture of fixtures) {
  const menu = await request(`/api/public/${fixture.slug}/menu`)
  assert.equal(menu.status, 200)
  assert.deepEqual(menu.body.products.map((product) => product.id), [fixture.product])
  const token = await login(fixture)
  const pull = await request('/api/sync/pull', { headers: { authorization: `Bearer ${token}` } })
  assert.equal(pull.status, 200)
  assert.ok(pull.body.changes.some((change) => change.entityType === 'Product' && change.entityId === fixture.product))
  assert.ok(!pull.body.changes.some((change) => change.entityId === fixture.otherProduct))
}

const first = fixtures[0]
const created = await request(`/api/public/${first.slug}/orders`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ requestId: randomUUID(), customerName: 'Cliente fictício', tableId: first.table, items: [{ productId: first.product, quantity: 1 }] }) })
assert.equal(created.status, 201)
assert.equal(created.body.totalCents, 2750)
assert.equal((await request(`/api/public/${first.slug}/orders/${created.body.orderId}`)).status, 200)
assert.equal((await request(`/api/public/${fixtures[1].slug}/orders/${created.body.orderId}`)).status, 404)

const crossTenant = new PrismaClient({ datasourceUrl: 'postgresql://brubar_local_a:local-a-only@127.0.0.1:15432/brubar_staging_b?sslmode=disable' })
try {
  await crossTenant.$connect()
  await assert.rejects(crossTenant.$queryRaw`SELECT COUNT(*) FROM "Establishment"`, (error) => error?.code === 'P2010' && error.meta?.code === '42501')
} finally {
  await crossTenant.$disconnect()
}

console.log('PASS: health, two menus, MFA logins, isolated sync, QR order and denied cross-tenant table access.')