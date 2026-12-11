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
import { normalizeTenantDatabaseUrl } from './database-url.ts'
import { calculateCheckout } from '../src/domain/finance.ts'
import { isOrderHistoryExpired, ORDER_HISTORY_RETENTION_MS } from '../src/domain/order-history.ts'
import { getPasswordPolicyFailures } from '../src/domain/password-policy.ts'
import { getSubscriptionPlan, isUpgradePlan, SUBSCRIPTION_PLANS } from '../src/domain/subscription-plans.ts'

const prisma = new PrismaClient()
const app = Fastify({ logger: true, bodyLimit: 1024 * 1024 })
const execFileAsync = promisify(execFile)
const tokenSecret = process.env.AUTH_TOKEN_SECRET ?? ''
const CRM_TOKEN_KIND = 'crm'
const TENANT_TOKEN_KIND = 'tenant'
const SUPPORT_TOKEN_KIND = 'support'
const CRM_SESSION_MS = 8 * 60 * 60 * 1000
const TENANT_SESSION_MS = 30 * 24 * 60 * 60 * 1000
const SUPPORT_SESSION_MS = 30 * 60 * 1000
const crmStatusSchema = z.enum(['TRIAL', 'ACTIVE', 'PAST_DUE', 'SUSPENDED', 'CANCELED'])
const changeSchema = z.object({
  id: z.uuid(),
  entityType: z.enum(['Establishment', 'VenueTable', 'Product', 'Order', 'Payment', 'Review', 'AdminUser']),
  entityId: z.string().min(1),
  operation: z.enum(['CREATE', 'UPDATE', 'DELETE']),
  payload: z.unknown(),
  createdAt: z.iso.datetime(),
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
  createdAt: z.iso.datetime(),
})
const tableSchema = z.object({
  id: z.string(),
  name: z.string(),
  sector: z.string(),
  status: z.enum(['FREE', 'OCCUPIED', 'WAITING_PAYMENT', 'CLOSED']),
  attendantName: z.string().optional(),
  openedAt: z.iso.datetime().optional(),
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
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
})
const orderSchema = z.object({
  id: z.string(),
  tableId: z.string(),
  attendantName: z.string(),
  items: z.array(z.record(z.string(), z.unknown())),
  openedAt: z.iso.datetime(),
  discountCents: z.number(),
  serviceChargeRate: z.number(),
  status: z.enum(['OPEN', 'PAID', 'CANCELED']),
  productionStatus: z.enum(['RECEIVED', 'PREPARING', 'READY', 'COMPLETED', 'CANCELED']),
  totalCents: z.number().optional(),
  closedAt: z.iso.datetime().optional(),
  paymentMethod: z.enum(['PIX', 'CASH', 'DEBIT', 'CREDIT', 'OTHER']).optional(),
  kanbanHiddenAt: z.iso.datetime().optional(),
})
const paymentSchema = z.object({
  id: z.string(),
  orderId: z.string(),
  method: z.enum(['PIX', 'CASH', 'DEBIT', 'CREDIT', 'OTHER']),
  amountCents: z.number(),
  receivedCents: z.number().optional(),
  changeCents: z.number().optional(),
  createdAt: z.iso.datetime(),
})
const reviewSchema = z.object({
  id: z.string(),
  orderId: z.string(),
  attendantName: z.string(),
  rating: z.number().int().min(1).max(5),
  comment: z.string().optional(),
  createdAt: z.iso.datetime(),
})

type CrmRole = 'MASTER' | 'OPERATIONS' | 'SUPPORT'
type CrmIdentity = { crmEmail: string; crmRole: CrmRole; crmProfileId?: string }
type TokenClaims = { kind: string; tenantId?: string; authVersion?: number; crmEmail?: string; crmRole?: CrmRole; crmProfileId?: string; supportTicketId?: string; supportTokenId?: string; exp: number }
type TenantClient = InstanceType<typeof PrismaClient>
type TenantClientEntry = { url: string; client: TenantClient; lastUsedAt: number; activeRequests: number }
const tenantClients = new Map<string, TenantClientEntry>()
const tenantMigrations = new Map<string, Promise<void>>()
const TENANT_CLIENT_LIMIT = 40
const TENANT_CLIENT_IDLE_MS = 10 * 60 * 1000
const crmMasterEmail = (process.env.CRM_ADMIN_EMAIL ?? 'browndarklive@gmail.com').trim().toLowerCase()

function requireSecretConfiguration() {
  if (process.env.NODE_ENV === 'production' && (tokenSecret.length < 32 || !process.env.CRM_ADMIN_PASSWORD)) {
    throw new Error('Configure AUTH_TOKEN_SECRET (32+ chars) and CRM_ADMIN_PASSWORD.')
  }
  if (process.env.NODE_ENV === 'production') {
    encryptionKey()
  }
}

function createToken(kind: string, tenantId?: string, authVersion?: number, crmIdentity?: CrmIdentity, supportAccess?: { ticketId: string; tokenId: string }) {
  if (tokenSecret.length < 32) throw new Error('AUTH_TOKEN_SECRET must contain at least 32 characters.')
  const lifetime = kind === CRM_TOKEN_KIND ? CRM_SESSION_MS : kind === SUPPORT_TOKEN_KIND ? SUPPORT_SESSION_MS : TENANT_SESSION_MS
  const payload = Buffer.from(JSON.stringify({ kind, ...(tenantId ? { tenantId } : {}), ...(authVersion !== undefined ? { authVersion } : {}), ...crmIdentity, ...(supportAccess ? { supportTicketId: supportAccess.ticketId, supportTokenId: supportAccess.tokenId } : {}), exp: Date.now() + lifetime })).toString('base64url')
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

async function authenticateCrm(request: { headers: { authorization?: string } }) {
  const claims = bearerClaims(request)
  if (claims?.kind !== CRM_TOKEN_KIND) return undefined
  if (claims.crmRole === 'MASTER' && claims.crmEmail === crmMasterEmail && !claims.crmProfileId) return claims
  if ((claims.crmRole !== 'OPERATIONS' && claims.crmRole !== 'SUPPORT') || !claims.crmProfileId || !claims.crmEmail || claims.authVersion === undefined) return undefined
  const profile = await prisma.crmProfile.findUnique({
    where: { id: claims.crmProfileId },
    select: { email: true, authVersion: true, role: true, active: true },
  })
  if (!profile || !profile.active || profile.email !== claims.crmEmail || profile.authVersion !== claims.authVersion || profile.role !== claims.crmRole || (profile.role !== 'OPERATIONS' && profile.role !== 'SUPPORT')) return undefined
  return claims
}

async function requireCrmRole(request: { headers: { authorization?: string } }, reply: { code: (statusCode: number) => { send: (payload: unknown) => unknown } }, roles: CrmRole[]) {
  const claims = await authenticateCrm(request)
  if (!claims) {
    reply.code(401).send({ error: 'CRM authentication required.' })
    return undefined
  }
  if (!roles.includes(claims.crmRole ?? 'SUPPORT')) {
    reply.code(403).send({ error: 'You do not have permission to perform this action.' })
    return undefined
  }
  return claims
}

async function supportTokenIsActive(tenantId: string, claims: TokenClaims) {
  if (!claims.supportTicketId || !claims.supportTokenId) return false
  const ticket = await prisma.supportTicket.findFirst({
    where: {
      id: claims.supportTicketId,
      tenantId,
      status: { in: ['OPEN', 'IN_PROGRESS'] },
      activeSupportTokenId: claims.supportTokenId,
      supportSessionExpiresAt: { gt: new Date() },
    },
    select: { id: true },
  })
  return Boolean(ticket)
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

async function recordCrmAudit(tenantId: string | null, action: string, details?: Record<string, unknown>, client: Prisma.TransactionClient | PrismaClient = prisma, actorEmail = crmMasterEmail) {
  await client.crmAuditLog.create({
    data: {
      tenantId,
      actorEmail,
      action,
      details: details ? toPrismaJsonValue(details) : undefined,
    },
  })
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
  publicSlug: string
  archivedAt: Date | null
  planName: string
  monthlyAmountCents: number
  subscriptionStatus: string
  trialEndsAt: Date | null
  nextDueAt: Date | null
  billingAlertMessage: string | null
  billingAlertCreatedAt: Date | null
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
    publicSlug: tenant.publicSlug,
    archivedAt: tenant.archivedAt,
    planName: tenant.planName,
    monthlyAmountCents: tenant.monthlyAmountCents,
    subscriptionStatus: expiredTrial || expiredActive ? 'PAST_DUE' : tenant.subscriptionStatus,
    trialEndsAt: tenant.trialEndsAt,
    nextDueAt: tenant.nextDueAt,
    billingAlertMessage: tenant.billingAlertMessage,
    billingAlertCreatedAt: tenant.billingAlertCreatedAt,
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

function operationalTenant(tenant: {
  id: string
  businessName: string
  contactName: string
  email: string
  phone: string
  createdAt: Date
}) {
  return {
    id: tenant.id,
    businessName: tenant.businessName,
    contactName: tenant.contactName,
    email: tenant.email,
    phone: tenant.phone,
    createdAt: tenant.createdAt,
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
    update: { tableId: value.tableId, attendantName: value.attendantName, items: toPrismaJsonValue(value.items), openedAt: value.openedAt, discountCents: value.discountCents, serviceChargeRate: value.serviceChargeRate, status: value.status, productionStatus: value.productionStatus, totalCents: value.totalCents, closedAt: value.closedAt, paymentMethod: value.paymentMethod, kanbanHiddenAt: value.kanbanHiddenAt },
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

function ensureTenantDatabaseMigrated(tenantId: string, encryptedUrl: string) {
  const existing = tenantMigrations.get(tenantId)
  if (existing) return existing
  const migration = migrateTenantDatabase(decryptDatabaseUrl(encryptedUrl)).catch((error: unknown) => {
    tenantMigrations.delete(tenantId)
    throw error
  })
  tenantMigrations.set(tenantId, migration)
  return migration
}

async function recordExpiredDelete(client: TenantClient, tenantId: string, eventId: string, entityType: 'Order' | 'Payment', entityId: string) {
  await client.$transaction(async (tx) => {
    const relatedPayments = entityType === 'Order'
      ? await tx.payment.findMany({ where: { orderId: entityId }, select: { id: true } })
      : []
    await tx.syncChange.upsert({
      where: { eventId },
      create: { eventId, establishmentId: tenantId, entityType, entityId, operation: 'DELETE', payload: toPrismaJsonValue({ id: entityId }) },
      update: {},
    })
    if (relatedPayments.length) {
      await tx.syncChange.createMany({
        data: relatedPayments.map((payment) => ({ establishmentId: tenantId, eventId: randomUUID(), entityType: 'Payment', entityId: payment.id, operation: 'DELETE', payload: toPrismaJsonValue({ id: payment.id }) })),
      })
      await tx.payment.deleteMany({ where: { id: { in: relatedPayments.map((payment) => payment.id) } } })
    } else if (entityType === 'Payment') {
      await tx.payment.deleteMany({ where: { id: entityId } })
    }
    if (entityType === 'Order') await tx.order.deleteMany({ where: { id: entityId } })
  })
}

async function hasRecentDeleteTombstone(client: TenantClient, entityType: 'Order' | 'Payment', entityId: string) {
  const tombstone = await client.syncChange.findFirst({
    where: { entityType, entityId, operation: 'DELETE' },
    select: { id: true },
  })
  return Boolean(tombstone)
}

async function applyChange(client: TenantClient, tenantId: string, change: z.infer<typeof changeSchema>) {
  if (change.entityType === 'AdminUser') return
  const payloadValue = typeof change.payload === 'string' ? JSON.parse(change.payload) as unknown : change.payload
  const payload = toPrismaJsonValue(z.record(z.string(), z.unknown()).parse(payloadValue))
  if (change.operation !== 'DELETE' && change.entityType === 'Order') {
    const order = orderSchema.parse(payload)
    if (isOrderHistoryExpired(order) || await hasRecentDeleteTombstone(client, 'Order', order.id)) {
      await recordExpiredDelete(client, tenantId, change.id, 'Order', order.id)
      return
    }
  }
  if (change.operation !== 'DELETE' && change.entityType === 'Payment') {
    const payment = paymentSchema.parse(payload)
    const order = await client.order.findUnique({ where: { id: payment.orderId }, select: { status: true, productionStatus: true, openedAt: true, closedAt: true, tableId: true } })
    if (!order || isOrderHistoryExpired(order) || await hasRecentDeleteTombstone(client, 'Payment', payment.id)) {
      await recordExpiredDelete(client, tenantId, change.id, 'Payment', payment.id)
      return
    }
  }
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
      await tx.order.upsert({ where: { id: value.id }, create: { ...value, establishmentId: 'establishment', items: value.items as object, openedAt: new Date(value.openedAt), closedAt: value.closedAt ? new Date(value.closedAt) : null, kanbanHiddenAt: value.kanbanHiddenAt ? new Date(value.kanbanHiddenAt) : null }, update: { tableId: value.tableId, attendantName: value.attendantName, items: toPrismaJsonValue(value.items), openedAt: new Date(value.openedAt), discountCents: value.discountCents, serviceChargeRate: value.serviceChargeRate, status: value.status, productionStatus: value.productionStatus, totalCents: value.totalCents, closedAt: value.closedAt ? new Date(value.closedAt) : null, paymentMethod: value.paymentMethod, kanbanHiddenAt: value.kanbanHiddenAt ? new Date(value.kanbanHiddenAt) : null } })
    } else if (change.entityType === 'Payment') {
      const value = paymentSchema.parse(payload)
      await tx.payment.upsert({ where: { id: value.id }, create: { ...value, establishmentId: 'establishment', createdAt: new Date(value.createdAt) }, update: { orderId: value.orderId, method: value.method, amountCents: value.amountCents, receivedCents: value.receivedCents, changeCents: value.changeCents, createdAt: new Date(value.createdAt) } })
    } else if (change.entityType === 'Review') {
      const value = reviewSchema.parse(payload)
      await tx.review.upsert({ where: { id: value.id }, create: { ...value, establishmentId: 'establishment', createdAt: new Date(value.createdAt) }, update: { orderId: value.orderId, attendantName: value.attendantName, rating: value.rating, comment: value.comment, createdAt: new Date(value.createdAt) } })
    }
  })
}

async function purgeTenantHistory(client: TenantClient, tenantId: string, now = new Date()) {
  const cutoff = new Date(now.getTime() - ORDER_HISTORY_RETENTION_MS)
  const expiredOrders = await client.order.findMany({
    where: {
      AND: [
        { OR: [{ status: { in: ['PAID', 'CANCELED'] } }, { productionStatus: { in: ['COMPLETED', 'CANCELED'] } }] },
        { OR: [{ closedAt: { lt: cutoff } }, { closedAt: null, openedAt: { lt: cutoff } }] },
      ],
    },
    select: { id: true },
  })
  const orderIds = expiredOrders.map((order) => order.id)
  const expiredPayments = orderIds.length
    ? await client.payment.findMany({ where: { orderId: { in: orderIds } }, select: { id: true } })
    : []
  const deleteEvents = [
    ...expiredOrders.map((order) => ({ establishmentId: tenantId, eventId: randomUUID(), entityType: 'Order', entityId: order.id, operation: 'DELETE', payload: toPrismaJsonValue({ id: order.id }) })),
    ...expiredPayments.map((payment) => ({ establishmentId: tenantId, eventId: randomUUID(), entityType: 'Payment', entityId: payment.id, operation: 'DELETE', payload: toPrismaJsonValue({ id: payment.id }) })),
  ]
  await client.$transaction(async (tx) => {
    if (deleteEvents.length) await tx.syncChange.createMany({ data: deleteEvents })
    if (expiredPayments.length) await tx.payment.deleteMany({ where: { id: { in: expiredPayments.map((payment) => payment.id) } } })
    if (orderIds.length) await tx.order.deleteMany({ where: { id: { in: orderIds } } })
    if (orderIds.length) await tx.syncChange.deleteMany({ where: { entityType: 'Order', entityId: { in: orderIds }, operation: { not: 'DELETE' }, createdAt: { lt: now } } })
    if (expiredPayments.length) await tx.syncChange.deleteMany({ where: { entityType: 'Payment', entityId: { in: expiredPayments.map((payment) => payment.id) }, operation: { not: 'DELETE' }, createdAt: { lt: now } } })
    await tx.syncChange.deleteMany({ where: { entityType: { in: ['Order', 'Payment'] }, operation: 'DELETE', createdAt: { lt: cutoff } } })
  })
  return orderIds.length
}

let historyRetentionRun: Promise<void> | undefined

function runTenantHistoryRetention() {
  if (historyRetentionRun) return historyRetentionRun
  const current = (async () => {
    const tenants = await prisma.tenant.findMany({
      where: { archivedAt: null, databaseStatus: 'ACTIVE', encryptedDatabaseUrl: { not: null } },
      select: { id: true, encryptedDatabaseUrl: true },
    })
    for (const tenant of tenants) {
      if (!tenant.encryptedDatabaseUrl) continue
      try {
        const entry = tenantDatabaseUrl(tenant.id, tenant.encryptedDatabaseUrl)
        try {
          const removed = await purgeTenantHistory(entry.client, tenant.id)
          if (removed) app.log.info({ tenantId: tenant.id, removed }, 'Expired order history purged')
        } finally {
          releaseTenantClient(tenant.id)
        }
      } catch (error) {
        app.log.error({ tenantId: tenant.id, errorName: error instanceof Error ? error.name : 'UnknownError' }, 'Tenant history retention failed')
      }
    }
  })().finally(() => {
    if (historyRetentionRun === current) historyRetentionRun = undefined
  })
  historyRetentionRun = current
  return current
}

const allowedOrigins = process.env.WEB_ORIGIN?.split(',').map((origin) => origin.trim()).filter(Boolean)
await app.register(cors, {
  origin: allowedOrigins?.length ? allowedOrigins : ['http://localhost:5173'],
  methods: ['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
})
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

async function findPublicTenant(slug: string) {
  const tenant = await prisma.tenant.findUnique({ where: { publicSlug: slug } })
  if (!tenant || tenant.archivedAt || tenant.databaseStatus !== 'ACTIVE' || !tenant.encryptedDatabaseUrl || !hasActiveSubscription(tenant)) return undefined
  await ensureTenantDatabaseMigrated(tenant.id, tenant.encryptedDatabaseUrl)
  return tenant
}

app.get('/api/public/:slug/menu', async (request, reply) => {
  const params = z.object({ slug: z.string().min(3).max(80) }).parse(request.params)
  const tenant = await findPublicTenant(params.slug)
  if (!tenant) return reply.code(404).send({ error: 'Cardápio não disponível.' })
  const entry = tenantDatabaseUrl(tenant.id, tenant.encryptedDatabaseUrl!)
  try {
    const [establishment, products] = await Promise.all([
      entry.client.establishment.findUnique({ where: { id: 'establishment' } }),
      entry.client.product.findMany({ where: { establishmentId: 'establishment', active: true }, orderBy: [{ section: 'asc' }, { category: 'asc' }, { name: 'asc' }] }),
    ])
    if (!establishment) return reply.code(404).send({ error: 'Cardápio não disponível.' })
    return {
      establishment: { name: establishment.name, phone: establishment.phone, address: establishment.address, serviceChargeRate: establishment.serviceChargeRate },
      products: products.map(({ id, section, category, name, description, priceCents }) => ({ id, section, category, name, description, priceCents })),
    }
  } finally {
    releaseTenantClient(tenant.id)
  }
})

app.post('/api/public/:slug/orders', async (request, reply) => {
  const params = z.object({ slug: z.string().min(3).max(80) }).parse(request.params)
  const input = z.object({
    customerName: z.string().trim().min(1).max(120),
    items: z.array(z.object({ productId: z.string().min(1).max(120), quantity: z.number().int().min(1).max(30) })).min(1).max(40),
  }).parse(request.body)
  const tenant = await findPublicTenant(params.slug)
  if (!tenant) return reply.code(404).send({ error: 'Este estabelecimento não está recebendo pedidos.' })
  const entry = tenantDatabaseUrl(tenant.id, tenant.encryptedDatabaseUrl!)
  try {
    const products = await entry.client.product.findMany({
      where: { id: { in: input.items.map((item) => item.productId) }, establishmentId: 'establishment', active: true },
    })
    const productById = new Map(products.map((product) => [product.id, product]))
    if (input.items.some((item) => !productById.has(item.productId))) return reply.code(400).send({ error: 'Um ou mais produtos não estão disponíveis. Atualize o cardápio.' })
    const establishment = await entry.client.establishment.findUnique({ where: { id: 'establishment' } })
    if (!establishment) return reply.code(404).send({ error: 'Cardápio não disponível.' })
    const items = input.items.map(({ productId, quantity }) => {
      const product = productById.get(productId)!
      return { id: product.id, section: product.section, category: product.category, name: product.name, description: product.description, priceCents: product.priceCents, favorite: product.favorite, active: product.active, createdAt: product.createdAt.toISOString(), updatedAt: product.updatedAt.toISOString(), quantity }
    })
    const totalCents = calculateCheckout({
      lines: items.map((item) => ({ quantity: item.quantity, unitPriceCents: item.priceCents })),
      discountCents: 0,
      serviceChargeRate: establishment.serviceChargeRate,
    }).totalCents
    const openedAt = new Date()
    const order = {
      id: randomUUID(),
      tableId: `qr:${tenant.publicSlug}`,
      attendantName: input.customerName,
      items,
      openedAt: openedAt.toISOString(),
      discountCents: 0,
      serviceChargeRate: establishment.serviceChargeRate,
      status: 'OPEN' as const,
      productionStatus: 'RECEIVED' as const,
      totalCents,
    }
    await entry.client.$transaction(async (tx) => {
      await tx.order.create({
        data: { ...order, establishmentId: 'establishment', items: toPrismaJsonValue(items), openedAt },
      })
      await tx.syncChange.create({
        data: { establishmentId: tenant.id, eventId: randomUUID(), entityType: 'Order', entityId: order.id, operation: 'CREATE', payload: toPrismaJsonValue(order) },
      })
    })
    return reply.code(201).send({ orderId: order.id, totalCents, status: order.productionStatus })
  } finally {
    releaseTenantClient(tenant.id)
  }
})

app.get('/api/public/:slug/orders/:orderId', async (request, reply) => {
  const params = z.object({ slug: z.string().min(3).max(80), orderId: z.uuid() }).parse(request.params)
  const tenant = await findPublicTenant(params.slug)
  if (!tenant) return reply.code(404).send({ error: 'Pedido não encontrado.' })
  const entry = tenantDatabaseUrl(tenant.id, tenant.encryptedDatabaseUrl!)
  try {
    const order = await entry.client.order.findFirst({ where: { id: params.orderId, tableId: `qr:${tenant.publicSlug}` } })
    if (!order) return reply.code(404).send({ error: 'Pedido não encontrado.' })
    return { orderId: order.id, customerName: order.attendantName, status: order.productionStatus, totalCents: order.totalCents, openedAt: order.openedAt, items: order.items }
  } finally {
    releaseTenantClient(tenant.id)
  }
})

app.post('/api/crm/login', async (request, reply) => {
  const input = z.object({ email: z.email(), password: z.string().min(1) }).parse(request.body)
  const email = input.email.trim().toLowerCase()
  if (email === crmMasterEmail) {
    const expectedPassword = process.env.CRM_ADMIN_PASSWORD
    if (!expectedPassword) return reply.code(503).send({ error: 'CRM master password is not configured.' })
    const supplied = Buffer.from(`${email}\0${input.password}`)
    const expected = Buffer.from(`${crmMasterEmail}\0${expectedPassword}`)
    const emailDigest = createHmac('sha256', tokenSecret).update(supplied).digest()
    const expectedDigest = createHmac('sha256', tokenSecret).update(expected).digest()
    if (!timingSafeEqual(emailDigest, expectedDigest)) return reply.code(401).send({ error: 'Invalid CRM credentials.' })
    return { token: createToken(CRM_TOKEN_KIND, undefined, undefined, { crmEmail: crmMasterEmail, crmRole: 'MASTER' }) }
  }
  const profile = await prisma.crmProfile.findUnique({ where: { email } })
  if (!profile || !profile.active || (profile.role !== 'OPERATIONS' && profile.role !== 'SUPPORT') || !await verifyPassword(input.password, profile.passwordHash)) {
    return reply.code(401).send({ error: 'Invalid CRM credentials.' })
  }
  return {
    token: createToken(CRM_TOKEN_KIND, undefined, profile.authVersion, { crmEmail: profile.email, crmRole: profile.role, crmProfileId: profile.id }),
  }
})

app.get('/api/crm/session', async (request, reply) => {
  const claims = await authenticateCrm(request)
  if (!claims) return reply.code(401).send({ error: 'CRM authentication required.' })
  const profile = claims.crmProfileId ? await prisma.crmProfile.findUnique({ where: { id: claims.crmProfileId }, select: { name: true } }) : null
  return { email: claims.crmEmail, role: claims.crmRole, name: profile?.name ?? 'Perfil mestre' }
})

app.get('/api/crm/profiles', async (request, reply) => {
  if (!await requireCrmRole(request, reply, ['MASTER'])) return
  const profiles = await prisma.crmProfile.findMany({
    orderBy: { createdAt: 'desc' },
    select: { id: true, name: true, email: true, role: true, active: true, setupTokenExpiresAt: true, createdAt: true },
  })
  return { profiles }
})

app.post('/api/crm/profiles', async (request, reply) => {
  const claims = await requireCrmRole(request, reply, ['MASTER'])
  if (!claims) return
  const input = z.object({
    name: z.string().trim().min(2).max(120),
    email: z.string().trim().pipe(z.email().max(254)),
    role: z.enum(['OPERATIONS', 'SUPPORT']).default('OPERATIONS'),
  }).parse(request.body)
  const email = input.email.toLowerCase()
  if (email === crmMasterEmail || await prisma.crmProfile.findUnique({ where: { email }, select: { id: true } })) {
    return reply.code(409).send({ error: 'This email already has a CRM profile.' })
  }
  const setupToken = randomBytes(32).toString('base64url')
  const setupTokenHash = createHmac('sha256', tokenSecret).update(setupToken).digest('hex')
  try {
    const profile = await prisma.$transaction(async (client) => {
      const created = await client.crmProfile.create({
        data: {
          name: input.name,
          email,
          passwordHash: await hashPassword(randomBytes(32).toString('base64url')),
          role: input.role,
          setupTokenHash,
          setupTokenExpiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000),
        },
        select: { id: true, name: true, email: true, role: true, active: true, setupTokenExpiresAt: true, createdAt: true },
      })
      await recordCrmAudit(null, 'crm.profile.created', { email }, client, claims.crmEmail ?? crmMasterEmail)
      return created
    })
    return reply.code(201).send({ profile, setupToken })
  } catch (error) {
    if (error && typeof error === 'object' && 'code' in error && error.code === 'P2002') {
      return reply.code(409).send({ error: 'This email already has a CRM profile.' })
    }
    throw error
  }
})

app.post('/api/crm/profiles/:id/reset-password', async (request, reply) => {
  const claims = await requireCrmRole(request, reply, ['MASTER'])
  if (!claims) return
  const params = z.object({ id: z.uuid() }).parse(request.params)
  const setupToken = randomBytes(32).toString('base64url')
  const setupTokenHash = createHmac('sha256', tokenSecret).update(setupToken).digest('hex')
  const result = await prisma.$transaction(async (client) => {
    const updated = await client.crmProfile.updateMany({
      where: { id: params.id },
      data: { setupTokenHash, setupTokenExpiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000), authVersion: { increment: 1 } },
    })
    if (updated.count) await recordCrmAudit(null, 'crm.profile.password-reset', { profileId: params.id }, client, claims.crmEmail ?? crmMasterEmail)
    return updated
  })
  if (!result.count) {
    return reply.code(404).send({ error: 'CRM profile not found.' })
  }
  return { setupToken }
})

app.patch('/api/crm/profiles/:id', async (request, reply) => {
  const claims = await requireCrmRole(request, reply, ['MASTER'])
  if (!claims) return
  const params = z.object({ id: z.uuid() }).parse(request.params)
  const input = z.object({
    role: z.enum(['OPERATIONS', 'SUPPORT']).optional(),
    active: z.boolean().optional(),
  }).refine((value) => value.role !== undefined || value.active !== undefined).parse(request.body)
  const updated = await prisma.$transaction(async (client) => {
    const result = await client.crmProfile.updateMany({
      where: { id: params.id },
      data: { ...input, authVersion: { increment: 1 } },
    })
    if (!result.count) return false
    await recordCrmAudit(null, 'crm.profile.permissions-updated', { profileId: params.id, ...input }, client, claims.crmEmail ?? crmMasterEmail)
    return true
  })
  if (!updated) return reply.code(404).send({ error: 'CRM profile not found.' })
  const profile = await prisma.crmProfile.findUnique({
    where: { id: params.id },
    select: { id: true, name: true, email: true, role: true, active: true, setupTokenExpiresAt: true, createdAt: true },
  })
  return { profile }
})

app.post('/api/crm/profiles/setup-password', async (request, reply) => {
  const input = z.object({
    token: z.string().min(20).max(200),
    password: z.string().max(128),
  }).parse(request.body)
  const passwordFailures = getPasswordPolicyFailures(input.password)
  if (passwordFailures.length) return reply.code(400).send({ error: `A senha precisa atender a estes requisitos: ${passwordFailures.join(', ')}.` })
  const setupTokenHash = createHmac('sha256', tokenSecret).update(input.token).digest('hex')
  const profile = await prisma.crmProfile.findUnique({ where: { setupTokenHash } })
  if (!profile || !profile.setupTokenExpiresAt || profile.setupTokenExpiresAt <= new Date()) {
    return reply.code(400).send({ error: 'This setup link is invalid or expired. Ask the master profile for a new one.' })
  }
  const updated = await prisma.$transaction(async (client) => {
    const result = await client.crmProfile.updateMany({
      where: { id: profile.id, setupTokenHash, setupTokenExpiresAt: { gt: new Date() } },
      data: { passwordHash: await hashPassword(input.password), setupTokenHash: null, setupTokenExpiresAt: null, authVersion: { increment: 1 } },
    })
    if (!result.count) return false
    await recordCrmAudit(null, 'crm.profile.password-set', { email: profile.email }, client, profile.email)
    return true
  })
  if (!updated) return reply.code(400).send({ error: 'This setup link is invalid or expired. Ask the master profile for a new one.' })
  return { ok: true }
})

async function authenticatedTicketTenant(request: Parameters<typeof bearerClaims>[0], reply: { code: (statusCode: number) => { send: (payload: unknown) => unknown } }) {
  const claims = bearerClaims(request)
  if (claims?.kind !== TENANT_TOKEN_KIND || !claims.tenantId || claims.authVersion === undefined) {
    reply.code(401).send({ error: 'É necessário entrar na conta do estabelecimento.' })
    return undefined
  }
  const tenant = await prisma.tenant.findUnique({ where: { id: claims.tenantId } })
  if (!tenant || tenant.archivedAt || tenant.authVersion !== claims.authVersion) {
    reply.code(403).send({ error: 'A conta do estabelecimento não está ativa.' })
    return undefined
  }
  return tenant
}

app.post('/api/support/tickets', async (request, reply) => {
  const tenant = await authenticatedTicketTenant(request, reply)
  if (!tenant) return
  const input = z.object({
    subject: z.string().trim().min(4).max(120),
    category: z.enum(['ACCESS', 'BUG', 'QUESTION', 'DATA_REQUEST']),
    message: z.string().trim().min(10).max(4000),
    privacyNoticeAcknowledged: z.literal(true),
    authorizeSupport: z.boolean().default(false),
  }).parse(request.body)
  const now = new Date()
  const ticket = await prisma.$transaction(async (client) => {
    const created = await client.supportTicket.create({
      data: {
        tenantId: tenant.id,
        subject: input.subject,
        category: input.category,
        privacyNoticeAcknowledgedAt: now,
        supportApprovedAt: input.authorizeSupport ? now : null,
        messages: {
          create: {
            authorType: 'TENANT',
            authorName: tenant.contactName,
            authorEmail: tenant.email,
            body: input.message,
          },
        },
      },
    })
    await recordCrmAudit(tenant.id, 'support-ticket.created', { ticketId: created.id, category: created.category }, client, tenant.email)
    return created
  })
  return reply.code(201).send({ ticketId: ticket.id })
})

app.get('/api/support/tickets', async (request, reply) => {
  const tenant = await authenticatedTicketTenant(request, reply)
  if (!tenant) return
  const tickets = await prisma.supportTicket.findMany({
    where: { tenantId: tenant.id },
    orderBy: { updatedAt: 'desc' },
    take: 100,
    include: { messages: { orderBy: { createdAt: 'asc' } } },
  })
  return {
    tickets: tickets.map((ticket) => ({
      id: ticket.id,
      subject: ticket.subject,
      category: ticket.category,
      status: ticket.status,
      createdAt: ticket.createdAt,
      updatedAt: ticket.updatedAt,
      supportApproved: Boolean(ticket.supportApprovedAt && !ticket.supportAccessUsedAt),
      supportSessionActive: Boolean(ticket.supportSessionExpiresAt && ticket.supportSessionExpiresAt > new Date() && ticket.activeSupportTokenId),
      messages: ticket.messages.map(({ id, authorType, authorName, body, createdAt }) => ({ id, authorType, authorName, body, createdAt })),
    })),
  }
})

app.post('/api/support/tickets/:id/messages', async (request, reply) => {
  const tenant = await authenticatedTicketTenant(request, reply)
  if (!tenant) return
  const params = z.object({ id: z.uuid() }).parse(request.params)
  const input = z.object({ message: z.string().trim().min(1).max(4000) }).parse(request.body)
  const ticket = await prisma.supportTicket.findFirst({ where: { id: params.id, tenantId: tenant.id } })
  if (!ticket) return reply.code(404).send({ error: 'Ticket não encontrado.' })
  const result = await prisma.$transaction(async (client) => {
    const message = await client.supportTicketMessage.create({
      data: { ticketId: ticket.id, authorType: 'TENANT', authorName: tenant.contactName, authorEmail: tenant.email, body: input.message },
    })
    await client.supportTicket.update({
      where: { id: ticket.id },
      data: { status: 'OPEN', resolvedAt: null, supportApprovedAt: null, activeSupportTokenId: null, supportSessionExpiresAt: null },
    })
    await recordCrmAudit(tenant.id, 'support-ticket.reopened-by-tenant', { ticketId: ticket.id }, client, tenant.email)
    return message
  })
  return reply.code(201).send({ message: { id: result.id, authorType: result.authorType, authorName: result.authorName, body: result.body, createdAt: result.createdAt } })
})

app.patch('/api/support/tickets/:id/access-approval', async (request, reply) => {
  const tenant = await authenticatedTicketTenant(request, reply)
  if (!tenant) return
  const params = z.object({ id: z.uuid() }).parse(request.params)
  const input = z.object({ approved: z.boolean() }).parse(request.body)
  const ticket = await prisma.supportTicket.findFirst({ where: { id: params.id, tenantId: tenant.id } })
  if (!ticket) return reply.code(404).send({ error: 'Ticket não encontrado.' })
  if (ticket.status === 'RESOLVED' || ticket.status === 'CLOSED') return reply.code(409).send({ error: 'Reabra o ticket antes de autorizar o acesso.' })
  const now = new Date()
  await prisma.$transaction(async (client) => {
    await client.supportTicket.update({
      where: { id: ticket.id },
      data: {
        supportApprovedAt: input.approved ? now : null,
        supportAccessUsedAt: null,
        activeSupportTokenId: null,
        supportSessionExpiresAt: null,
      },
    })
    await recordCrmAudit(tenant.id, input.approved ? 'support-ticket.access-approved' : 'support-ticket.access-revoked', { ticketId: ticket.id }, client, tenant.email)
  })
  return { ok: true }
})

app.get('/api/crm/tickets', async (request, reply) => {
  if (!await requireCrmRole(request, reply, ['MASTER', 'OPERATIONS', 'SUPPORT'])) return
  const query = z.object({ status: z.enum(['OPEN', 'IN_PROGRESS', 'WAITING_CUSTOMER', 'RESOLVED', 'CLOSED']).optional() }).parse(request.query)
  const tickets = await prisma.supportTicket.findMany({
    where: query.status ? { status: query.status } : undefined,
    orderBy: { updatedAt: 'desc' },
    take: 100,
    include: {
      tenant: { select: { businessName: true, contactName: true } },
      messages: { orderBy: { createdAt: 'asc' } },
    },
  })
  return {
    tickets: tickets.map((ticket) => ({
      id: ticket.id,
      subject: ticket.subject,
      category: ticket.category,
      status: ticket.status,
      createdAt: ticket.createdAt,
      updatedAt: ticket.updatedAt,
      supportApproved: Boolean(ticket.supportApprovedAt && !ticket.supportAccessUsedAt),
      supportSessionActive: Boolean(ticket.supportSessionExpiresAt && ticket.supportSessionExpiresAt > new Date() && ticket.activeSupportTokenId),
      tenant: ticket.tenant,
      messages: ticket.messages.map(({ id, authorType, authorName, body, createdAt }) => ({ id, authorType, authorName, body, createdAt })),
    })),
  }
})

app.post('/api/crm/tickets/:id/messages', async (request, reply) => {
  const claims = await requireCrmRole(request, reply, ['MASTER', 'OPERATIONS', 'SUPPORT'])
  if (!claims) return
  const params = z.object({ id: z.uuid() }).parse(request.params)
  const input = z.object({ message: z.string().trim().min(1).max(4000) }).parse(request.body)
  const ticket = await prisma.supportTicket.findUnique({ where: { id: params.id } })
  if (!ticket) return reply.code(404).send({ error: 'Ticket não encontrado.' })
  if (ticket.status === 'RESOLVED' || ticket.status === 'CLOSED') return reply.code(409).send({ error: 'Reabra o ticket antes de responder.' })
  const result = await prisma.$transaction(async (client) => {
    const message = await client.supportTicketMessage.create({
      data: { ticketId: ticket.id, authorType: 'CRM', authorName: claims.crmEmail ?? 'Equipe Brubar', authorEmail: claims.crmEmail ?? crmMasterEmail, body: input.message },
    })
    await client.supportTicket.update({
      where: { id: ticket.id },
      data: { status: 'WAITING_CUSTOMER', activeSupportTokenId: null, supportSessionExpiresAt: null },
    })
    await recordCrmAudit(ticket.tenantId, 'support-ticket.replied', { ticketId: ticket.id }, client, claims.crmEmail ?? crmMasterEmail)
    return message
  })
  return reply.code(201).send({ message: { id: result.id, authorType: result.authorType, authorName: result.authorName, body: result.body, createdAt: result.createdAt } })
})

app.patch('/api/crm/tickets/:id', async (request, reply) => {
  const claims = await requireCrmRole(request, reply, ['MASTER', 'OPERATIONS', 'SUPPORT'])
  if (!claims) return
  const params = z.object({ id: z.uuid() }).parse(request.params)
  const input = z.object({ status: z.enum(['OPEN', 'IN_PROGRESS', 'WAITING_CUSTOMER', 'RESOLVED', 'CLOSED']) }).parse(request.body)
  const ticket = await prisma.supportTicket.findUnique({ where: { id: params.id }, select: { id: true, tenantId: true } })
  if (!ticket) return reply.code(404).send({ error: 'Ticket não encontrado.' })
  const isClosed = input.status === 'RESOLVED' || input.status === 'CLOSED'
  await prisma.$transaction(async (client) => {
    await client.supportTicket.update({
      where: { id: ticket.id },
      data: {
        status: input.status,
        resolvedAt: isClosed ? new Date() : null,
        ...(isClosed ? { supportApprovedAt: null } : {}),
        activeSupportTokenId: null,
        supportSessionExpiresAt: null,
      },
    })
    await recordCrmAudit(ticket.tenantId, 'support-ticket.status-updated', { ticketId: ticket.id, status: input.status }, client, claims.crmEmail ?? crmMasterEmail)
  })
  return { ok: true }
})

app.post('/api/crm/tickets/:id/support-session', async (request, reply) => {
  const claims = await requireCrmRole(request, reply, ['MASTER', 'OPERATIONS', 'SUPPORT'])
  if (!claims) return
  const params = z.object({ id: z.uuid() }).parse(request.params)
  const ticket = await prisma.supportTicket.findUnique({
    where: { id: params.id },
    include: { tenant: true },
  })
  if (!ticket) return reply.code(404).send({ error: 'Ticket não encontrado.' })
  if (ticket.status === 'RESOLVED' || ticket.status === 'CLOSED') return reply.code(409).send({ error: 'O ticket precisa estar aberto para iniciar o suporte.' })
  if (ticket.tenant.archivedAt || ticket.tenant.databaseStatus !== 'ACTIVE' || !ticket.tenant.encryptedDatabaseUrl) {
    return reply.code(409).send({ error: 'O cliente precisa estar ativo e com o banco vinculado para abrir o painel.' })
  }
  if (!ticket.supportApprovedAt || ticket.supportAccessUsedAt) return reply.code(403).send({ error: 'O cliente ainda não autorizou o acesso ao painel para este ticket.' })
  if (ticket.activeSupportTokenId && ticket.supportSessionExpiresAt && ticket.supportSessionExpiresAt > new Date()) {
    return reply.code(409).send({ error: 'Já existe uma sessão de suporte ativa para este ticket.' })
  }
  const tokenId = randomUUID()
  const now = new Date()
  const sessionExpiresAt = new Date(now.getTime() + SUPPORT_SESSION_MS)
  const supportToken = createToken(SUPPORT_TOKEN_KIND, ticket.tenantId, ticket.tenant.authVersion, {
    crmEmail: claims.crmEmail ?? crmMasterEmail,
    crmRole: claims.crmRole ?? 'MASTER',
  }, { ticketId: ticket.id, tokenId })
  const updated = await prisma.$transaction(async (client) => {
    const result = await client.supportTicket.updateMany({
      where: {
        id: ticket.id,
        supportApprovedAt: { not: null },
        supportAccessUsedAt: null,
        status: { in: ['OPEN', 'IN_PROGRESS', 'WAITING_CUSTOMER'] },
        OR: [{ activeSupportTokenId: null }, { supportSessionExpiresAt: { lte: now } }],
      },
      data: {
        status: 'IN_PROGRESS',
        supportAccessUsedAt: now,
        activeSupportTokenId: tokenId,
        supportSessionExpiresAt: sessionExpiresAt,
      },
    })
    if (!result.count) return false
    await recordCrmAudit(ticket.tenantId, 'support-session.started', { ticketId: ticket.id, expiresInMinutes: SUPPORT_SESSION_MS / 60000 }, client, claims.crmEmail ?? crmMasterEmail)
    return true
  })
  if (!updated) return reply.code(409).send({ error: 'A autorização foi usada ou revogada. Peça ao cliente para autorizar novamente.' })
  return { supportToken }
})

app.get('/api/crm/dashboard', async (request, reply) => {
  if (!await requireCrmRole(request, reply, ['MASTER'])) return

  const now = new Date()
  const firstMonth = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 11, 1))
  const monthKey = (date: Date) => `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, '0')}`
  const months = Array.from({ length: 12 }, (_, index) => {
    const date = new Date(Date.UTC(firstMonth.getUTCFullYear(), firstMonth.getUTCMonth() + index, 1))
    const parts = new Intl.DateTimeFormat('pt-BR', { month: 'short', year: '2-digit', timeZone: 'UTC' }).formatToParts(date)
    const month = parts.find((part) => part.type === 'month')?.value ?? ''
    const year = parts.find((part) => part.type === 'year')?.value ?? ''
    return { key: monthKey(date), label: `${month.replace('.', '')}/${year}`, subscriptionRevenueCents: 0, cancellations: 0, tickets: 0 }
  })
  const buckets = new Map(months.map((month) => [month.key, month]))
  const [tenants, payments, tickets, ticketStatuses, cancellationEvents] = await Promise.all([
    prisma.tenant.findMany({ select: { subscriptionStatus: true, monthlyAmountCents: true, trialEndsAt: true, nextDueAt: true } }),
    prisma.tenantPayment.findMany({ where: { paidAt: { gte: firstMonth } }, select: { paidAt: true, amountCents: true } }),
    prisma.supportTicket.findMany({ where: { createdAt: { gte: firstMonth } }, select: { createdAt: true } }),
    prisma.supportTicket.groupBy({ by: ['status'], _count: { _all: true } }),
    prisma.crmAuditLog.findMany({
      where: { createdAt: { gte: firstMonth }, OR: [{ action: 'tenant.archived' }, { action: 'subscription.updated' }] },
      select: { action: true, createdAt: true, details: true },
    }),
  ])

  for (const payment of payments) {
    const month = buckets.get(monthKey(payment.paidAt))
    if (month) month.subscriptionRevenueCents += payment.amountCents
  }
  for (const ticket of tickets) {
    const month = buckets.get(monthKey(ticket.createdAt))
    if (month) month.tickets += 1
  }
  for (const event of cancellationEvents) {
    const details = event.details
    const isCancellation = event.action === 'tenant.archived' || (
      event.action === 'subscription.updated'
      && details !== null
      && typeof details === 'object'
      && !Array.isArray(details)
      && details.subscriptionStatus === 'CANCELED'
    )
    if (!isCancellation) continue
    const month = buckets.get(monthKey(event.createdAt))
    if (month) month.cancellations += 1
  }

  const activeTenants = tenants.filter((tenant) => tenant.subscriptionStatus === 'ACTIVE' && hasActiveSubscription(tenant))
  const ticketCountByStatus = Object.fromEntries(ticketStatuses.map((status) => [status.status, status._count._all]))
  return {
    months,
    metrics: {
      activeTenants: activeTenants.length,
      monthlyRecurringRevenueCents: activeTenants.reduce((total, tenant) => total + tenant.monthlyAmountCents, 0),
      subscriptionRevenueCents: months.reduce((total, month) => total + month.subscriptionRevenueCents, 0),
      cancellations: months.reduce((total, month) => total + month.cancellations, 0),
      openTickets: (ticketCountByStatus.OPEN ?? 0) + (ticketCountByStatus.IN_PROGRESS ?? 0) + (ticketCountByStatus.WAITING_CUSTOMER ?? 0),
    },
  }
})

app.get('/api/crm/tenants', async (request, reply) => {
  const claims = await requireCrmRole(request, reply, ['MASTER', 'OPERATIONS'])
  if (!claims) return
  if (claims.crmRole === 'MASTER') {
    const tenants = await prisma.tenant.findMany({ orderBy: { createdAt: 'desc' }, include: { payments: { orderBy: { paidAt: 'desc' }, take: 5 } } })
    return { tenants: tenants.map(publicTenant) }
  }
  const tenants = await prisma.tenant.findMany({
    orderBy: { createdAt: 'desc' },
    select: { id: true, businessName: true, contactName: true, email: true, phone: true, createdAt: true },
  })
  return { tenants: tenants.map(operationalTenant) }
})

app.get('/api/crm/tenants/:id/audit', async (request, reply) => {
  if (!await requireCrmRole(request, reply, ['MASTER'])) return
  const params = z.object({ id: z.uuid() }).parse(request.params)
  const tenant = await prisma.tenant.findUnique({ where: { id: params.id }, select: { id: true } })
  if (!tenant) return reply.code(404).send({ error: 'Client not found.' })
  const events = await prisma.crmAuditLog.findMany({
    where: { tenantId: tenant.id },
    orderBy: { createdAt: 'desc' },
    take: 100,
  })
  return { events }
})

app.post('/api/crm/tenants', async (request, reply) => {
  const claims = await requireCrmRole(request, reply, ['MASTER', 'OPERATIONS'])
  if (!claims) return
  const input = z.object({
    businessName: z.string().trim().min(2).max(120),
    contactName: z.string().trim().min(2).max(120),
    email: z.string().trim().pipe(z.email().max(254)),
    phone: z.string().trim().min(6).max(40),
    planName: z.enum(['Básico', ...SUBSCRIPTION_PLANS.map((plan) => plan.name)]).optional(),
    monthlyAmountCents: z.number().int().min(0).max(100_000_000).optional(),
    trialDays: z.number().int().min(0).max(90).optional(),
    notes: z.string().max(2000).optional(),
  }).parse(request.body)
  if (claims.crmRole === 'MASTER' && (!input.planName || input.monthlyAmountCents === undefined || input.trialDays === undefined)) {
    return reply.code(400).send({ error: 'The master profile must provide the plan, monthly amount, and trial duration.' })
  }
  const planName = claims.crmRole === 'MASTER' ? input.planName ?? 'Básico' : 'Básico'
  const monthlyAmountCents = claims.crmRole === 'MASTER' ? input.monthlyAmountCents ?? 0 : 0
  const trialDays = claims.crmRole === 'MASTER' ? input.trialDays ?? 14 : 14
  const notes = claims.crmRole === 'MASTER' ? input.notes : undefined
  const existing = await prisma.tenant.findUnique({ where: { email: input.email.toLowerCase() } })
  if (existing) return reply.code(409).send({ error: 'This email is already registered.' })
  const now = new Date()
  const trialEndsAt = trialDays > 0 ? new Date(now.getTime() + trialDays * 86400000) : null
  const nextDueAt = trialEndsAt ?? new Date(now.getTime() + 30 * 86400000)
  const setupToken = randomBytes(32).toString('base64url')
  const setupTokenHash = createHmac('sha256', tokenSecret).update(setupToken).digest('hex')
  const slugBase = input.businessName.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'brubar'
  const publicSlug = `${slugBase}-${randomBytes(3).toString('hex')}`
  const tenant = await prisma.$transaction(async (client) => {
    const created = await client.tenant.create({
      data: {
        businessName: input.businessName,
        contactName: input.contactName,
        email: input.email.toLowerCase(),
        phone: input.phone,
        publicSlug,
        passwordHash: await hashPassword(randomBytes(32).toString('base64url')),
        passwordSetupTokenHash: setupTokenHash,
        passwordSetupExpiresAt: new Date(now.getTime() + 24 * 60 * 60 * 1000),
        planName,
        monthlyAmountCents,
        subscriptionStatus: trialDays > 0 ? 'TRIAL' : 'ACTIVE',
        trialEndsAt,
        nextDueAt,
        databaseStatus: 'PENDING_DATABASE',
        notes,
      },
    })
    await recordCrmAudit(created.id, 'tenant.created', { planName: created.planName, subscriptionStatus: created.subscriptionStatus }, client, claims.crmEmail)
    return created
  })
  return reply.code(201).send({ tenant: claims.crmRole === 'MASTER' ? publicTenant(tenant) : operationalTenant(tenant), setupToken })
})

app.patch('/api/crm/tenants/:id', async (request, reply) => {
  const claims = await requireCrmRole(request, reply, ['MASTER', 'OPERATIONS'])
  if (!claims) return
  const params = z.object({ id: z.uuid() }).parse(request.params)
  const input = z.object({
    businessName: z.string().trim().min(2).max(120),
    contactName: z.string().trim().min(2).max(120),
    email: z.string().trim().pipe(z.email().max(254)),
    phone: z.string().trim().min(6).max(40),
  }).parse(request.body)
  const tenant = await prisma.$transaction(async (client) => {
    const previous = await client.tenant.findUnique({ where: { id: params.id }, select: { email: true } })
    if (!previous) return null
    const updated = await client.tenant.update({
      where: { id: params.id },
      data: { ...input, email: input.email.toLowerCase() },
      include: { payments: { orderBy: { paidAt: 'desc' }, take: 5 } },
    })
    await recordCrmAudit(updated.id, 'tenant.updated', { emailChanged: previous.email !== updated.email }, client, claims.crmEmail)
    return updated
  }).catch((error: unknown) => {
    if (error && typeof error === 'object' && 'code' in error) {
      if (error.code === 'P2025') return null
      if (error.code === 'P2002') return 'duplicate'
    }
    throw error
  })
  if (tenant === 'duplicate') return reply.code(409).send({ error: 'This email is already registered.' })
  if (!tenant) return reply.code(404).send({ error: 'Client not found.' })
  return { tenant: claims.crmRole === 'MASTER' ? publicTenant(tenant) : operationalTenant(tenant) }
})

app.post('/api/crm/tenants/:id/reset-password', async (request, reply) => {
  const claims = await requireCrmRole(request, reply, ['MASTER'])
  if (!claims) return
  const params = z.object({ id: z.uuid() }).parse(request.params)
  const setupToken = randomBytes(32).toString('base64url')
  const setupTokenHash = createHmac('sha256', tokenSecret).update(setupToken).digest('hex')
  const updated = await prisma.$transaction(async (client) => {
    const result = await client.tenant.updateMany({
      where: { id: params.id, archivedAt: null },
      data: {
        passwordSetupTokenHash: setupTokenHash,
        passwordSetupExpiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000),
        authVersion: { increment: 1 },
      },
    })
    if (result.count) await recordCrmAudit(params.id, 'password.setup-link-issued', undefined, client, claims.crmEmail)
    return result
  })
  if (!updated.count) {
    const tenant = await prisma.tenant.findUnique({ where: { id: params.id }, select: { id: true } })
    return reply.code(tenant ? 409 : 404).send({ error: tenant ? 'Restore this client before resetting access.' : 'Client not found.' })
  }
  return { setupToken }
})

app.get('/api/auth/session', async (request, reply) => {
  const claims = bearerClaims(request)
  if ((claims?.kind !== TENANT_TOKEN_KIND && claims?.kind !== SUPPORT_TOKEN_KIND) || !claims.tenantId || claims.authVersion === undefined) {
    return reply.code(401).send({ error: 'Authentication required.' })
  }
  const tenant = await prisma.tenant.findUnique({ where: { id: claims.tenantId } })
  if (!tenant || tenant.archivedAt || tenant.authVersion !== claims.authVersion || tenant.databaseStatus !== 'ACTIVE' || !tenant.encryptedDatabaseUrl) {
    return reply.code(403).send({ error: 'Client access is not active.' })
  }
  if (claims.kind === SUPPORT_TOKEN_KIND && !await supportTokenIsActive(tenant.id, claims)) {
    return reply.code(403).send({ error: 'This support session has ended or been revoked.' })
  }
  if (claims.kind === TENANT_TOKEN_KIND && !hasActiveSubscription(tenant)) return reply.code(402).send({ error: 'Subscription is expired or suspended.' })
  return {
    tenantId: tenant.id,
    publicSlug: tenant.publicSlug,
    support: claims.kind === SUPPORT_TOKEN_KIND,
    user: { id: `user-${tenant.id}`, establishmentId: 'establishment', name: tenant.contactName, email: tenant.email, role: 'ADMIN' as const, createdAt: tenant.createdAt.toISOString() },
  }
})

app.post('/api/crm/tenants/:id/archive', async (request, reply) => {
  const claims = await requireCrmRole(request, reply, ['MASTER'])
  if (!claims) return
  const params = z.object({ id: z.uuid() }).parse(request.params)
  const input = z.object({ archived: z.boolean() }).parse(request.body)
  const tenant = await prisma.$transaction(async (client) => {
    const updated = await client.tenant.update({
      where: { id: params.id },
      data: input.archived
        ? { archivedAt: new Date(), subscriptionStatus: 'CANCELED', authVersion: { increment: 1 } }
        : { archivedAt: null, subscriptionStatus: 'SUSPENDED', authVersion: { increment: 1 } },
      include: { payments: { orderBy: { paidAt: 'desc' }, take: 5 } },
    })
    await recordCrmAudit(updated.id, input.archived ? 'tenant.archived' : 'tenant.restored', undefined, client, claims.crmEmail)
    return updated
  }).catch((error: unknown) => {
    if (error && typeof error === 'object' && 'code' in error && error.code === 'P2025') return null
    throw error
  })
  if (!tenant) return reply.code(404).send({ error: 'Client not found.' })
  return { tenant: publicTenant(tenant) }
})

app.patch('/api/crm/tenants/:id/subscription', async (request, reply) => {
  const claims = await requireCrmRole(request, reply, ['MASTER'])
  if (!claims) return
  const params = z.object({ id: z.uuid() }).parse(request.params)
  const input = z.object({
    planName: z.string().trim().min(1).max(80),
    monthlyAmountCents: z.number().int().min(0).max(100_000_000),
    subscriptionStatus: crmStatusSchema,
    trialEndsAt: z.iso.datetime().nullable(),
    nextDueAt: z.iso.datetime().nullable(),
    notes: z.string().max(2000).nullable(),
  }).superRefine((value, context) => {
    if (value.subscriptionStatus === 'ACTIVE' && !value.nextDueAt) context.addIssue({ code: 'custom', path: ['nextDueAt'], message: 'A due date is required for an active subscription.' })
    if (value.subscriptionStatus === 'TRIAL' && !value.trialEndsAt) context.addIssue({ code: 'custom', path: ['trialEndsAt'], message: 'A trial end date is required for a trial subscription.' })
  }).parse(request.body)
  const currentTenant = await prisma.tenant.findUnique({ where: { id: params.id } })
  if (!currentTenant) return reply.code(404).send({ error: 'Client not found.' })
  if (input.planName !== 'Básico' && !getSubscriptionPlan(input.planName) && input.planName !== currentTenant.planName) {
    return reply.code(400).send({ error: 'Select a plan available in the subscription catalog.' })
  }
  const revokeSessions = input.subscriptionStatus === 'SUSPENDED' || input.subscriptionStatus === 'CANCELED'
  const tenant = await prisma.$transaction(async (client) => {
    const updated = await client.tenant.update({
      where: { id: params.id },
      data: { ...input, trialEndsAt: input.trialEndsAt ? new Date(input.trialEndsAt) : null, nextDueAt: input.nextDueAt ? new Date(input.nextDueAt) : null, ...(revokeSessions ? { authVersion: { increment: 1 } } : {}) },
      include: { payments: { orderBy: { paidAt: 'desc' }, take: 5 } },
    })
    await recordCrmAudit(updated.id, 'subscription.updated', { planName: updated.planName, subscriptionStatus: updated.subscriptionStatus }, client, claims.crmEmail)
    return updated
  }).catch((error: unknown) => {
    if (error && typeof error === 'object' && 'code' in error && error.code === 'P2025') return null
    throw error
  })
  if (!tenant) return reply.code(404).send({ error: 'Client not found.' })
  return { tenant: publicTenant(tenant) }
})

app.post('/api/crm/tenants/:id/payments', async (request, reply) => {
  const claims = await requireCrmRole(request, reply, ['MASTER'])
  if (!claims) return
  const params = z.object({ id: z.uuid() }).parse(request.params)
  const input = z.object({
    amountCents: z.number().int().positive().max(100_000_000),
    method: z.enum(['PIX', 'TRANSFER', 'CASH', 'OTHER']),
    paidAt: z.iso.datetime(),
    periodStartsAt: z.iso.datetime().optional(),
    periodEndsAt: z.iso.datetime(),
    reference: z.string().max(120).optional(),
    note: z.string().max(1000).optional(),
  }).superRefine((value, context) => {
    const periodEndsAt = new Date(value.periodEndsAt).getTime()
    const paidAt = new Date(value.paidAt).getTime()
    const periodStartsAt = value.periodStartsAt ? new Date(value.periodStartsAt).getTime() : undefined
    if (periodEndsAt <= paidAt) context.addIssue({ code: 'custom', path: ['periodEndsAt'], message: 'The subscription period must end after the payment date.' })
    if (periodStartsAt !== undefined && periodStartsAt >= periodEndsAt) context.addIssue({ code: 'custom', path: ['periodStartsAt'], message: 'The subscription period must start before it ends.' })
  }).parse(request.body)
  const tenant = await prisma.tenant.findUnique({ where: { id: params.id } })
  if (!tenant) return reply.code(404).send({ error: 'Client not found.' })
  if (tenant.archivedAt) return reply.code(409).send({ error: 'Restore this client before registering a payment.' })
  const payment = await prisma.$transaction(async (client) => {
    const created = await client.tenantPayment.create({
      data: { tenantId: tenant.id, amountCents: input.amountCents, method: input.method, paidAt: new Date(input.paidAt), periodStartsAt: input.periodStartsAt ? new Date(input.periodStartsAt) : null, periodEndsAt: new Date(input.periodEndsAt), reference: input.reference, note: input.note },
    })
    await client.tenant.update({
      where: { id: tenant.id },
      data: { subscriptionStatus: 'ACTIVE', nextDueAt: new Date(input.periodEndsAt), billingAlertMessage: null, billingAlertCreatedAt: null },
    })
    await recordCrmAudit(tenant.id, 'payment.recorded', { amountCents: input.amountCents, method: input.method, periodEndsAt: input.periodEndsAt }, client, claims.crmEmail)
    return created
  })
  return reply.code(201).send({ payment })
})

app.get('/api/crm/plan-requests', async (request, reply) => {
  if (!await requireCrmRole(request, reply, ['MASTER'])) return
  const requests = await prisma.planChangeRequest.findMany({
    where: { status: 'PENDING' },
    include: { tenant: { select: { id: true, businessName: true, contactName: true, email: true, planName: true, monthlyAmountCents: true } } },
    orderBy: { requestedAt: 'asc' },
  })
  return { requests }
})

app.patch('/api/crm/plan-requests/:id', async (request, reply) => {
  const claims = await requireCrmRole(request, reply, ['MASTER'])
  if (!claims) return
  const params = z.object({ id: z.uuid() }).parse(request.params)
  const input = z.object({ decision: z.enum(['APPROVE', 'REJECT']) }).parse(request.body)
  const outcome = await prisma.$transaction(async (client) => {
    const planRequest = await client.planChangeRequest.findUnique({ where: { id: params.id }, include: { tenant: true } })
    if (!planRequest) return 'missing' as const
    if (planRequest.status !== 'PENDING') return 'resolved' as const
    const plan = getSubscriptionPlan(planRequest.requestedPlanName)
    if (!plan || planRequest.tenant.archivedAt) return 'unavailable' as const
    const now = new Date()
    const updatedRequest = await client.planChangeRequest.updateMany({
      where: { id: planRequest.id, status: 'PENDING' },
      data: { status: input.decision === 'APPROVE' ? 'APPROVED' : 'REJECTED', resolvedAt: now, resolvedBy: claims.crmEmail },
    })
    if (!updatedRequest.count) return 'resolved' as const
    if (input.decision === 'APPROVE') {
      await client.tenant.update({
        where: { id: planRequest.tenantId },
        data: { planName: plan.name, monthlyAmountCents: plan.monthlyAmountCents },
      })
    }
    const message = input.decision === 'APPROVE'
      ? `Sua solicitação foi aprovada. Seu plano agora é ${plan.name}.`
      : `Sua solicitação de upgrade para ${plan.name} não foi aprovada. Fale com a equipe Brubar se precisar de ajuda.`
    await client.crmNotification.create({
      data: { tenantId: planRequest.tenantId, title: 'Solicitação de upgrade atualizada', message, senderEmail: claims.crmEmail ?? crmMasterEmail },
    })
    await recordCrmAudit(planRequest.tenantId, `subscription.upgrade-${input.decision.toLowerCase()}`, { requestId: planRequest.id, planName: plan.name }, client, claims.crmEmail)
    return { tenantId: planRequest.tenantId, requestedPlanName: plan.name, decision: input.decision }
  })
  if (outcome === 'missing') return reply.code(404).send({ error: 'Upgrade request not found.' })
  if (outcome === 'resolved') return reply.code(409).send({ error: 'This upgrade request has already been resolved.' })
  if (outcome === 'unavailable') return reply.code(409).send({ error: 'The client or requested plan is no longer available.' })
  return { request: outcome }
})

app.post('/api/crm/notifications', async (request, reply) => {
  const claims = await requireCrmRole(request, reply, ['MASTER'])
  if (!claims) return
  const common = {
    title: z.string().trim().min(2).max(100),
    message: z.string().trim().min(2).max(2000),
  }
  const input = z.discriminatedUnion('audience', [
    z.object({ ...common, audience: z.literal('all') }),
    z.object({ ...common, audience: z.literal('tenant'), tenantId: z.uuid() }),
  ]).parse(request.body)
  const tenants = input.audience === 'all'
    ? await prisma.tenant.findMany({ where: { archivedAt: null, databaseStatus: 'ACTIVE' }, select: { id: true } })
    : await prisma.tenant.findMany({ where: { id: input.tenantId, archivedAt: null, databaseStatus: 'ACTIVE' }, select: { id: true } })
  if (!tenants.length) return reply.code(input.audience === 'all' ? 409 : 404).send({ error: input.audience === 'all' ? 'There are no active clients to notify.' : 'The selected client is unavailable.' })
  await prisma.crmNotification.createMany({
    data: tenants.map((tenant) => ({
      tenantId: tenant.id,
      title: input.title,
      message: input.message,
      senderEmail: claims.crmEmail ?? crmMasterEmail,
    })),
  })
  await recordCrmAudit(input.audience === 'tenant' ? input.tenantId : null, 'notification.sent', { audience: input.audience, recipientCount: tenants.length }, prisma, claims.crmEmail)
  return reply.code(201).send({ recipientCount: tenants.length })
})

app.post('/api/crm/tenants/:id/billing-alert', async (request, reply) => {
  const claims = await requireCrmRole(request, reply, ['MASTER'])
  if (!claims) return
  const params = z.object({ id: z.uuid() }).parse(request.params)
  const input = z.object({ message: z.string().trim().min(2).max(1000) }).parse(request.body)
  const tenant = await prisma.tenant.findFirst({ where: { id: params.id, archivedAt: null }, select: { id: true } })
  if (!tenant) return reply.code(404).send({ error: 'Active client not found.' })
  const updated = await prisma.tenant.update({
    where: { id: tenant.id },
    data: { billingAlertMessage: input.message, billingAlertCreatedAt: new Date() },
    select: { billingAlertMessage: true, billingAlertCreatedAt: true },
  })
  await recordCrmAudit(tenant.id, 'billing-alert.sent', { messageLength: input.message.length }, prisma, claims.crmEmail)
  return { billingAlert: updated }
})

app.delete('/api/crm/tenants/:id/billing-alert', async (request, reply) => {
  const claims = await requireCrmRole(request, reply, ['MASTER'])
  if (!claims) return
  const params = z.object({ id: z.uuid() }).parse(request.params)
  const tenant = await prisma.tenant.updateMany({
    where: { id: params.id, archivedAt: null, billingAlertMessage: { not: null } },
    data: { billingAlertMessage: null, billingAlertCreatedAt: null },
  })
  if (!tenant.count) return reply.code(404).send({ error: 'An active billing alert was not found.' })
  await recordCrmAudit(params.id, 'billing-alert.resolved', undefined, prisma, claims.crmEmail)
  return { ok: true }
})

app.post('/api/crm/tenants/:id/link-database', async (request, reply) => {
  const claims = await requireCrmRole(request, reply, ['MASTER'])
  if (!claims) return
  const params = z.object({ id: z.uuid() }).parse(request.params)
  const input = z.object({ databaseUrl: z.string().trim().min(30).max(2000), copyLegacyData: z.boolean() }).parse(request.body)
  const url = normalizeTenantDatabaseUrl(input.databaseUrl)
  if (!url) return reply.code(400).send({ error: 'Informe uma URL interna PostgreSQL do Render. Em desenvolvimento local, somente localhost pode ser usado.' })
  const tenant = await prisma.tenant.findUnique({ where: { id: params.id } })
  if (!tenant) return reply.code(404).send({ error: 'Client not found.' })
  if (tenant.archivedAt) return reply.code(409).send({ error: 'Restore this client before linking a database.' })
  if (tenant.databaseStatus === 'LINKING') return reply.code(409).send({ error: 'A database link is already in progress for this client.' })
  if (tenant.databaseStatus === 'ACTIVE') return reply.code(409).send({ error: 'This client already has a linked database. Use the migration process before replacing it.' })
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
  const claim = await prisma.tenant.updateMany({
    where: {
      id: tenant.id,
      databaseStatus: { in: ['PENDING_DATABASE', 'FAILED'] },
    },
    data: { databaseStatus: 'LINKING' },
  })
  if (claim.count !== 1) return reply.code(409).send({ error: 'This client is already being linked or has an active database.' })
  try {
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
    const updated = await prisma.$transaction(async (client) => {
      const linked = await client.tenant.update({
        where: { id: tenant.id },
        data: { databaseStatus: 'ACTIVE', databaseResourceId: null, encryptedDatabaseUrl: encryptDatabaseUrl(url) },
      })
      await recordCrmAudit(tenant.id, 'database.linked', undefined, client, claims.crmEmail)
      return linked
    })
    const previousClient = tenantClients.get(tenant.id)
    tenantClients.delete(tenant.id)
    if (previousClient) void previousClient.client.$disconnect().catch((error: unknown) => app.log.error({ errorName: error instanceof Error ? error.name : 'UnknownError' }, 'Tenant database disconnect failed'))
    return { tenant: publicTenant(updated) }
  } catch (error) {
    await prisma.tenant.update({ where: { id: tenant.id }, data: { databaseStatus: 'FAILED', databaseResourceId: null } })
    await recordCrmAudit(tenant.id, 'database.link-failed', undefined, prisma, claims.crmEmail)
    app.log.error({ tenantId: tenant.id, errorName: error instanceof Error ? error.name : 'UnknownError' }, 'Tenant database linking failed')
    return reply.code(502).send({ error: 'Database linking failed. Check the Render resource and server logs, then retry.' })
  }
})

app.post('/api/auth/login', async (request, reply) => {
  const input = z.object({ email: z.string().trim().pipe(z.email()), password: z.string().min(1) }).parse(request.body)
  const tenant = await prisma.tenant.findUnique({ where: { email: input.email.toLowerCase() } })
  if (!tenant || tenant.archivedAt || tenant.passwordSetupTokenHash || !await verifyPassword(input.password, tenant.passwordHash)) return reply.code(401).send({ error: 'E-mail ou senha inválidos.' })
  if (tenant.databaseStatus !== 'ACTIVE' || !tenant.encryptedDatabaseUrl) return reply.code(403).send({ error: 'A conta ainda aguarda a configuração do banco de dados.' })
  const subscriptionActive = hasActiveSubscription(tenant)
  if (!subscriptionActive && !tenant.billingAlertMessage) return reply.code(402).send({ error: 'Assinatura vencida ou suspensa. Entre em contato com o suporte.' })
  return {
    token: createToken(TENANT_TOKEN_KIND, tenant.id, tenant.authVersion),
    tenantId: tenant.id,
    publicSlug: tenant.publicSlug,
    subscriptionActive,
    user: { id: `user-${tenant.id}`, establishmentId: 'establishment', name: tenant.contactName, email: tenant.email, role: 'ADMIN' as const, createdAt: tenant.createdAt.toISOString() },
  }
})

app.post('/api/auth/setup-password', async (request, reply) => {
  const input = z.object({
    token: z.string().min(32).max(128),
    password: z.string().max(128),
  }).parse(request.body)
  const passwordFailures = getPasswordPolicyFailures(input.password)
  if (passwordFailures.length) return reply.code(400).send({ error: `A senha precisa atender a estes requisitos: ${passwordFailures.join(', ')}.` })
  const setupTokenHash = createHmac('sha256', tokenSecret).update(input.token).digest('hex')
  const tenant = await prisma.tenant.findUnique({ where: { passwordSetupTokenHash: setupTokenHash } })
  if (!tenant || !tenant.passwordSetupExpiresAt || tenant.passwordSetupExpiresAt <= new Date() || tenant.archivedAt) {
    return reply.code(400).send({ error: 'O convite é inválido ou expirou. Solicite um novo link ao administrador.' })
  }
  const updated = await prisma.tenant.updateMany({
    where: { id: tenant.id, passwordSetupTokenHash: setupTokenHash, passwordSetupExpiresAt: { gt: new Date() } },
    data: { passwordHash: await hashPassword(input.password), passwordSetupTokenHash: null, passwordSetupExpiresAt: null },
  })
  if (updated.count !== 1) return reply.code(400).send({ error: 'O convite já foi utilizado ou expirou. Solicite um novo link ao administrador.' })
  return { ok: true }
})

async function authenticatedTenant(request: Parameters<typeof bearerClaims>[0], reply: { code: (statusCode: number) => { send: (payload: unknown) => unknown } }) {
  const claims = bearerClaims(request)
  if ((claims?.kind !== TENANT_TOKEN_KIND && claims?.kind !== SUPPORT_TOKEN_KIND) || !claims.tenantId || claims.authVersion === undefined) {
    reply.code(401).send({ error: 'Authentication required.' })
    return undefined
  }
  const tenant = await prisma.tenant.findUnique({ where: { id: claims.tenantId } })
  if (!tenant || tenant.archivedAt || tenant.authVersion !== claims.authVersion || tenant.databaseStatus !== 'ACTIVE' || !tenant.encryptedDatabaseUrl) {
    reply.code(403).send({ error: 'Client database is not active.' })
    return undefined
  }
  if (claims.kind === SUPPORT_TOKEN_KIND && !await supportTokenIsActive(tenant.id, claims)) {
    reply.code(403).send({ error: 'This support session has ended or been revoked.' })
    return undefined
  }
  if (claims.kind === TENANT_TOKEN_KIND && !hasActiveSubscription(tenant)) {
    reply.code(402).send({ error: 'Subscription is expired or suspended.' })
    return undefined
  }
  try {
    await ensureTenantDatabaseMigrated(tenant.id, tenant.encryptedDatabaseUrl)
  } catch (error) {
    app.log.error({ tenantId: tenant.id, errorName: error instanceof Error ? error.name : 'UnknownError' }, 'Tenant database migration failed')
    reply.code(503).send({ error: 'Não foi possível atualizar o banco deste estabelecimento.' })
    return undefined
  }
  const entry = tenantDatabaseUrl(tenant.id, tenant.encryptedDatabaseUrl)
  return { tenant, client: entry.client, support: claims.kind === SUPPORT_TOKEN_KIND, supportActorEmail: claims.crmEmail }
}

async function authenticatedTenantAccount(request: Parameters<typeof bearerClaims>[0], reply: { code: (statusCode: number) => { send: (payload: unknown) => unknown } }) {
  const claims = bearerClaims(request)
  if (claims?.kind !== TENANT_TOKEN_KIND || !claims.tenantId || claims.authVersion === undefined) {
    reply.code(401).send({ error: 'Tenant authentication required.' })
    return undefined
  }
  const tenant = await prisma.tenant.findUnique({ where: { id: claims.tenantId } })
  if (!tenant || tenant.archivedAt || tenant.authVersion !== claims.authVersion || tenant.databaseStatus !== 'ACTIVE') {
    reply.code(403).send({ error: 'Client account is not active.' })
    return undefined
  }
  return tenant
}

app.get('/api/auth/profile', async (request, reply) => {
  const tenant = await authenticatedTenantAccount(request, reply)
  if (!tenant) return
  const pendingRequest = await prisma.planChangeRequest.findFirst({
    where: { tenantId: tenant.id, status: 'PENDING' },
    select: { id: true, requestedPlanName: true, requestedAt: true },
  })
  const expiredTrial = tenant.subscriptionStatus === 'TRIAL' && (!tenant.trialEndsAt || tenant.trialEndsAt <= new Date())
  const expiredActive = tenant.subscriptionStatus === 'ACTIVE' && Boolean(tenant.nextDueAt && tenant.nextDueAt <= new Date())
  return {
    tenant: {
      businessName: tenant.businessName,
      planName: tenant.planName,
      monthlyAmountCents: tenant.monthlyAmountCents,
      subscriptionStatus: expiredTrial || expiredActive ? 'PAST_DUE' : tenant.subscriptionStatus,
      trialEndsAt: tenant.trialEndsAt,
      nextDueAt: tenant.nextDueAt,
      billingAlertMessage: tenant.billingAlertMessage,
      billingAlertCreatedAt: tenant.billingAlertCreatedAt,
    },
    pendingPlanChangeRequest: pendingRequest,
  }
})

app.post('/api/auth/subscription/upgrade-request', async (request, reply) => {
  const tenant = await authenticatedTenantAccount(request, reply)
  if (!tenant) return
  const input = z.object({ planName: z.enum(SUBSCRIPTION_PLANS.map((plan) => plan.name) as [string, ...string[]]) }).parse(request.body)
  const plan = getSubscriptionPlan(input.planName)
  if (!plan || !isUpgradePlan(tenant.planName, plan.name)) {
    return reply.code(400).send({ error: 'Choose a plan higher than your current subscription.' })
  }
  const existingRequest = await prisma.planChangeRequest.findFirst({
    where: { tenantId: tenant.id, status: 'PENDING' },
    select: { id: true },
  })
  if (existingRequest) return reply.code(409).send({ error: 'You already have an upgrade request awaiting review.' })
  const planRequest = await prisma.planChangeRequest.create({
    data: { tenantId: tenant.id, requestedPlanName: plan.name, requestedMonthlyAmountCents: plan.monthlyAmountCents },
    select: { id: true, requestedPlanName: true, requestedAt: true, status: true },
  })
  await recordCrmAudit(tenant.id, 'subscription.upgrade-requested', { requestId: planRequest.id, planName: plan.name }, prisma, tenant.email)
  return reply.code(201).send({ request: planRequest })
})

app.get('/api/auth/notifications', async (request, reply) => {
  const tenant = await authenticatedTenantAccount(request, reply)
  if (!tenant) return
  const notifications = await prisma.crmNotification.findMany({
    where: { tenantId: tenant.id },
    orderBy: { createdAt: 'desc' },
    take: 50,
    select: { id: true, title: true, message: true, senderEmail: true, createdAt: true, readAt: true },
  })
  return { notifications }
})

app.patch('/api/auth/notifications/:id/read', async (request, reply) => {
  const tenant = await authenticatedTenantAccount(request, reply)
  if (!tenant) return
  const params = z.object({ id: z.uuid() }).parse(request.params)
  const result = await prisma.crmNotification.updateMany({
    where: { id: params.id, tenantId: tenant.id, readAt: null },
    data: { readAt: new Date() },
  })
  if (!result.count) return reply.code(404).send({ error: 'Unread notification not found.' })
  return { ok: true }
})

app.post('/api/auth/notifications/read-all', async (request, reply) => {
  const tenant = await authenticatedTenantAccount(request, reply)
  if (!tenant) return
  const result = await prisma.crmNotification.updateMany({
    where: { tenantId: tenant.id, readAt: null },
    data: { readAt: new Date() },
  })
  return { updatedCount: result.count }
})

app.post('/api/sync/push', async (request, reply) => {
  const context = await authenticatedTenant(request, reply)
  if (!context) return
  try {
    const input = pushSchema.parse(request.body)
    for (const change of input.changes) await applyChange(context.client, context.tenant.id, change)
    if (context.support) await recordCrmAudit(context.tenant.id, 'support-session.data-changed', { changeCount: input.changes.length, entities: [...new Set(input.changes.map((change) => change.entityType))] }, prisma, context.supportActorEmail ?? crmMasterEmail)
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
      since: z.iso.datetime().optional(),
      sinceId: z.uuid().optional(),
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
const host = process.env.NODE_ENV === 'production' ? '0.0.0.0' : '127.0.0.1'
await app.listen({ port, host })
const historyRetentionTimer = setInterval(() => {
  void runTenantHistoryRetention().catch((error: unknown) => app.log.error({ errorName: error instanceof Error ? error.name : 'UnknownError' }, 'Scheduled history retention failed'))
}, 24 * 60 * 60 * 1000)
historyRetentionTimer.unref()
void runTenantHistoryRetention().catch((error: unknown) => app.log.error({ errorName: error instanceof Error ? error.name : 'UnknownError' }, 'Startup history retention failed'))

async function shutdown() {
  clearInterval(tenantClientReaper)
  clearInterval(historyRetentionTimer)
  await app.close()
  await Promise.all([...tenantClients.values()].map(({ client }) => client.$disconnect()))
  await prisma.$disconnect()
}

process.on('SIGTERM', () => { void shutdown() })
process.on('SIGINT', () => { void shutdown() })
