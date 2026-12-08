import 'dotenv/config'
import { createCipheriv, createDecipheriv, createHmac, randomBytes, randomUUID, scrypt, timingSafeEqual } from 'node:crypto'
import { execFile } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import Fastify from 'fastify'
import cors from '@fastify/cors'
import { Prisma, PrismaClient } from '@prisma/client'
import { z } from 'zod'
import { buildSyncCursorFilter } from './sync-cursor.ts'

const prisma = new PrismaClient()
const app = Fastify({ logger: true, bodyLimit: 1024 * 1024 })
const execFileAsync = promisify(execFile)
const tokenSecret = process.env.AUTH_TOKEN_SECRET ?? ''
const CRM_TOKEN_KIND = 'crm'
const TENANT_TOKEN_KIND = 'tenant'
const CRM_SESSION_MS = 8 * 60 * 60 * 1000
const TENANT_SESSION_MS = 30 * 24 * 60 * 60 * 1000
const crmStatusSchema = z.enum(['TRIAL', 'ACTIVE', 'PAST_DUE', 'SUSPENDED', 'CANCELED'])
const changeSchema = z.object({
  id: z.string().uuid(),
  entityType: z.enum(['Establishment', 'VenueTable', 'Product', 'Order', 'Payment', 'Review', 'AdminUser']),
  entityId: z.string().min(1),
  operation: z.enum(['CREATE', 'UPDATE', 'DELETE']),
  payload: z.unknown(),
  createdAt: z.string().datetime(),
})
const pushSchema = z.object({ changes: z.array(changeSchema).max(500) })

const establishmentSchema = z.object({
  id: z.string(),
  name: z.string(),
  phone: z.string(),
  address: z.string().optional(),
  serviceChargeRate: z.number(),
  currency: z.literal('BRL'),
  appearance: z.object({ theme: z.enum(['light', 'dark']), contrast: z.enum(['standard', 'high']), brightness: z.number() }).optional(),
  createdAt: z.string().datetime(),
})
const tableSchema = z.object({
  id: z.string(),
  name: z.string(),
  sector: z.string(),
  status: z.enum(['FREE', 'OCCUPIED', 'WAITING_PAYMENT', 'CLOSED']),
  attendantName: z.string().optional(),
  openedAt: z.string().datetime().optional(),
  totalCents: z.number(),
})
const productSchema = z.object({
  id: z.string(),
  section: z.enum(['FOOD', 'DRINK']),
  category: z.string(),
  name: z.string(),
  description: z.string(),
  priceCents: z.number(),
  favorite: z.boolean(),
  active: z.boolean(),
  createdAt: z.string().datetime(),
  updatedAt: z.string().datetime(),
})
const orderSchema = z.object({
  id: z.string(),
  tableId: z.string(),
  attendantName: z.string(),
  items: z.array(z.record(z.string(), z.unknown())),
  openedAt: z.string().datetime(),
  discountCents: z.number(),
  serviceChargeRate: z.number(),
  status: z.enum(['OPEN', 'PAID']),
  productionStatus: z.enum(['RECEIVED', 'PREPARING', 'READY']),
  totalCents: z.number().optional(),
  closedAt: z.string().datetime().optional(),
  paymentMethod: z.enum(['PIX', 'CASH', 'DEBIT', 'CREDIT', 'OTHER']).optional(),
})
const paymentSchema = z.object({
  id: z.string(),
  orderId: z.string(),
  method: z.enum(['PIX', 'CASH', 'DEBIT', 'CREDIT', 'OTHER']),
  amountCents: z.number(),
  receivedCents: z.number().optional(),
  changeCents: z.number().optional(),
  createdAt: z.string().datetime(),
})
const reviewSchema = z.object({
  id: z.string(),
  orderId: z.string(),
  attendantName: z.string(),
  rating: z.number().int().min(1).max(5),
  comment: z.string().optional(),
  createdAt: z.string().datetime(),
})

type TokenClaims = { kind: string; tenantId?: string; exp: number }
type TenantClient = InstanceType<typeof PrismaClient>
type TenantClientEntry = { url: string; client: TenantClient; lastUsedAt: number; activeRequests: number }
const tenantClients = new Map<string, TenantClientEntry>()
const TENANT_CLIENT_LIMIT = 40
const TENANT_CLIENT_IDLE_MS = 10 * 60 * 1000

function requireSecretConfiguration() {
  if (process.env.NODE_ENV === 'production' && (tokenSecret.length < 32 || !process.env.CRM_ADMIN_EMAIL || !process.env.CRM_ADMIN_PASSWORD || !process.env.RENDER_API_KEY)) {
    throw new Error('Configure AUTH_TOKEN_SECRET (32+ chars), CRM_ADMIN_EMAIL, CRM_ADMIN_PASSWORD and RENDER_API_KEY.')
  }
  if (process.env.NODE_ENV === 'production') {
    encryptionKey()
  }
}

function createToken(kind: string, tenantId?: string) {
  if (tokenSecret.length < 32) throw new Error('AUTH_TOKEN_SECRET must contain at least 32 characters.')
  const lifetime = kind === CRM_TOKEN_KIND ? CRM_SESSION_MS : TENANT_SESSION_MS
  const payload = Buffer.from(JSON.stringify({ kind, ...(tenantId ? { tenantId } : {}), exp: Date.now() + lifetime })).toString('base64url')
  const signature = createHmac('sha256', tokenSecret).update(payload).digest('base64url')
  return `${payload}.${signature}`
}

function verifyToken(token: string): TokenClaims | undefined {
  if (tokenSecret.length < 32) return undefined
  const [payload, signature, extra] = token.split('.')
  if (!payload || !signature || extra) return undefined
  const expected = createHmac('sha256', tokenSecret).update(payload).digest()
  let actual: Buffer
  try {
    actual = Buffer.from(signature, 'base64url')
  } catch {
    return undefined
  }
  if (actual.length !== expected.length || !timingSafeEqual(actual, expected)) return undefined
  try {
    const claims = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as TokenClaims
    return claims.exp > Date.now() ? claims : undefined
  } catch {
    return undefined
  }
}

function bearerClaims(request: { headers: { authorization?: string } }) {
  const value = request.headers.authorization
  if (!value?.startsWith('Bearer ')) return undefined
  return verifyToken(value.slice(7))
}

function passwordKey(password: string, salt: Buffer) {
  return new Promise<Buffer>((resolve, reject) => {
    scrypt(password, salt, 64, (error, derivedKey) => error ? reject(error) : resolve(derivedKey))
  })
}

function toPrismaJsonValue(value: unknown): Prisma.InputJsonValue {
  if (value === null) throw new Error('A top-level JSON null cannot be stored in this database field.')
  if (typeof value === 'string' || typeof value === 'boolean') return value
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) throw new Error('Non-finite numbers cannot be stored in JSON.')
    return value
  }
  if (value instanceof Date) {
    if (!Number.isFinite(value.getTime())) throw new Error('Invalid dates cannot be stored in JSON.')
    return value.toISOString()
  }
  if (Array.isArray(value)) return value.map((item) => item === null ? null : toPrismaJsonValue(item))
  if (typeof value === 'object' && (Object.getPrototypeOf(value) === Object.prototype || Object.getPrototypeOf(value) === null)) {
    const result: Record<string, Prisma.InputJsonValue | null> = {}
    for (const [key, item] of Object.entries(value)) result[key] = item === null ? null : toPrismaJsonValue(item)
    return result
  }
  throw new Error('The value contains data that cannot be stored as JSON.')
}

async function hashPassword(password: string) {
  const salt = randomBytes(16)
  const key = await passwordKey(password, salt)
  return `${salt.toString('hex')}:${key.toString('hex')}`
}

async function verifyPassword(password: string, stored: string) {
  const [saltHex, keyHex] = stored.split(':')
  if (!saltHex || !keyHex) return false
  const expected = Buffer.from(keyHex, 'hex')
  const actual = await passwordKey(password, Buffer.from(saltHex, 'hex'))
  return expected.length === actual.length && timingSafeEqual(expected, actual)
}

function encryptionKey() {
  const key = Buffer.from(process.env.TENANT_DB_ENCRYPTION_KEY ?? '', 'base64')
  if (key.length !== 32) throw new Error('TENANT_DB_ENCRYPTION_KEY must be a base64-encoded 32-byte key.')
  return key
}

function encryptDatabaseUrl(value: string) {
  const iv = randomBytes(12)
  const cipher = createCipheriv('aes-256-gcm', encryptionKey(), iv)
  const encrypted = Buffer.concat([cipher.update(value, 'utf8'), cipher.final()])
  return `${iv.toString('base64url')}.${cipher.getAuthTag().toString('base64url')}.${encrypted.toString('base64url')}`
}

function decryptDatabaseUrl(value: string) {
  const [iv, tag, encrypted] = value.split('.')
  if (!iv || !tag || !encrypted) throw new Error('Stored database credential is invalid.')
  const decipher = createDecipheriv('aes-256-gcm', encryptionKey(), Buffer.from(iv, 'base64url'))
  decipher.setAuthTag(Buffer.from(tag, 'base64url'))
  return Buffer.concat([decipher.update(Buffer.from(encrypted, 'base64url')), decipher.final()]).toString('utf8')
}

function tenantDatabaseUrl(tenantId: string, encryptedUrl: string) {
  const now = Date.now()
  const existing = tenantClients.get(tenantId)
  const url = decryptDatabaseUrl(encryptedUrl)
  if (existing?.url === url) {
    existing.lastUsedAt = now
    existing.activeRequests += 1
    return existing
  }
  if (existing) {
    tenantClients.delete(tenantId)
    void existing.client.$disconnect().catch((error: unknown) => app.log.error({ errorName: error instanceof Error ? error.name : 'UnknownError' }, 'Tenant database disconnect failed'))
  }
  const client = new PrismaClient({ datasourceUrl: url })
  const entry = { url, client, lastUsedAt: now, activeRequests: 1 }
  tenantClients.set(tenantId, entry)
  evictTenantClients()
  return entry
}

function evictTenantClients() {
  const now = Date.now()
  const idleEntries = [...tenantClients.entries()]
    .filter(([, entry]) => entry.activeRequests === 0)
    .sort((left, right) => left[1].lastUsedAt - right[1].lastUsedAt)
  for (const [tenantId, entry] of idleEntries) {
    if (tenantClients.size <= TENANT_CLIENT_LIMIT && now - entry.lastUsedAt <= TENANT_CLIENT_IDLE_MS) continue
    tenantClients.delete(tenantId)
    void entry.client.$disconnect().catch((error: unknown) => app.log.error({ errorName: error instanceof Error ? error.name : 'UnknownError' }, 'Idle tenant database disconnect failed'))
  }
}

function releaseTenantClient(tenantId: string) {
  const entry = tenantClients.get(tenantId)
  if (!entry) return
  entry.activeRequests = Math.max(0, entry.activeRequests - 1)
  entry.lastUsedAt = Date.now()
}

function hasActiveSubscription(tenant: { subscriptionStatus: string; trialEndsAt: Date | null; nextDueAt: Date | null }) {
  const now = new Date()
  if (tenant.subscriptionStatus === 'TRIAL') return Boolean(tenant.trialEndsAt && tenant.trialEndsAt > now)
  if (tenant.subscriptionStatus !== 'ACTIVE') return false
  return !tenant.nextDueAt || tenant.nextDueAt > now
}

function publicTenant(tenant: {
  id: string
  businessName: string
  contactName: string
  email: string
  phone: string
  planName: string
  monthlyAmountCents: number
  subscriptionStatus: string
  trialEndsAt: Date | null
  nextDueAt: Date | null
  databaseStatus: string
  databaseResourceId: string | null
  legacyImportKey: string | null
  notes: string | null
  createdAt: Date
  payments?: Array<{ id: string; amountCents: number; method: string; paidAt: Date; periodStartsAt: Date | null; periodEndsAt: Date | null; reference: string | null; note: string | null }>
}) {
  const expiredTrial = tenant.subscriptionStatus === 'TRIAL' && (!tenant.trialEndsAt || tenant.trialEndsAt <= new Date())
  const expiredActive = tenant.subscriptionStatus === 'ACTIVE' && Boolean(tenant.nextDueAt && tenant.nextDueAt <= new Date())
  return {
    id: tenant.id,
    businessName: tenant.businessName,
    contactName: tenant.contactName,
    email: tenant.email,
    phone: tenant.phone,
    planName: tenant.planName,
    monthlyAmountCents: tenant.monthlyAmountCents,
    subscriptionStatus: expiredTrial || expiredActive ? 'PAST_DUE' : tenant.subscriptionStatus,
    trialEndsAt: tenant.trialEndsAt,
    nextDueAt: tenant.nextDueAt,
    databaseStatus: tenant.databaseStatus,
    databaseResourceId: tenant.databaseResourceId,
    legacyImportKey: tenant.legacyImportKey,
    notes: tenant.notes,
    createdAt: tenant.createdAt,
    payments: tenant.payments?.map((payment) => ({
      id: payment.id,
      amountCents: payment.amountCents,
      method: payment.method,
      paidAt: payment.paidAt,
      periodStartsAt: payment.periodStartsAt,
      periodEndsAt: payment.periodEndsAt,
      reference: payment.reference,
      note: payment.note,
    })),
  }
}

async function copyLegacyData(client: TenantClient, tenant: { id: string; businessName: string; contactName: string; email: string; phone: string; passwordHash: string }) {
  const legacy = await prisma.establishment.findUnique({ where: { id: 'establishment' } })
  if (legacy) {
    await client.establishment.upsert({
      where: { id: legacy.id },
      create: { id: legacy.id, name: legacy.name, phone: legacy.phone, address: legacy.address, serviceChargeRate: legacy.serviceChargeRate, currency: legacy.currency, appearance: legacy.appearance === null ? undefined : toPrismaJsonValue(legacy.appearance), createdAt: legacy.createdAt },
      update: {},
    })
  } else {
    await client.establishment.upsert({
      where: { id: 'establishment' },
      create: { id: 'establishment', name: tenant.businessName, phone: tenant.phone, serviceChargeRate: 0.1 },
      update: {},
    })
  }

  const tables = await prisma.venueTable.findMany({ where: { establishmentId: 'establishment' } })
  for (const value of tables) await client.venueTable.upsert({
    where: { id: value.id },
    create: { ...value },
    update: { name: value.name, sector: value.sector, status: value.status, attendantName: value.attendantName, openedAt: value.openedAt, totalCents: value.totalCents },
  })
  const products = await prisma.product.findMany({ where: { establishmentId: 'establishment' } })
  for (const value of products) await client.product.upsert({
    where: { id: value.id },
    create: { ...value },
    update: { section: value.section, category: value.category, name: value.name, description: value.description, priceCents: value.priceCents, favorite: value.favorite, active: value.active, updatedAt: value.updatedAt },
  })
  const orders = await prisma.order.findMany({ where: { establishmentId: 'establishment' } })
  for (const value of orders) await client.order.upsert({
    where: { id: value.id },
    create: { ...value, items: toPrismaJsonValue(value.items) },
    update: { tableId: value.tableId, attendantName: value.attendantName, items: toPrismaJsonValue(value.items), openedAt: value.openedAt, discountCents: value.discountCents, serviceChargeRate: value.serviceChargeRate, status: value.status, productionStatus: value.productionStatus, totalCents: value.totalCents, closedAt: value.closedAt, paymentMethod: value.paymentMethod },
  })
  const payments = await prisma.payment.findMany({ where: { establishmentId: 'establishment' } })
  for (const value of payments) await client.payment.upsert({ where: { id: value.id }, create: { ...value }, update: { ...value } })
  const reviews = await prisma.review.findMany({ where: { establishmentId: 'establishment' } })
  for (const value of reviews) await client.review.upsert({ where: { id: value.id }, create: { ...value }, update: { ...value } })
  const adminUser = await client.adminUser.findFirst({ where: { establishmentId: 'establishment', email: tenant.email } })
  if (!adminUser) await client.adminUser.create({
    data: { id: `user-${tenant.id}`, establishmentId: 'establishment', name: tenant.contactName, email: tenant.email, passwordHash: tenant.passwordHash, role: 'ADMIN' },
  })

  await client.$transaction(async (tx) => {
    const existingSnapshot = await tx.syncChange.count({ where: { establishmentId: tenant.id } })
    if (existingSnapshot) return
    const snapshot = [
      { entityType: 'Establishment', entityId: 'establishment', payload: await tx.establishment.findUnique({ where: { id: 'establishment' } }) },
      ...await tx.venueTable.findMany({ where: { establishmentId: 'establishment' } }).then((items) => items.map((item) => ({ entityType: 'VenueTable', entityId: item.id, payload: item }))),
      ...await tx.product.findMany({ where: { establishmentId: 'establishment' } }).then((items) => items.map((item) => ({ entityType: 'Product', entityId: item.id, payload: item }))),
      ...await tx.order.findMany({ where: { establishmentId: 'establishment' } }).then((items) => items.map((item) => ({ entityType: 'Order', entityId: item.id, payload: item }))),
      ...await tx.payment.findMany({ where: { establishmentId: 'establishment' } }).then((items) => items.map((item) => ({ entityType: 'Payment', entityId: item.id, payload: item }))),
      ...await tx.review.findMany({ where: { establishmentId: 'establishment' } }).then((items) => items.map((item) => ({ entityType: 'Review', entityId: item.id, payload: item }))),
    ]
    for (const item of snapshot) if (item.payload) await tx.syncChange.create({
      data: { establishmentId: tenant.id, eventId: randomUUID(), entityType: item.entityType, entityId: item.entityId, operation: 'CREATE', payload: toPrismaJsonValue(item.payload) },
    })
  })
}

async function migrateTenantDatabase(url: string) {
  const prismaCli = fileURLToPath(new URL('../node_modules/prisma/build/index.js', import.meta.url))
  await execFileAsync(process.execPath, [prismaCli, 'migrate', 'deploy'], {
    cwd: process.cwd(),
    env: { ...process.env, DATABASE_URL: url },
    timeout: 10 * 60 * 1000,
    maxBuffer: 8 * 1024 * 1024,
  })
}

async function getRenderDatabaseUrl(resourceId: string) {
  const apiKey = process.env.RENDER_API_KEY
  if (!apiKey) throw new Error('Configure RENDER_API_KEY before linking tenant databases.')
  const headers = { authorization: `Bearer ${apiKey}` }
  const detailResponse = await fetch(`https://api.render.com/v1/postgres/${encodeURIComponent(resourceId)}`, { headers })
  if (!detailResponse.ok) throw new Error(`Render database lookup failed (${detailResponse.status}).`)
  const detail = await detailResponse.json() as { status?: string; region?: string }
  if (detail.status !== 'available') throw new Error('The Render database is not available yet. Wait for it to be ready and retry.')
  if (detail.region && detail.region !== (process.env.RENDER_DATABASE_REGION ?? 'oregon')) throw new Error('Create this database in the same Render region as the Brubar API.')
  const connectionResponse = await fetch(`https://api.render.com/v1/postgres/${encodeURIComponent(resourceId)}/connection-info`, { headers })
  if (!connectionResponse.ok) throw new Error(`Render connection details failed (${connectionResponse.status}).`)
  const info = await connectionResponse.json() as { internalConnectionString?: string }
  if (!info.internalConnectionString) throw new Error('Render did not return an internal database connection string.')
  const url = new URL(info.internalConnectionString)
  if (!['postgres:', 'postgresql:'].includes(url.protocol)) throw new Error('Render returned an unsupported database URL.')
  if (!url.searchParams.has('sslmode')) url.searchParams.set('sslmode', 'require')
  return url.toString()
}

async function applyChange(client: TenantClient, tenantId: string, change: z.infer<typeof changeSchema>) {
  if (change.entityType === 'AdminUser') return
  const payloadValue = typeof change.payload === 'string' ? JSON.parse(change.payload) as unknown : change.payload
  const payload = toPrismaJsonValue(z.record(z.string(), z.unknown()).parse(payloadValue))
  await client.$transaction(async (tx) => {
    await tx.syncChange.upsert({
      where: { eventId: change.id },
      create: { eventId: change.id, establishmentId: tenantId, entityType: change.entityType, entityId: change.entityId, operation: change.operation, payload },
      update: {},
    })
    if (change.operation === 'DELETE') {
      if (change.entityType === 'VenueTable') await tx.venueTable.deleteMany({ where: { id: change.entityId, establishmentId: 'establishment' } })
      if (change.entityType === 'Product') await tx.product.deleteMany({ where: { id: change.entityId, establishmentId: 'establishment' } })
      if (change.entityType === 'Order') await tx.order.deleteMany({ where: { id: change.entityId, establishmentId: 'establishment' } })
      if (change.entityType === 'Payment') await tx.payment.deleteMany({ where: { id: change.entityId, establishmentId: 'establishment' } })
      if (change.entityType === 'Review') await tx.review.deleteMany({ where: { id: change.entityId, establishmentId: 'establishment' } })
      return
    }
    if (change.entityType === 'Establishment') {
      const value = establishmentSchema.parse(payload)
      await tx.establishment.upsert({
        where: { id: 'establishment' },
        create: { id: 'establishment', name: value.name, phone: value.phone, address: value.address, serviceChargeRate: value.serviceChargeRate, currency: value.currency, appearance: value.appearance, createdAt: new Date(value.createdAt) },
        update: { name: value.name, phone: value.phone, address: value.address, serviceChargeRate: value.serviceChargeRate, currency: value.currency, appearance: value.appearance },
      })
    } else if (change.entityType === 'VenueTable') {
      const value = tableSchema.parse(payload)
      await tx.venueTable.upsert({ where: { id: value.id }, create: { ...value, establishmentId: 'establishment', openedAt: value.openedAt ? new Date(value.openedAt) : null }, update: { name: value.name, sector: value.sector, status: value.status, attendantName: value.attendantName, openedAt: value.openedAt ? new Date(value.openedAt) : null, totalCents: value.totalCents } })
    } else if (change.entityType === 'Product') {
      const value = productSchema.parse(payload)
      await tx.product.upsert({ where: { id: value.id }, create: { ...value, establishmentId: 'establishment', createdAt: new Date(value.createdAt), updatedAt: new Date(value.updatedAt) }, update: { section: value.section, category: value.category, name: value.name, description: value.description, priceCents: value.priceCents, favorite: value.favorite, active: value.active, updatedAt: new Date(value.updatedAt) } })
    } else if (change.entityType === 'Order') {
      const value = orderSchema.parse(payload)
      await tx.order.upsert({ where: { id: value.id }, create: { ...value, establishmentId: 'establishment', items: value.items as object, openedAt: new Date(value.openedAt), closedAt: value.closedAt ? new Date(value.closedAt) : null },       update: { tableId: value.tableId, attendantName: value.attendantName, items: toPrismaJsonValue(value.items), openedAt: new Date(value.openedAt), discountCents: value.discountCents, serviceChargeRate: value.serviceChargeRate, status: value.status, productionStatus: value.productionStatus, totalCents: value.totalCents, closedAt: value.closedAt ? new Date(value.closedAt) : null, paymentMethod: value.paymentMethod } })
    } else if (change.entityType === 'Payment') {
      const value = paymentSchema.parse(payload)
      await tx.payment.upsert({ where: { id: value.id }, create: { ...value, establishmentId: 'establishment', createdAt: new Date(value.createdAt) }, update: { orderId: value.orderId, method: value.method, amountCents: value.amountCents, receivedCents: value.receivedCents, changeCents: value.changeCents, createdAt: new Date(value.createdAt) } })
    } else if (change.entityType === 'Review') {
      const value = reviewSchema.parse(payload)
      await tx.review.upsert({ where: { id: value.id }, create: { ...value, establishmentId: 'establishment', createdAt: new Date(value.createdAt) }, update: { orderId: value.orderId, attendantName: value.attendantName, rating: value.rating, comment: value.comment, createdAt: new Date(value.createdAt) } })
    }
  })
}

const allowedOrigins = process.env.WEB_ORIGIN?.split(',').map((origin) => origin.trim()).filter(Boolean)
await app.register(cors, { origin: allowedOrigins?.length ? allowedOrigins : ['http://localhost:5173'] })
const tenantClientReaper = setInterval(evictTenantClients, 60_000)
tenantClientReaper.unref()
app.setErrorHandler((error, _request, reply) => {
  if (error instanceof z.ZodError) return reply.code(400).send({ error: 'Invalid request', details: error.issues })
  app.log.error(error)
  return reply.code(500).send({ error: 'Internal server error' })
})
requireSecretConfiguration()

app.get('/health', async (_request, reply) => {
  try {
    await prisma.$queryRaw`SELECT 1`
    return { ok: true, service: 'brubar-api', database: 'connected' }
  } catch (error) {
    app.log.error({ errorName: error instanceof Error ? error.name : 'UnknownError' }, 'Central database health check failed')
    return reply.code(503).send({ ok: false, service: 'brubar-api', database: 'unavailable' })
  }
})

app.post('/api/crm/login', async (request, reply) => {
  const input = z.object({ email: z.string().email(), password: z.string().min(1) }).parse(request.body)
  const expectedEmail = process.env.CRM_ADMIN_EMAIL?.toLowerCase()
  const expectedPassword = process.env.CRM_ADMIN_PASSWORD
  if (!expectedEmail || !expectedPassword) return reply.code(503).send({ error: 'CRM admin credentials are not configured.' })
  const supplied = Buffer.from(`${input.email.toLowerCase()}\0${input.password}`)
  const expected = Buffer.from(`${expectedEmail}\0${expectedPassword}`)
  const emailDigest = createHmac('sha256', tokenSecret).update(supplied).digest()
  const expectedDigest = createHmac('sha256', tokenSecret).update(expected).digest()
  if (!timingSafeEqual(emailDigest, expectedDigest)) return reply.code(401).send({ error: 'Invalid CRM credentials.' })
  return { token: createToken(CRM_TOKEN_KIND) }
})

app.get('/api/crm/tenants', async (request, reply) => {
  if (bearerClaims(request)?.kind !== CRM_TOKEN_KIND) return reply.code(401).send({ error: 'CRM authentication required.' })
  const tenants = await prisma.tenant.findMany({ orderBy: { createdAt: 'desc' }, include: { payments: { orderBy: { paidAt: 'desc' }, take: 5 } } })
  return { tenants: tenants.map(publicTenant) }
})

app.post('/api/crm/tenants', async (request, reply) => {
  if (bearerClaims(request)?.kind !== CRM_TOKEN_KIND) return reply.code(401).send({ error: 'CRM authentication required.' })
  const input = z.object({
    businessName: z.string().trim().min(2).max(120),
    contactName: z.string().trim().min(2).max(120),
    email: z.string().trim().email().max(254),
    phone: z.string().trim().min(6).max(40),
    password: z.string().min(10).max(128),
    planName: z.string().trim().min(1).max(80),
    monthlyAmountCents: z.number().int().min(0).max(100_000_000),
    trialDays: z.number().int().min(0).max(90),
    notes: z.string().max(2000).optional(),
  }).parse(request.body)
  const existing = await prisma.tenant.findUnique({ where: { email: input.email.toLowerCase() } })
  if (existing) return reply.code(409).send({ error: 'This email is already registered.' })
  const now = new Date()
  const trialEndsAt = input.trialDays > 0 ? new Date(now.getTime() + input.trialDays * 86400000) : null
  const nextDueAt = trialEndsAt ?? new Date(now.getTime() + 30 * 86400000)
  const tenant = await prisma.tenant.create({
    data: {
      businessName: input.businessName,
      contactName: input.contactName,
      email: input.email.toLowerCase(),
      phone: input.phone,
      passwordHash: await hashPassword(input.password),
      planName: input.planName,
      monthlyAmountCents: input.monthlyAmountCents,
      subscriptionStatus: input.trialDays > 0 ? 'TRIAL' : 'ACTIVE',
      trialEndsAt,
      nextDueAt,
      databaseStatus: 'PENDING_DATABASE',
      notes: input.notes,
    },
  })
  return reply.code(201).send({ tenant: publicTenant(tenant) })
})

app.patch('/api/crm/tenants/:id/subscription', async (request, reply) => {
  if (bearerClaims(request)?.kind !== CRM_TOKEN_KIND) return reply.code(401).send({ error: 'CRM authentication required.' })
  const params = z.object({ id: z.string().uuid() }).parse(request.params)
  const input = z.object({
    planName: z.string().trim().min(1).max(80),
    monthlyAmountCents: z.number().int().min(0).max(100_000_000),
    subscriptionStatus: crmStatusSchema,
    trialEndsAt: z.string().datetime().nullable(),
    nextDueAt: z.string().datetime().nullable(),
    notes: z.string().max(2000).nullable(),
  }).superRefine((value, context) => {
    if (value.subscriptionStatus === 'ACTIVE' && !value.nextDueAt) context.addIssue({ code: 'custom', path: ['nextDueAt'], message: 'A due date is required for an active subscription.' })
    if (value.subscriptionStatus === 'TRIAL' && !value.trialEndsAt) context.addIssue({ code: 'custom', path: ['trialEndsAt'], message: 'A trial end date is required for a trial subscription.' })
  }).parse(request.body)
  const tenant = await prisma.tenant.update({
    where: { id: params.id },
    data: { ...input, trialEndsAt: input.trialEndsAt ? new Date(input.trialEndsAt) : null, nextDueAt: input.nextDueAt ? new Date(input.nextDueAt) : null },
    include: { payments: { orderBy: { paidAt: 'desc' }, take: 5 } },
  }).catch((error: unknown) => {
    if (error && typeof error === 'object' && 'code' in error && error.code === 'P2025') return null
    throw error
  })
  if (!tenant) return reply.code(404).send({ error: 'Client not found.' })
  return { tenant: publicTenant(tenant) }
})

app.post('/api/crm/tenants/:id/payments', async (request, reply) => {
  if (bearerClaims(request)?.kind !== CRM_TOKEN_KIND) return reply.code(401).send({ error: 'CRM authentication required.' })
  const params = z.object({ id: z.string().uuid() }).parse(request.params)
  const input = z.object({
    amountCents: z.number().int().positive().max(100_000_000),
    method: z.enum(['PIX', 'TRANSFER', 'CASH', 'OTHER']),
    paidAt: z.string().datetime(),
    periodStartsAt: z.string().datetime().optional(),
    periodEndsAt: z.string().datetime(),
    reference: z.string().max(120).optional(),
    note: z.string().max(1000).optional(),
  }).parse(request.body)
  const tenant = await prisma.tenant.findUnique({ where: { id: params.id } })
  if (!tenant) return reply.code(404).send({ error: 'Client not found.' })
  const [payment] = await prisma.$transaction([
    prisma.tenantPayment.create({
      data: { tenantId: tenant.id, amountCents: input.amountCents, method: input.method, paidAt: new Date(input.paidAt), periodStartsAt: input.periodStartsAt ? new Date(input.periodStartsAt) : null, periodEndsAt: new Date(input.periodEndsAt), reference: input.reference, note: input.note },
    }),
    prisma.tenant.update({
      where: { id: tenant.id },
      data: { subscriptionStatus: 'ACTIVE', nextDueAt: new Date(input.periodEndsAt) },
    }),
  ])
  return reply.code(201).send({ payment })
})

app.post('/api/crm/tenants/:id/link-database', async (request, reply) => {
  if (bearerClaims(request)?.kind !== CRM_TOKEN_KIND) return reply.code(401).send({ error: 'CRM authentication required.' })
  const params = z.object({ id: z.string().uuid() }).parse(request.params)
  const input = z.object({ renderDatabaseId: z.string().trim().min(5).max(120), copyLegacyData: z.boolean() }).parse(request.body)
  const tenant = await prisma.tenant.findUnique({ where: { id: params.id } })
  if (!tenant) return reply.code(404).send({ error: 'Client not found.' })
  if (tenant.databaseStatus === 'LINKING') return reply.code(409).send({ error: 'A database link is already in progress for this client.' })
  if (tenant.databaseStatus === 'ACTIVE') return reply.code(409).send({ error: tenant.databaseResourceId === input.renderDatabaseId ? 'This database is already linked.' : 'This client already has a linked database. Use the migration process before replacing it.' })
  if (input.copyLegacyData) {
    if (tenant.legacyImportKey && tenant.legacyImportKey !== 'legacy-data') return reply.code(409).send({ error: 'Legacy data is already reserved for another client.' })
    if (!tenant.legacyImportKey) {
      const reservation = await prisma.tenant.updateMany({ where: { id: tenant.id, legacyImportKey: null }, data: { legacyImportKey: 'legacy-data' } })
      if (reservation.count !== 1) {
        const owner = await prisma.tenant.findUnique({ where: { legacyImportKey: 'legacy-data' } })
        if (owner?.id !== tenant.id) return reply.code(409).send({ error: 'Legacy data is already reserved for another client.' })
      }
    } else {
      const owner = await prisma.tenant.findUnique({ where: { legacyImportKey: 'legacy-data' } })
      if (owner?.id !== tenant.id) return reply.code(409).send({ error: 'Legacy data is already reserved for another client.' })
    }
  }
  let claimCount: number
  try {
    const claim = await prisma.tenant.updateMany({
      where: {
        id: tenant.id,
        databaseStatus: { in: ['PENDING_DATABASE', 'FAILED'] },
        OR: [{ databaseResourceId: null }, { databaseResourceId: input.renderDatabaseId }],
      },
      data: { databaseStatus: 'LINKING', databaseResourceId: input.renderDatabaseId },
    })
    claimCount = claim.count
  } catch (error) {
    if (error && typeof error === 'object' && 'code' in error && error.code === 'P2002') return reply.code(409).send({ error: 'This Render database is already assigned to another client.' })
    throw error
  }
  if (claimCount !== 1) return reply.code(409).send({ error: 'This client is already being linked, is active, or has a different database reserved.' })
  try {
    const url = await getRenderDatabaseUrl(input.renderDatabaseId)
    await migrateTenantDatabase(url)
    const client = new PrismaClient({ datasourceUrl: url })
    try {
      await client.$connect()
      if (input.copyLegacyData) await copyLegacyData(client, tenant)
      else {
        await client.establishment.upsert({
          where: { id: 'establishment' },
          create: { id: 'establishment', name: tenant.businessName, phone: tenant.phone, serviceChargeRate: 0.1 },
          update: {},
        })
        await client.adminUser.upsert({
          where: { id: `user-${tenant.id}` },
          create: { id: `user-${tenant.id}`, establishmentId: 'establishment', name: tenant.contactName, email: tenant.email, passwordHash: tenant.passwordHash, role: 'ADMIN' },
          update: { name: tenant.contactName, email: tenant.email, passwordHash: tenant.passwordHash },
        })
              await client.syncChange.create({
                data: { establishmentId: tenant.id, eventId: randomUUID(), entityType: 'Establishment', entityId: 'establishment', operation: 'CREATE', payload: toPrismaJsonValue(await client.establishment.findUniqueOrThrow({ where: { id: 'establishment' } })) },
              })
      }
    } finally {
      await client.$disconnect()
    }
    const updated = await prisma.tenant.update({
      where: { id: tenant.id },
      data: { databaseStatus: 'ACTIVE', databaseResourceId: input.renderDatabaseId, encryptedDatabaseUrl: encryptDatabaseUrl(url) },
    })
    const previousClient = tenantClients.get(tenant.id)
    tenantClients.delete(tenant.id)
    if (previousClient) void previousClient.client.$disconnect().catch((error: unknown) => app.log.error({ errorName: error instanceof Error ? error.name : 'UnknownError' }, 'Tenant database disconnect failed'))
    return { tenant: publicTenant(updated) }
  } catch (error) {
    await prisma.tenant.update({ where: { id: tenant.id }, data: { databaseStatus: 'FAILED' } })
    app.log.error({ tenantId: tenant.id, errorName: error instanceof Error ? error.name : 'UnknownError' }, 'Tenant database linking failed')
    return reply.code(502).send({ error: 'Database linking failed. Check the Render resource and server logs, then retry.' })
  }
})

app.post('/api/auth/login', async (request, reply) => {
  const input = z.object({ email: z.string().trim().email(), password: z.string().min(1) }).parse(request.body)
  const tenant = await prisma.tenant.findUnique({ where: { email: input.email.toLowerCase() } })
  if (!tenant || !await verifyPassword(input.password, tenant.passwordHash)) return reply.code(401).send({ error: 'E-mail ou senha inválidos.' })
  if (tenant.databaseStatus !== 'ACTIVE' || !tenant.encryptedDatabaseUrl) return reply.code(403).send({ error: 'A conta ainda aguarda a configuração do banco de dados.' })
  if (!hasActiveSubscription(tenant)) return reply.code(402).send({ error: 'Assinatura vencida ou suspensa. Entre em contato com o suporte.' })
  return {
    token: createToken(TENANT_TOKEN_KIND, tenant.id),
    tenantId: tenant.id,
    user: { id: `user-${tenant.id}`, establishmentId: 'establishment', name: tenant.contactName, email: tenant.email, role: 'ADMIN' as const, createdAt: tenant.createdAt.toISOString() },
  }
})

async function authenticatedTenant(request: Parameters<typeof bearerClaims>[0], reply: { code: (statusCode: number) => { send: (payload: unknown) => unknown } }) {
  const claims = bearerClaims(request)
  if (claims?.kind !== TENANT_TOKEN_KIND || !claims.tenantId) {
    reply.code(401).send({ error: 'Authentication required.' })
    return undefined
  }
  const tenant = await prisma.tenant.findUnique({ where: { id: claims.tenantId } })
  if (!tenant || tenant.databaseStatus !== 'ACTIVE' || !tenant.encryptedDatabaseUrl) {
    reply.code(403).send({ error: 'Client database is not active.' })
    return undefined
  }
  if (!hasActiveSubscription(tenant)) {
    reply.code(402).send({ error: 'Subscription is expired or suspended.' })
    return undefined
  }
  const entry = tenantDatabaseUrl(tenant.id, tenant.encryptedDatabaseUrl)
  return { tenant, client: entry.client }
}

app.post('/api/sync/push', async (request, reply) => {
  const context = await authenticatedTenant(request, reply)
  if (!context) return
  try {
    const input = pushSchema.parse(request.body)
    for (const change of input.changes) await applyChange(context.client, context.tenant.id, change)
    return reply.send({ accepted: input.changes.length })
  } finally {
    releaseTenantClient(context.tenant.id)
  }
})

app.get('/api/sync/pull', async (request, reply) => {
  const context = await authenticatedTenant(request, reply)
  if (!context) return
  try {
    const query = z.object({
      since: z.string().datetime().optional(),
      sinceId: z.string().uuid().optional(),
    }).superRefine((value, context) => {
      if (value.sinceId && !value.since) context.addIssue({ code: 'custom', path: ['since'], message: 'A timestamp is required with the cursor ID.' })
    }).parse(request.query)
    const changes = await context.client.syncChange.findMany({
      where: { establishmentId: context.tenant.id, ...buildSyncCursorFilter(query.since, query.sinceId) },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      take: 500,
    })
    return { changes }
  } finally {
    releaseTenantClient(context.tenant.id)
  }
})

const port = Number(process.env.PORT ?? 8787)
await app.listen({ port, host: '0.0.0.0' })

async function shutdown() {
  clearInterval(tenantClientReaper)
  await app.close()
  await Promise.all([...tenantClients.values()].map(({ client }) => client.$disconnect()))
  await prisma.$disconnect()
}

process.on('SIGTERM', () => { void shutdown() })
process.on('SIGINT', () => { void shutdown() })
