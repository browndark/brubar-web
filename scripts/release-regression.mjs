import assert from 'node:assert/strict'
import { createHmac, randomUUID } from 'node:crypto'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { PrismaClient } from '@prisma/client'
import { totpCode } from '../server/totp.ts'
import { offlineRegression } from './offline-regression.mjs'
import { restoreTest } from './backup-recovery.mjs'
import { backupCycle, checkCycle } from './backup-cycle.mjs'
import { checkService } from './monitor.mjs'

const url = 'postgresql://brubar_staging:local-staging-only@127.0.0.1:15433/'
assert.equal(process.env.DATABASE_URL, url + 'brubar_staging?sslmode=disable')
assert.equal(process.env.NODE_ENV, 'staging')
const client = name => new PrismaClient({ datasourceUrl: url + name })
const central = client('brubar_staging')
const a = client('brubar_staging_a')
const b = client('brubar_staging_b')
const temp = await mkdtemp(path.join(tmpdir(), 'brubar-restore-'))
process.env.BACKUP_ROOT = path.join(temp, 'primary')
process.env.BACKUP_REPLICA_ROOT = path.join(temp, 'replica')
process.env.BACKUP_REPLICA_ID = randomUUID()
process.env.BACKUP_ENCRYPTION_KEY = randomUUID()
const post = async (route, body, headers = {}) => {
  const result = await fetch('http://127.0.0.1:18788/api/' + route, {
    method: 'POST', body: JSON.stringify(body), headers: { 'content-type': 'application/json', ...headers },
    signal: AbortSignal.timeout(15000),
  })
  return { status: result.status, data: await result.json() }
}
async function session(email) {
  // MFA é só do CRM; a loja entra só com senha (decisão do Bruno, 2026-12-23).
  const login = await post('auth/login', { email, password: 'BrubarLocal123!' })
  assert.equal(login.status, 200)
  assert.ok(login.data.token, 'login da loja deve devolver o token direto')
  return { authorization: 'Bearer ' + login.data.token }
}
const change = (entityType, payload, operation = 'CREATE') => ({
  id: randomUUID(), entityType, entityId: payload.id, operation, payload: JSON.stringify(payload), createdAt: new Date().toISOString(),
})
try {
  await checkService('http://127.0.0.1:18788')
  const email = 'horizonte@staging.example.test'
  const tenant = await central.tenant.findFirstOrThrow({ where: { email } })
  assert.equal(tenant.planName, 'Essencial')
  const devices = await Promise.all([session(email), session(email)])
  for (const role of ['MASTER', 'OPERATIONS', 'SUPPORT']) {
    const profileEmail = role === 'MASTER' ? process.env.CRM_ADMIN_EMAIL : role.toLowerCase() + '@staging.example.test'
    if (role !== 'MASTER') await central.crmProfile.create({
      data: { email: profileEmail, role, name: role, passwordHash: tenant.passwordHash },
    })
    const login = await post('crm/login', { email: profileEmail, password: process.env.CRM_ADMIN_PASSWORD })
    // MFA é exclusivo do mestre; funcionário (OPERATIONS/SUPPORT) entra só com senha.
    let sessionData = login.data
    if (role === 'MASTER') {
      assert.equal(login.data.mfaSetupRequired, true, role)
      const { mfaSetupToken, mfaSecret } = login.data
      const mfa = await post('crm/mfa/setup-confirm', { mfaSetupToken, mfaSecret, code: totpCode(mfaSecret) })
      assert.equal(mfa.status, 200, role)
      sessionData = mfa.data
    } else {
      assert.equal(login.status, 200, role)
      assert.ok(login.data.token, role + ' deve entrar só com senha, sem MFA')
      assert.equal(login.data.mfaSetupRequired, undefined, role)
    }
    const headers = { cookie: 'brubar_crm_session=' + sessionData.token, 'x-csrf-token': sessionData.csrfToken }
    const check = async (route, expected) => {
      const response = await fetch('http://127.0.0.1:18788/api/crm/' + route, { headers })
      await response.arrayBuffer()
      assert.equal(response.status, expected, role + ' ' + route)
    }
    for (const route of ['profiles','plans','dashboard','coupons','plan-requests','backups','tenants/' + tenant.id + '/audit']) {
      await check(route, role === 'MASTER' ? 200 : 403)
    }
    await check('tenants', role === 'SUPPORT' ? 403 : 200)
    await check('tickets', 200)
    if (role === 'SUPPORT') {
      const ticket = await post('support/tickets', {
        subject: 'Teste local', category: 'QUESTION', message: 'Atendimento ficticio de teste', privacyNoticeAcknowledged: true,
      }, devices[0])
      assert.equal(ticket.status, 201)
      const route = 'crm/tickets/' + ticket.data.ticketId + '/support-session'
      const approval = (actor, approved) => fetch('http://127.0.0.1:18788/api/support/tickets/' + ticket.data.ticketId + '/access-approval', {
        method: 'PATCH', headers: { ...actor, 'content-type': 'application/json' }, body: JSON.stringify({ approved }),
      }).then(res => res.status)
      assert.equal((await post(route, {}, headers)).status, 403)
      assert.equal(await approval(await session('lago@staging.example.test'), true), 404)
      assert.equal(await approval(devices[0], true), 200)
      const support = await post(route, {}, headers)
      assert.equal(support.status, 200)
      const access = () => fetch('http://127.0.0.1:18788/api/auth/session', {
        headers: { authorization: 'Bearer ' + support.data.supportToken },
      })
      const active = await (await access()).json()
      assert.equal(active.tenantId, tenant.id)
      assert.equal(active.support, true)
      assert.equal((await post(route, {}, headers)).status, 403)
      assert.equal(await approval(devices[0], false), 200)
      assert.equal((await access()).status, 403)
      console.log('PASS ticket consent, tenant ownership, single use and revocation')
    }
    const shop = await central.tenant.findFirstOrThrow({ where: { planName: 'Pro' } })
    const paymentRoute = 'crm/tenants/' + shop.id + '/payments'
    const manual = { amountCents: 9990, method: 'PIX', paidAt: new Date().toISOString(), periodEndsAt: '2099-03-01T00:00:00.000Z' }
    if (role === 'MASTER') {
      const pair = await Promise.all([post(paymentRoute, manual, headers), post(paymentRoute, manual, headers)])
      assert.deepEqual(pair.map(r => r.status).sort(), [200, 201])
      assert.equal(pair[0].data.payment.id, pair[1].data.payment.id)
      assert.equal((await post(paymentRoute, { ...manual, periodEndsAt: '2099-02-01T00:00:00.000Z' }, headers)).status, 409)
      assert.equal((await post(paymentRoute, { ...manual, amountCents: 1, idempotencyKey: pair[0].data.payment.idempotencyKey }, headers)).status, 409)
      assert.equal((await central.tenant.findUniqueOrThrow({ where: { id: shop.id } })).nextDueAt.toISOString(), manual.periodEndsAt)
    } else assert.equal((await post(paymentRoute, manual, headers)).status, 403)
    assert.equal((await post('crm/logout', {}, headers)).status, 200)
    await check('session', 401)
  }
  console.log('PASS CRM MFA, nine permission checks per role and session revocation')
  const push = (changes, device = 0) => post('sync/push', { changes }, devices[device])
  const openedAt = new Date().toISOString()
  const order = { id: randomUUID(), tableId: 'mesa-a', attendantName: 'QA', items: [{ quantity: 1, priceCents: 2500 }],
    openedAt, updatedAt: openedAt, discountCents: 0, serviceChargeRate: 0, status: 'OPEN', productionStatus: 'RECEIVED' }
  const create = change('Order', order)
  assert.deepEqual(await push([create]), { status: 200, data: { accepted: 1, acceptedIds: [create.id] } })
  assert.equal((await push([change('Order', { ...order, productionStatus: 'READY' }, 'UPDATE')])).status, 403)
  assert.equal((await push([change('AdminUser', { id: 'local-only' })])).status, 403)
  const close = () => {
    const closedAt = new Date().toISOString()
    return [
      change('Payment', { id: randomUUID(), orderId: order.id, method: 'PIX', amountCents: 2500, createdAt: closedAt }),
      change('Order', { ...order, status: 'PAID', totalCents: 2500, paymentMethod: 'PIX', closedAt, updatedAt: closedAt }, 'UPDATE'),
    ]
  }
  const invalid = close()
  invalid[1].entityId = randomUUID()
  assert.equal((await push(invalid)).status, 409)
  assert.equal(await a.payment.count(), 0)
  const inconsistent = close()
  inconsistent[0].payload = JSON.stringify({ ...JSON.parse(inconsistent[0].payload), amountCents: 2000 })
  assert.equal((await push(inconsistent)).status, 409)
  assert.equal((await push([close()[0]])).status, 409)
  assert.equal((await push([close()[1]])).status, 409)
  assert.equal(await a.payment.count(), 0)
  const batches = [close(), close()]
  const results = await Promise.all(batches.map((batch, index) => push(batch, index)))
  assert.deepEqual(results.map(r => r.status).sort(), [200, 409])
  const winner = batches[results.findIndex(r => r.status === 200)]
  assert.equal((await push(winner)).status, 200)
  assert.equal(await a.payment.count(), 1)
  assert.equal(await b.payment.count(), 0)
  assert.equal(await b.order.count(), 0)
  assert.equal(await a.syncChange.count({ where: { entityType: 'Payment' } }), 1)
  for (const [from, to] of [['a', 'b'], ['b', 'a']]) {
    const other = new PrismaClient({ datasourceUrl: `postgresql://brubar_local_${from}:local-${from}-only@127.0.0.1:15433/brubar_staging_${to}` })
    try {
      await other.$connect()
      for (const table of ['Establishment', 'Order', 'Payment', 'AdminUser']) {
        const grants = await other.$queryRaw`SELECT has_table_privilege(current_user, ${'"' + table + '"'}, 'SELECT,INSERT,UPDATE,DELETE') AS allowed`
        assert.equal(grants[0].allowed, false)
      }
    } finally {
      await other.$disconnect()
    }
  }
  console.log('PASS Essencial, permissions, rollback, competing payments, retry, tenant separation')

  assert.equal(await central.tenantPayment.count({ where: { provider: 'MANUAL' } }), 1)
  assert.equal((await post('webhooks/ASAAS/payments', {})).status, 503)
  console.log('PASS manual billing, permissions, concurrent retry, due date and provider selection')
  const billing = { tenantId: tenant.id, providerPaymentId: randomUUID(), idempotencyKey: randomUUID(),
    amountCents: 4990, periodEndsAt: '2099-02-01T00:00:00.000Z' }
  const send = (eventType, eventId = randomUUID()) => {
    const body = { ...billing, eventType, eventId }
    const signature = createHmac('sha256', process.env.PAYMENT_WEBHOOK_SECRET).update(JSON.stringify(body)).digest('hex')
    return post('webhooks/TEST/payments', body, { 'x-webhook-signature': signature })
  }
  assert.equal((await send('payment.pending')).data.processed, true)
  const event = randomUUID()
  assert.equal((await send('payment.confirmed', event)).data.processed, true)
  assert.equal((await send('payment.confirmed', event)).data.duplicated, true)
  assert.equal((await send('payment.pending')).data.duplicated, true)
  assert.equal(await central.tenantPayment.count({ where: { provider: 'TEST' } }), 1)
  assert.equal((await central.tenantPayment.findFirstOrThrow({ where: { provider: 'TEST' } })).status, 'CONFIRMED')
  assert.equal((await central.tenant.findUniqueOrThrow({ where: { id: tenant.id } })).nextDueAt.toISOString(), billing.periodEndsAt)
  assert.equal((await send('payment.refunded')).data.processed, true)
  assert.equal((await send('payment.confirmed')).data.duplicated, true)
  assert.equal((await central.tenantPayment.findFirstOrThrow({ where: { provider: 'TEST' } })).status, 'REFUNDED')
  assert.ok((await central.tenant.findUniqueOrThrow({ where: { id: tenant.id } })).billingAlertMessage)
  console.log('PASS signed TEST webhook transitions, renewal and replay')
  await offlineRegression(tenant.id, a)

  await mkdir(process.env.BACKUP_REPLICA_ROOT)
  const marker = path.join(process.env.BACKUP_REPLICA_ROOT, '.brubar-volume')
  await writeFile(marker, 'wrong')
  await assert.rejects(backupCycle(central, url + 'brubar_staging'), /Wrong backup volume/)
  await writeFile(marker, process.env.BACKUP_REPLICA_ID)
  const files = await backupCycle(central, url + 'brubar_staging')
  assert.equal(files.length, 3)
  assert.deepEqual(await checkCycle(central), files)
  await assert.rejects(checkCycle(central, Date.now() + 86401000), /Stale backup/)
  for (const [index, suffix] of ['', '_a', '_b'].entries()) {
    const name = 'brubar_staging' + suffix
    const target = 'brubar_test' + suffix
    await central.$executeRawUnsafe('CREATE DATABASE ' + target)
    process.env.TEST_DATABASE_URL = url + target
    const restored = await restoreTest(files[index], target)
    assert.equal(restored.pgRestore, true)
    const copy = client(target)
    try {
      if (suffix) {
        const source = suffix === '_a' ? a : b
        const sort = { orderBy: { id: 'asc' } }
        assert.deepEqual(await copy.order.findMany(sort), await source.order.findMany(sort))
        assert.deepEqual(await copy.payment.findMany(sort), await source.payment.findMany(sort))
        assert.deepEqual(await copy.product.findMany(), await source.product.findMany())
      } else {
        assert.deepEqual(await copy.tenantPayment.findMany({ orderBy: { id: 'asc' } }), await central.tenantPayment.findMany({ orderBy: { id: 'asc' } }))
        assert.equal(await copy.tenant.count(), 2)
      }
    } finally {
      await copy.$disconnect()
    }
    console.log('PASS encrypted dump and restore', name)
  }
  await writeFile(files[2], 'broken')
  await assert.rejects(checkCycle(central), /Invalid encrypted backup header/)
  console.log('PASS replica volume check, freshness, corruption detection')
} finally {
  await Promise.all([central, a, b].map(db => db.$disconnect()))
  await rm(temp, { recursive: true, force: true })
}
