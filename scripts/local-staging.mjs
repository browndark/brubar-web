import { createCipheriv, randomBytes, scryptSync } from 'node:crypto'
import { spawn, spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import path from 'node:path'
import { PrismaClient } from '@prisma/client'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const compose = ['compose', '-f', 'docker-compose.staging.yml']
const regression = process.argv[2] === 'regression'
const dbPort = regression ? 15433 : 15432
const centralUrl = `postgresql://brubar_staging:local-staging-only@127.0.0.1:${dbPort}/brubar_staging?sslmode=disable`
let containerId
const encryptionKey = Buffer.alloc(32, 42)
const fakePassword = 'BrubarLocal123!'
const fakeMfaSecret = 'JBSWY3DPEHPK3PXP'
const environment = {
  ...process.env,
  NODE_ENV: 'staging',
  DATABASE_URL: centralUrl,
  PORT: '18787',
  WEB_ORIGIN: 'http://127.0.0.1:15173',
  VITE_API_URL: 'http://127.0.0.1:18787',
  VITE_BASE_PATH: '/',
  VITE_SHARED_PROVISIONING: 'false',
  AUTH_TOKEN_SECRET: 'local-staging-only-auth-secret-32-characters',
  TENANT_DB_ENCRYPTION_KEY: encryptionKey.toString('base64'),
  CRM_ADMIN_EMAIL: 'crm@staging.example.test',
  CRM_ADMIN_PASSWORD: fakePassword,
  PAYMENT_WEBHOOK_SECRET: '',
  SHARED_POSTGRES_ADMIN_URL: '',
  BACKUP_ENABLED: 'false',
  BACKUP_ROOT: path.join(root, 'backups', 'local-staging'),
  BACKUP_ENCRYPTION_KEY: '',
}
const fixtures = [
  { suffix: 'a', tenantId: '00000000-0000-4000-8000-000000000001', name: 'Bar Horizonte Fictício', email: 'horizonte@staging.example.test', slug: 'horizonte-staging', contact: 'Lia Fictícia' },
  { suffix: 'b', tenantId: '00000000-0000-4000-8000-000000000002', name: 'Café Lago Fictício', email: 'lago@staging.example.test', slug: 'lago-staging', contact: 'Caio Fictício' },
]

function run(command, args, options = {}) {
  const result = spawnSync(command, args, { cwd: root, env: environment, encoding: 'utf8', ...options })
  if (result.error) throw result.error
  if (result.status !== 0) throw new Error(`${command} failed (${result.status}): ${(result.stderr || '').slice(-1500)}`)
  return (result.stdout || '').trim()
}

function psql(sql) {
  const prefix = regression ? ['exec', containerId] : [...compose, 'exec', '-T', 'postgres']
  return run('docker', [...prefix, 'psql', '-X', '-v', 'ON_ERROR_STOP=1', '-U', 'brubar_staging', '-d', 'postgres', '-Atc', sql])
}

function encrypt(value) {
  const iv = randomBytes(12)
  const cipher = createCipheriv('aes-256-gcm', encryptionKey, iv)
  const encrypted = Buffer.concat([cipher.update(value, 'utf8'), cipher.final()])
  return `${iv.toString('base64url')}.${cipher.getAuthTag().toString('base64url')}.${encrypted.toString('base64url')}`
}

function hashPassword(value) {
  const salt = randomBytes(16)
  return `${salt.toString('hex')}:${scryptSync(value, salt, 64).toString('hex')}`
}

function migrate(databaseUrl) {
  run(process.execPath, [path.join(root, 'node_modules', 'prisma', 'build', 'index.js'), 'migrate', 'deploy'], { env: { ...environment, DATABASE_URL: databaseUrl }, stdio: 'inherit' })
}

async function seedTenant(central, fixture) {
  const role = `brubar_local_${fixture.suffix}`
  const database = `brubar_staging_${fixture.suffix}`
  if (psql(`SELECT 1 FROM pg_roles WHERE rolname = '${role}'`) !== '1') psql(`CREATE ROLE ${role} LOGIN PASSWORD 'local-${fixture.suffix}-only'`)
  if (psql(`SELECT 1 FROM pg_database WHERE datname = '${database}'`) !== '1') psql(`CREATE DATABASE ${database} OWNER ${role}`)
  if (psql(`SELECT pg_get_userbyid(datdba) FROM pg_database WHERE datname = '${database}'`) !== role) throw new Error(`Unexpected owner for ${database}; refusing to continue.`)
  const tenantUrl = `postgresql://${role}:local-${fixture.suffix}-only@127.0.0.1:${dbPort}/${database}?sslmode=disable&connection_limit=3`
  migrate(tenantUrl)
  const tenantDb = new PrismaClient({ datasourceUrl: tenantUrl })
  const createdAt = new Date('2026-01-01T12:00:00.000Z')
  const establishment = { id: 'establishment', name: fixture.name, phone: '00000000000', serviceChargeRate: 0.1, currency: 'BRL', createdAt: createdAt.toISOString() }
  const product = { id: `produto-${fixture.suffix}`, section: 'FOOD', category: 'Fictício', name: `Prato de teste ${fixture.suffix.toUpperCase()}`, description: 'Produto inteiramente fictício', priceCents: 2500, favorite: false, active: true, createdAt: createdAt.toISOString(), updatedAt: createdAt.toISOString() }
  const table = { id: `mesa-${fixture.suffix}`, name: 'Mesa 01', sector: 'Salão fictício', status: 'FREE', totalCents: 0 }
  try {
    await tenantDb.establishment.upsert({ where: { id: establishment.id }, create: { ...establishment, createdAt }, update: {} })
    await tenantDb.product.upsert({ where: { id: product.id }, create: { ...product, establishmentId: 'establishment', createdAt, updatedAt: createdAt }, update: {} })
    await tenantDb.venueTable.upsert({ where: { id: table.id }, create: { ...table, establishmentId: 'establishment' }, update: {} })
    await tenantDb.adminUser.upsert({ where: { id: `user-${fixture.tenantId}` }, create: { id: `user-${fixture.tenantId}`, establishmentId: 'establishment', name: fixture.contact, email: fixture.email, passwordHash: hashPassword(fakePassword), role: 'ADMIN' }, update: {} })
    for (const [entityType, payload] of [['Establishment', establishment], ['Product', product], ['VenueTable', table]]) {
      await tenantDb.syncChange.upsert({ where: { eventId: `local-staging-${fixture.suffix}-${entityType}` }, create: { eventId: `local-staging-${fixture.suffix}-${entityType}`, establishmentId: fixture.tenantId, entityType, entityId: payload.id, operation: 'CREATE', payload }, update: {} })
    }
  } finally {
    await tenantDb.$disconnect()
  }
  const plan = await central.subscriptionPlan.findUnique({ where: { name: regression && fixture.suffix === 'a' ? 'Essencial' : 'Pro' } })
  if (!plan) throw new Error('The local Pro plan seed is missing.')
  await central.tenant.upsert({
    where: { id: fixture.tenantId },
    create: { id: fixture.tenantId, businessName: fixture.name, contactName: fixture.contact, email: fixture.email, phone: '00000000000', publicSlug: fixture.slug, passwordHash: hashPassword(fakePassword), planName: plan.name, planId: plan.id, monthlyAmountCents: plan.monthlyAmountCents, subscriptionStatus: 'ACTIVE', nextDueAt: new Date('2099-01-01T00:00:00.000Z'), databaseStatus: 'ACTIVE', encryptedDatabaseUrl: encrypt(tenantUrl), mfaEnabled: true, mfaSecretEncrypted: encrypt(fakeMfaSecret), onboardingStatus: 'COMPLETED', onboardingCompletedAt: new Date() },
    update: {},
  })
}

async function initialize() {
  if (!regression) run('docker', [...compose, 'up', '-d', '--wait'], { stdio: 'inherit' })
  migrate(centralUrl)
  const central = new PrismaClient({ datasourceUrl: centralUrl })
  try {
    for (const fixture of fixtures) await seedTenant(central, fixture)
  } finally {
    await central.$disconnect()
  }
  console.log('Local staging initialized with two fictional tenants. No production data was used.')
}

function start(args) {
  const child = spawn(process.execPath, args, { cwd: root, env: environment, stdio: 'inherit' })
  child.on('error', (error) => { console.error(error.message); process.exitCode = 1 })
  child.on('exit', (code) => { process.exitCode = code ?? 1 })
  for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => child.kill(signal))
}

const command = process.argv[2]
if (regression) {
  const { setTimeout: delay } = await import('node:timers/promises')
  environment.PORT = '18788'
  environment.WEB_ORIGIN = 'http://127.0.0.1:15174'
  environment.VITE_API_URL = 'http://127.0.0.1:18788'
  environment.PAYMENT_WEBHOOK_PROVIDER = 'TEST'
  environment.PAYMENT_WEBHOOK_SECRET = randomBytes(32).toString('hex')
  containerId = run('docker', ['run', '--rm', '--pull=never', '-d', '--tmpfs', '/var/lib/postgresql/data', '-p', '127.0.0.1:15433:5432',
    '-e', 'POSTGRES_DB=brubar_staging', '-e', 'POSTGRES_USER=brubar_staging', '-e', 'POSTGRES_PASSWORD=local-staging-only', 'postgres:16-alpine'])
  let api
  try {
    for (let attempt = 0; attempt < 30; attempt++) {
      if (spawnSync('docker', ['exec', containerId, 'pg_isready', '-h', '127.0.0.1', '-U', 'brubar_staging']).status === 0) break
      await delay(500)
    }
    // Migrations do CRM concedem GRANT a brubar_master (role restrita criada
    // manualmente no Neon); no banco descartável ela precisa existir antes.
    if (psql("SELECT 1 FROM pg_roles WHERE rolname = 'brubar_master'") !== '1') psql("CREATE ROLE brubar_master LOGIN PASSWORD 'local-master-only'")
    await initialize()
    api = spawn(process.execPath, ['--import', 'tsx', 'server/index.ts'], { env: environment, stdio: ['ignore','ignore','inherit'] })
    for (let attempt = 0; attempt < 50; attempt++) {
      if (api.exitCode !== null) throw new Error('Regression API failed to start')
      if (await fetch('http://127.0.0.1:18788/health').then(r => r.ok).catch(() => false)) break
      await delay(250)
    }
    if (api.exitCode !== null) throw new Error('Regression API exited')
    run(process.execPath, ['--import','tsx','scripts/release-regression.mjs', containerId], { stdio: 'inherit' })
  } finally {
    api?.kill()
    run('docker', ['stop', '-t', '2', containerId])
  }
}
else if (command === 'init') await initialize()
else if (command === 'api') start([path.join(root, 'node_modules', 'tsx', 'dist', 'cli.mjs'), 'server/index.ts'])
else if (command === 'web') start([path.join(root, 'node_modules', 'vite', 'bin', 'vite.js'), '--host', '127.0.0.1', '--port', '15173', '--strictPort', '--bypass-lock'])
else throw new Error('Use: node scripts/local-staging.mjs init|api|web')
