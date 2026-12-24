// Uses only an ephemeral loopback PostgreSQL cluster, never DATABASE_URL.
import assert from 'node:assert/strict'
import { execFileSync, spawn } from 'node:child_process'
import { setTimeout as delay } from 'node:timers/promises'
import { randomBytes, randomUUID } from 'node:crypto'
import { mkdtemp, writeFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import net from 'node:net'
import { once } from 'node:events'
import { deploySchema, withDatabase } from '../server/database-binding.ts'
import { encryptDatabaseUrl, decryptDatabaseUrl } from '../server/database-crypto.ts'
import { databaseResourceId } from '../server/database-url.ts'
import { backupDatabase, fingerprint, inspect, linkRestoredMaster, prepareTarget, verifyRuntime } from './neon-database.mjs'

const root = await mkdtemp(path.join(tmpdir(), 'brubar-neon-test-'))
const data = path.join(root, 'pg')
const password = randomBytes(32).toString('hex')
const socket = net.createServer().listen(0, '127.0.0.1')
await once(socket, 'listening')
const port = socket.address().port
socket.close()
const url = name => `postgresql://lab:${password}@127.0.0.1:${port}/${name}?sslmode=disable`
process.env.BACKUP_ROOT = path.join(root,'archives')
process.env.BACKUP_ENCRYPTION_KEY = randomBytes(32).toString('hex')
process.env.TENANT_DB_ENCRYPTION_KEY = randomBytes(32).toString('base64')
const run = (program, args) => execFileSync(program, args, { stdio: program === 'pg_ctl' ? 'ignore' : 'pipe', windowsHide: true, timeout: 90000 })
async function checkMaintenance(source) {
  const listener = net.createServer().listen(0, '127.0.0.1')
  await once(listener, 'listening')
  const httpPort = listener.address().port
  listener.close()
  const child = spawn(process.execPath, ['--import','tsx','server/index.ts'], {
    stdio: 'ignore', windowsHide: true,
    env: { ...process.env, NODE_ENV: 'development', PORT: String(httpPort), DATABASE_URL: source,
      AUTH_TOKEN_SECRET: randomBytes(32).toString('hex'), BRUBAR_MAINTENANCE: 'true', DOTENV_CONFIG_PATH: path.join(root,'unused') },
  })
  const base = 'http://127.0.0.1:' + httpPort
  try {
    let live
    for (let i = 0; i < 60 && !live; i++) {
      await delay(250)
      live = await fetch(base + '/live').catch(() => undefined)
    }
    assert.equal((await live.json()).maintenance, true)
    assert.equal((await fetch(base + '/health')).status, 200)
    for (const route of ['/api/sync/push','/api/public/test/orders','/api/crm/login','/api/webhooks/TEST/payments']) {
      assert.equal((await fetch(base + route, { method: 'POST' })).status, 503)
    }
  } finally {
    if (child.exitCode === null) {
      const exit = once(child, 'exit')
      child.kill()
      await exit
    }
  }
}
let started = false
let phase = 'initdb'
try {
  const file = path.join(root, 'pw')
  await writeFile(file, password, { mode: 0o600 })
  run('initdb', ['-U','lab','-A','scram-sha-256','--pwfile',file,'--locale=C','-E','UTF8','-D',data])
  phase = 'pg_ctl'
  run('pg_ctl', ['-D',data,'-w','-l',path.join(root,'lab.log'),'-o',`-h 127.0.0.1 -p ${port}`,'start'])
  started = true
  const sources = ['master', randomUUID(), randomUUID()].map((subject, i) => ({ subject, source: url('src' + i), admin: url('dst' + i) }))
  phase = 'create databases'
  await withDatabase(url('postgres'), async db => {
    for (const name of ['src0','src1','src2','dst0','dst1','dst2']) await db.$executeRawUnsafe('CREATE DATABASE ' + name)
  })
  phase = 'schema'
  for (const item of sources) await deploySchema(item.source)
  const [primary, ...shops] = sources
  phase = 'seed'
  for (const [index, shop] of shops.entries()) {
    shop.original = encryptDatabaseUrl(shop.source)
    await withDatabase(primary.source, db => db.tenant.create({ data: {
      id: shop.subject, email: index + '@example.test', publicSlug: 'test' + index, passwordHash: 'fixture',
      businessName: 'test', contactName: 'test', phone: 'test', planName: 'Pro', monthlyAmountCents: 100,
      databaseStatus: 'ACTIVE', encryptedDatabaseUrl: shop.original, archivedAt: index ? new Date() : null,
    } }))
    await withDatabase(shop.source, async db => {
      await db.establishment.create({ data: { id: 'establishment', name: 'Loja ' + index, phone: 'test', serviceChargeRate: 0.1 } })
      await db.syncChange.create({ data: { eventId: randomUUID(), establishmentId: shop.subject, entityId: 'establishment',
        entityType: 'Establishment', operation: 'CREATE', payload: { index, name: 'Açúcar' } } })
    })
  }
  await assert.rejects(inspect(shops[0].source, shops[1].subject), /tenant source/)
  phase = 'maintenance'
  const unchanged = await fingerprint(primary.source)
  await checkMaintenance(primary.source)
  assert.deepEqual(await fingerprint(primary.source), unchanged)
  for (const item of sources) {
    phase = 'inspect'
    await inspect(item.source, item.subject)
    phase = 'dump'
    item.archive = await backupDatabase(item)
    phase = 'restore'
    item.rotate = async role => {
      assert.match(role, /^brubar_[a-z0-9]+$/)
      const app = new URL(item.admin)
      app.username = role
      app.password = randomBytes(30).toString('hex')
      await withDatabase(item.admin, async db => {
        const [row] = await db.$queryRaw`SELECT rolcanlogin FROM pg_roles WHERE rolname=${role}`
        assert.equal(row.rolcanlogin, false)
        await db.$executeRawUnsafe(`ALTER ROLE "${role}" PASSWORD '${app.password}'`)
      })
      return app.href
    }
    item.runtime = await prepareTarget(item, item.archive)
    await assert.rejects(verifyRuntime(item.admin, item.subject), /permissions/)
    await assert.rejects(prepareTarget(item, item.archive), /already contains/)
  }
  phase = 'isolation'
  const other = new URL(shops[0].runtime)
  other.pathname = new URL(shops[1].runtime).pathname
  const [rights] = await withDatabase(shops[0].runtime, db => db.$queryRaw`SELECT has_database_privilege(current_user, 'dst2', 'CONNECT') AS allowed`)
  assert.equal(rights.allowed, false)
  await assert.rejects(withDatabase(other.href, db => db.establishment.count()))
  await assert.rejects(verifyRuntime(shops[0].runtime, shops[1].subject), /identity mismatch/)
  await assert.rejects(linkRestoredMaster(primary.runtime, [shops[0]]), /Incomplete/)
  await assert.rejects(linkRestoredMaster(primary.runtime, [shops[0], { ...shops[1], original: 'changed' }]), /Tenant changed/)
  phase = 'cutover'
  await linkRestoredMaster(primary.runtime, shops)
  for (const shop of shops) {
    const row = await withDatabase(primary.runtime, db => db.tenant.findUniqueOrThrow({ where: { id: shop.subject } }))
    assert.equal(decryptDatabaseUrl(row.encryptedDatabaseUrl), shop.runtime)
    assert.equal(row.databaseResourceId, databaseResourceId(shop.runtime))
    await withDatabase(shop.runtime, async db => {
      const event = await db.syncChange.findFirstOrThrow()
      assert.equal(event.establishmentId, shop.subject)
      const next = await db.syncChange.create({ data: { ...event, id: randomUUID(), eventId: randomUUID() } })
      assert.ok(next.createdAt > event.createdAt)
    })
  }
  for (const item of sources) assert.deepEqual(await fingerprint(item.source), item.archive.before)
  console.log('PASS: maintenance, encrypted restore, master + 2 shops, isolation, atomic binding rollback, sync clock and source integrity')
} catch (error) {
  console.error('Rehearsal failed', phase, error.name, error.code, error.errorCode, error.meta?.code,
    error.name === 'CheckError' || error.name === 'AssertionError' ? error.message.slice(0,90).replace(/postgres\S+/g,'[redacted]') : '')
  if (['initdb','pg_ctl'].includes(phase)) console.error(error.stderr?.toString().slice(-450))
  process.exitCode = 1
} finally {
  if (started) run('pg_ctl', ['-D',data,'-w','-m','fast','stop'])
  if (path.dirname(root) === path.resolve(tmpdir()) && /^brubar-neon-test-[a-zA-Z0-9]{6}$/.test(path.basename(root))) {
    await rm(root, { recursive: true, force: true, maxRetries: 3 })
  }
}
