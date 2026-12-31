import { encryptionKey, encryptDatabaseUrl, decryptDatabaseUrl } from './database-crypto.ts'
import { isDeepStrictEqual } from 'node:util'
import { releaseRevision, validateRemoteStage } from './release.ts'
import 'dotenv/config'
import { createCipheriv, createHash, createHmac, randomBytes, randomUUID, scrypt, timingSafeEqual } from 'node:crypto'
import { mkdir, readdir, readFile, stat, unlink, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { bindDatabase, prepareTenant, verifyNeonRuntime } from './database-binding.ts'
import { databaseResourceId, isNeon, neonUrl } from './database-url.ts'
import Fastify from 'fastify'
import cors from '@fastify/cors'
import { Prisma, PrismaClient } from '@prisma/client'
import { z } from 'zod'
import { buildSyncCursorFilter } from './sync-cursor.ts'
import { buildOverdueSuspensionFilter } from './subscription-lifecycle.ts'
import { buildSharedTenantDatabaseUrl, buildTenantCredentialUrl, buildTenantDatabaseRole, normalizeTenantDatabaseUrl } from './database-url.ts'
import { calculateCheckout } from '../src/domain/finance.ts'
import { normalizeRetentionPolicy } from '../src/domain/order-history.ts'
import { getPasswordPolicyFailures } from '../src/domain/password-policy.ts'
import { syncPlanFeatures } from '../src/domain/subscription-plans.ts'
import { InMemoryRateLimiter } from './rate-limit.ts'
import { base32Encode, verifyTotp } from './totp.ts'
import { MFA_SETUP_TOKEN_KIND, MFA_VERIFY_TOKEN_KIND, databaseFingerprint, hasForeignTenantData, isMfaEnrollmentOpen } from './p0-security.ts'
import { SYSTEM_ROLES } from '../src/domain/equipe.ts'
import {
  equipeAllowFutureFromEnv, equipeFeatureGate, registerEquipeRoutes,
  type EquipeTenantContext,
} from './equipe-routes.ts'
import { PrismaEquipeRepository, type EquipePrismaClient } from './equipe-prisma-repository.ts'

const centralUrl = process.env.DATABASE_URL ?? ''
const prisma = new PrismaClient({ datasourceUrl: isNeon(centralUrl) ? neonUrl(centralUrl, true) : centralUrl })
const app = Fastify({ logger: true, bodyLimit: 1024 * 1024 })
const maintenance = process.env.BRUBAR_MAINTENANCE === 'true'
if (maintenance) {
  app.addHook('onRequest', async (request, reply) => {
    if (request.url !== '/live' && request.url !== '/health') {
      return reply.header('retry-after', '60').header('cache-control', 'no-store')
        .code(503).send({ error: 'Manutenção temporária. Sincronização pausada.' })
    }
  })
}
app.setErrorHandler((error, _request, reply) => {
  const fastifyError = error as { code?: string; validation?: unknown }
  if (fastifyError.code === 'FST_ERR_CTP_INVALID_JSON_BODY') return reply.code(400).send({ error: 'JSON inválido.' })
  if (error instanceof z.ZodError) return reply.code(400).send({ error: 'Dados inválidos.', details: error.issues.map((issue) => ({ path: issue.path.join('.'), message: issue.message })) })
  const statusCode = (error as { statusCode?: number }).statusCode
  if (statusCode === 403) return reply.code(403).send({ error: 'Feature unavailable.', code: 'FEATURE_NOT_AVAILABLE' })
  if (statusCode === 409) return reply.code(409).send({ error: 'Conflito entre alterações da comanda.', code: 'SYNC_CONFLICT' })
  app.log.warn({ errorName: error instanceof Error ? error.name : 'UnknownError' }, 'Request handling failed')
  return reply.code(500).send({ error: 'Erro interno temporário.' })
})
const tokenSecret = process.env.AUTH_TOKEN_SECRET ?? ''
const CRM_TOKEN_KIND = 'crm'
const TENANT_TOKEN_KIND = 'tenant'
const SUPPORT_TOKEN_KIND = 'support'
const MFA_TOKEN_KIND = 'mfa'
const PASSWORD_CHANGE_TOKEN_KIND = 'password-change'
const TEMPORARY_PASSWORD_MARKER_PREFIX = 'temporary-password:'
// Senha temporária aleatória por reset (nunca uma padrão conhecida):
// mostrada uma única vez no CRM para o suporte repassar ao cliente.
function generateTemporaryPassword() {
  const alphabet = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'
  const bytes = randomBytes(8)
  const suffix = [...bytes].map((byte) => alphabet[byte % alphabet.length]).join('')
  return `Brubar-${suffix}`
}
const CRM_SESSION_MS = 8 * 60 * 60 * 1000
const TENANT_SESSION_MS = 30 * 24 * 60 * 60 * 1000
const SUPPORT_SESSION_MS = 30 * 60 * 1000
const MFA_SETUP_SESSION_MS = 5 * 60 * 1000
const crmStatusSchema = z.enum(['TRIAL', 'ACTIVE', 'PAST_DUE', 'SUSPENDED', 'CANCELED'])
const changeSchema = z.object({
  id: z.uuid(),
  entityType: z.enum(['Establishment', 'VenueTable', 'Product', 'Order', 'Payment', 'Review', 'AdminUser', 'RetentionPolicy', 'FinancialLedger']),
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
  appearance: z.object({ theme: z.enum(['light', 'dark']), contrast: z.enum(['standard', 'high']), brightness: z.number().min(0).max(120), pixKey: z.string().max(77).optional(), pixReceiverName: z.string().max(60).optional(), pixCity: z.string().max(40).optional(), employees: z.array(z.object({ id: z.string().max(80), name: z.string().trim().min(1).max(80), role: z.string().trim().max(60).optional(), active: z.boolean() })).max(100).optional(), menuCategories: z.array(z.string().trim().min(1).max(60)).max(60).optional(), logoUpdatedAt: z.string().max(40).optional(), customerCoupons: z.array(z.object({ id: z.string().max(80), code: z.string().trim().min(1).max(40), kind: z.enum(['PERCENT', 'FIXED']), value: z.number().min(0).max(10000000), active: z.boolean(), expiresAt: z.string().max(40).optional(), maxUses: z.number().int().min(0).max(1000000).optional(), usedCount: z.number().int().min(0).max(1000000), minSubtotalCents: z.number().int().min(0).max(10000000).optional() })).max(200).optional(), loyaltyAccounts: z.array(z.object({ phone: z.string().max(20), name: z.string().max(80).optional(), points: z.number().int().min(0).max(100000000), earnedOrderIds: z.array(z.string().max(80)).max(10000) })).max(5000).optional(), inventoryItems: z.array(z.object({ id: z.string().max(80), name: z.string().trim().min(1).max(80), unit: z.string().trim().min(1).max(20), quantity: z.number().min(-1000000).max(1000000), minQuantity: z.number().min(0).max(1000000), costCents: z.number().int().min(0).max(10000000).optional() })).max(1000).optional(), productRecipes: z.array(z.object({ productId: z.string().max(80), lines: z.array(z.object({ inventoryItemId: z.string().max(80), quantity: z.number().min(0).max(100000) })).max(50) })).max(1000).optional(), inventoryProcessedOrderIds: z.array(z.string().max(80)).max(10000).optional() }).optional(),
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
  publicRequestId: z.string().uuid().optional(),
  tableId: z.string(),
  attendantName: z.string(),
  serverName: z.string().trim().max(80).optional(),
  items: z.array(z.record(z.string(), z.unknown())),
  openedAt: z.iso.datetime(),
  discountCents: z.number(),
  serviceChargeRate: z.number(),
  status: z.enum(['OPEN', 'PAID', 'CANCELED']),
  productionStatus: z.enum(['RECEIVED', 'PREPARING', 'READY', 'COMPLETED', 'CANCELED']),
  totalCents: z.number().optional(),
  closedAt: z.iso.datetime().optional(),
  updatedAt: z.iso.datetime().optional(),
  paymentMethod: z.enum(['PIX', 'CASH', 'DEBIT', 'CREDIT', 'OTHER']).optional(),
  kanbanHiddenAt: z.iso.datetime().optional(),
})
const paymentSchema = z.object({
  id: z.string(),
  orderId: z.string(),
  method: z.enum(['PIX', 'CASH', 'DEBIT', 'CREDIT', 'OTHER']),
  amountCents: z.number().int().nonnegative(),
  receivedCents: z.number().optional(),
  changeCents: z.number().optional(),
  createdAt: z.iso.datetime(),
})
const retentionPolicySchema = z.object({
  establishmentId: z.literal('establishment'),
  operationalDays: z.number().int().min(30).max(365),
  archiveDays: z.number().int().min(30).max(2555),
  financialDays: z.number().int().min(365).max(2555),
  updatedAt: z.iso.datetime(),
})
const financialLedgerSchema = z.object({
  id: z.string().min(1),
  orderId: z.string().min(1),
  establishmentId: z.literal('establishment'),
  closedAt: z.iso.datetime(),
  status: z.string().min(1),
  paymentMethod: z.string().nullable(),
  subtotalCents: z.number().int().min(0),
  discountCents: z.number().int().min(0),
  serviceChargeCents: z.number().int().min(0),
  totalCents: z.number().int().min(0),
  itemCount: z.number().int().min(0),
  archivedAt: z.iso.datetime(),
})
const reviewSchema = z.object({
  id: z.string(),
  orderId: z.string(),
  attendantName: z.string(),
  rating: z.number().int().min(1).max(5),
  comment: z.string().optional(),
  createdAt: z.iso.datetime(),
})
const planFeatureSchema = z.object({
  key: z.string().trim().min(1).max(80),
  name: z.string().trim().min(2).max(120),
  status: z.enum(['AVAILABLE', 'FUTURE', 'DISABLED']),
})
const planInputSchema = z.object({
  name: z.string().trim().min(2).max(80),
  slug: z.string().trim().regex(/^[a-z0-9-]+$/).min(2).max(80),
  description: z.string().trim().min(2).max(500),
  monthlyAmountCents: z.number().int().min(0).max(100_000_000),
  maxUsers: z.number().int().min(0).max(100_000),
  features: z.array(planFeatureSchema).max(100),
  active: z.boolean(),
  sortOrder: z.number().int().min(0).max(1000),
})

type CrmRole = 'MASTER' | 'OPERATIONS' | 'SUPPORT' | 'SALES'
type CrmIdentity = { crmEmail: string; crmRole: CrmRole; crmProfileId?: string }
type TokenClaims = { kind: string; sid: string; tenantId?: string; authVersion?: number; crmEmail?: string; crmRole?: CrmRole; crmProfileId?: string; supportTicketId?: string; supportTokenId?: string; pixDigest?: string; mfaSecretEncrypted?: string; exp: number }
type TenantClient = InstanceType<typeof PrismaClient>
type TenantClientEntry = { url: string; client: TenantClient; lastUsedAt: number; activeRequests: number }
const tenantClients = new Map<string, TenantClientEntry>()
const tenantMigrations = new Map<string, { encryptedUrl: string; task: Promise<void> }>()
const TENANT_CLIENT_LIMIT = 20
const TENANT_CLIENT_IDLE_MS = 5 * 60 * 1000
const crmMasterEmail = (process.env.CRM_ADMIN_EMAIL ?? 'browndarklive@gmail.com').trim().toLowerCase()

function requireSecretConfiguration() {
  validateRemoteStage(process.env)
  if (process.env.NODE_ENV === 'production' && (tokenSecret.length < 32 || !process.env.CRM_ADMIN_PASSWORD)) {
    throw new Error('Configure AUTH_TOKEN_SECRET (32+ chars) and CRM_ADMIN_PASSWORD.')
  }
  if (process.env.NODE_ENV === 'production') {
    encryptionKey()
  }
}

function createToken(kind: string, tenantId?: string, authVersion?: number, crmIdentity?: CrmIdentity, supportAccess?: { ticketId: string; tokenId: string }, extraClaims?: { mfaSecretEncrypted?: string }) {
  if (tokenSecret.length < 32) throw new Error('AUTH_TOKEN_SECRET must contain at least 32 characters.')
  const lifetime = kind === CRM_TOKEN_KIND ? CRM_SESSION_MS : kind === SUPPORT_TOKEN_KIND ? SUPPORT_SESSION_MS : kind === MFA_TOKEN_KIND || kind === MFA_SETUP_TOKEN_KIND || kind === MFA_VERIFY_TOKEN_KIND ? MFA_SETUP_SESSION_MS : kind === PASSWORD_CHANGE_TOKEN_KIND ? 15 * 60 * 1000 : TENANT_SESSION_MS
  const sid = randomUUID()
  const payload = Buffer.from(JSON.stringify({ kind, sid, ...(tenantId ? { tenantId } : {}), ...(authVersion !== undefined ? { authVersion } : {}), ...crmIdentity, ...(supportAccess ? { supportTicketId: supportAccess.ticketId, supportTokenId: supportAccess.tokenId } : {}), ...extraClaims, exp: Date.now() + lifetime })).toString('base64url')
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
    return claims.exp > Date.now() && typeof claims.sid === 'string' && claims.sid.length > 0 ? claims : undefined
  } catch {
    return undefined
  }
}

const PIX_CHANGE_TOKEN_KIND = 'pix-change'
function pixSettingsDigest(appearance: { pixKey?: string; pixReceiverName?: string; pixCity?: string } | null | undefined) {
  return createHmac('sha256', tokenSecret).update(JSON.stringify([appearance?.pixKey ?? '', appearance?.pixReceiverName ?? '', appearance?.pixCity ?? ''])).digest('hex')
}
function createPixChangeToken(tenantId: string, pixDigest: string) {
  const payload = Buffer.from(JSON.stringify({ kind: PIX_CHANGE_TOKEN_KIND, sid: randomUUID(), tenantId, pixDigest, exp: Date.now() + 12 * 60 * 60 * 1000 })).toString('base64url')
  const signature = createHmac('sha256', tokenSecret).update(payload).digest('base64url')
  return `${payload}.${signature}`
}

function sessionHash(claims: TokenClaims) {
  return createHmac('sha256', tokenSecret).update(`${claims.kind}:${claims.sid}`).digest('hex')
}

async function isSessionRevoked(claims: TokenClaims) {
  const revoked = await prisma.revokedSession.findUnique({
    where: { sessionHash: sessionHash(claims) },
    select: { expiresAt: true },
  })
  return Boolean(revoked && revoked.expiresAt > new Date())
}

async function revokeSession(claims: TokenClaims) {
  await prisma.revokedSession.upsert({
    where: { sessionHash: sessionHash(claims) },
    create: {
      sessionHash: sessionHash(claims),
      kind: claims.kind,
      tenantId: claims.tenantId ?? null,
      crmProfileId: claims.crmProfileId ?? null,
      expiresAt: new Date(claims.exp),
    },
    update: { expiresAt: new Date(claims.exp) },
  })
}

const TENANT_COOKIE = 'brubar_tenant_session'
const CRM_COOKIE = 'brubar_crm_session'

function readCookie(cookieHeader: string | undefined, name: string) {
  if (!cookieHeader) return undefined
  for (const part of cookieHeader.split(';')) {
    const [rawName, ...rawValue] = part.trim().split('=')
    if (rawName === name) return decodeURIComponent(rawValue.join('='))
  }
  return undefined
}

function bearerClaims(request: { headers: { authorization?: string; cookie?: string }; url?: string }) {
  const value = request.headers.authorization
  if (value?.startsWith('Bearer ')) return verifyToken(value.slice(7))
  // The shop and the CRM can be logged in at the same time in one browser.
  // Pick the cookie that belongs to the route being called, otherwise the
  // tenant cookie shadows the CRM session (and vice versa).
  const cookieNames = request.url?.startsWith('/api/crm')
    ? [CRM_COOKIE, TENANT_COOKIE]
    : [TENANT_COOKIE, CRM_COOKIE]
  for (const name of cookieNames) {
    const cookieToken = readCookie(request.headers.cookie, name)
    if (cookieToken) return verifyToken(cookieToken)
  }
  return undefined
}

function csrfForClaims(claims: TokenClaims) {
  return createHmac('sha256', tokenSecret).update(`csrf:${claims.sid}`).digest('base64url')
}

function isValidCookieCsrf(request: { headers: { cookie?: string; [key: string]: unknown } }, claims: TokenClaims) {
  const header = request.headers['x-csrf-token']
  if (typeof header !== 'string') return false
  const expected = csrfForClaims(claims)
  const actual = Buffer.from(header)
  const expectedBuffer = Buffer.from(expected)
  return actual.length === expectedBuffer.length && timingSafeEqual(actual, expectedBuffer)
}

function sessionCookie(name: string, token: string, maxAgeSeconds: number) {
  const secure = process.env.NODE_ENV === 'production' ? '; Secure' : ''
  return `${name}=${encodeURIComponent(token)}; HttpOnly; Path=/; SameSite=Lax; Max-Age=${maxAgeSeconds}${secure}`
}

async function authenticateCrm(request: { headers: { authorization?: string } }) {
  const claims = bearerClaims(request)
  if (claims?.kind !== CRM_TOKEN_KIND) return undefined
  if (await isSessionRevoked(claims)) return undefined
  if (claims.crmRole === 'MASTER' && claims.crmEmail === crmMasterEmail && !claims.crmProfileId) return claims
  if ((claims.crmRole !== 'OPERATIONS' && claims.crmRole !== 'SUPPORT' && claims.crmRole !== 'SALES') || !claims.crmProfileId || !claims.crmEmail || claims.authVersion === undefined) return undefined
  const profile = await prisma.crmProfile.findUnique({
    where: { id: claims.crmProfileId },
    select: { email: true, authVersion: true, role: true, active: true },
  })
  if (!profile || !profile.active || profile.email !== claims.crmEmail || profile.authVersion !== claims.authVersion || profile.role !== claims.crmRole || (profile.role !== 'OPERATIONS' && profile.role !== 'SUPPORT' && profile.role !== 'SALES')) return undefined
  return claims
}

async function requireCrmRole(request: { headers: { authorization?: string } }, reply: { code: (statusCode: number) => { send: (payload: unknown) => unknown } }, roles: CrmRole[]) {
  const claims = await authenticateCrm(request)
  if (!claims) {
    reply.code(401).send({ error: 'Sua sessão expirou. Entre novamente.' })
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

function isAllowedSubscriptionTransition(from: string, to: string) {
  const allowed: Record<string, string[]> = {
    TRIAL: ['TRIAL', 'ACTIVE', 'PAST_DUE', 'SUSPENDED', 'CANCELED'],
    ACTIVE: ['ACTIVE', 'PAST_DUE', 'SUSPENDED', 'CANCELED'],
    PAST_DUE: ['PAST_DUE', 'ACTIVE', 'SUSPENDED', 'CANCELED'],
    SUSPENDED: ['SUSPENDED', 'ACTIVE', 'CANCELED'],
    CANCELED: ['CANCELED', 'ACTIVE'],
  }
  return Boolean(allowed[from]?.includes(to))
}

type TenantEntitlements = {
  planName: string
  maxUsers: number
  features: Record<string, 'AVAILABLE' | 'FUTURE' | 'DISABLED'>
  premiumFeatures: string[]
}

async function resolveTenantEntitlements(tenant: { planId: string | null; planName: string }) {
  const plan = tenant.planId
    ? await prisma.subscriptionPlan.findUnique({ where: { id: tenant.planId } })
    : await prisma.subscriptionPlan.findUnique({ where: { name: tenant.planName } })
  const features: Record<string, 'AVAILABLE' | 'FUTURE' | 'DISABLED'> = {}
  for (const feature of syncPlanFeatures(plan?.name ?? tenant.planName, plan?.features)) {
    features[feature.key] = feature.status
  }
  return {
    planName: plan?.name ?? tenant.planName,
    maxUsers: plan?.maxUsers ?? fallbackPlanMaxUsers(tenant.planName),
    features,
    premiumFeatures: Object.entries(features)
      .filter(([, status]) => status === 'FUTURE' || status === 'DISABLED')
      .map(([key]) => key),
  } satisfies TenantEntitlements
}

function fallbackPlanMaxUsers(planName: string) {
  return planName === 'Essencial' ? 2 : planName === 'Pro' ? 10 : planName === 'Premium' ? 0 : 1
}

function entitlementDenied(reply: { code: (statusCode: number) => { send: (payload: unknown) => unknown } }, feature: string) {
  reply.code(403).send({
    error: 'Este recurso não está incluído no plano atual.',
    code: 'FEATURE_NOT_ENTITLED',
    feature,
  })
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
  language?: string
  monthlyAmountCents: number
  subscriptionStatus: string
  trialEndsAt: Date | null
  nextDueAt: Date | null
  billingAlertMessage: string | null
  billingAlertCreatedAt: Date | null
  onboardingStatus: string
  onboardingStep: number
  onboardingError: string | null
  onboardingCompletedAt: Date | null
  discountPercentBps: number
  discountAmountCents: number
  couponCode: string | null
  databaseStatus: string
  databaseResourceId: string | null
  legacyImportKey: string | null
  notes: string | null
  createdAt: Date
  payments?: Array<{ id: string; amountCents: number; method: string; status: string; provider: string; providerPaymentId: string | null; paymentKind: string; prorationCents: number; paidAt: Date; periodStartsAt: Date | null; periodEndsAt: Date | null; reference: string | null; note: string | null }>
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
    language: tenant.language ?? 'pt-BR',
    monthlyAmountCents: tenant.monthlyAmountCents,
    subscriptionStatus: expiredTrial || expiredActive ? 'PAST_DUE' : tenant.subscriptionStatus,
    trialEndsAt: tenant.trialEndsAt,
    nextDueAt: tenant.nextDueAt,
    billingAlertMessage: tenant.billingAlertMessage,
    billingAlertCreatedAt: tenant.billingAlertCreatedAt,
    onboardingStatus: tenant.onboardingStatus,
    onboardingStep: tenant.onboardingStep,
    onboardingError: tenant.onboardingError,
    onboardingCompletedAt: tenant.onboardingCompletedAt,
    discountPercentBps: tenant.discountPercentBps,
    discountAmountCents: tenant.discountAmountCents,
    couponCode: tenant.couponCode,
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
      status: payment.status,
      provider: payment.provider,
      providerPaymentId: payment.providerPaymentId,
      paymentKind: payment.paymentKind,
      prorationCents: payment.prorationCents,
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
  language?: string
  createdAt: Date
}) {
  return {
    id: tenant.id,
    businessName: tenant.businessName,
    contactName: tenant.contactName,
    email: tenant.email,
    phone: tenant.phone,
    language: tenant.language ?? 'pt-BR',
    createdAt: tenant.createdAt,
  }
}

function publicSubscriptionPlan(plan: {
  id: string
  name: string
  slug: string
  description: string
  monthlyAmountCents: number
  maxUsers: number
  features: unknown
  active: boolean
  sortOrder: number
}) {
  return {
    id: plan.id,
    name: plan.name,
    slug: plan.slug,
    description: plan.description,
    monthlyAmountCents: plan.monthlyAmountCents,
    maxUsers: plan.maxUsers,
    features: syncPlanFeatures(plan.name, plan.features),
    active: plan.active,
    sortOrder: plan.sortOrder,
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

function ensureTenantDatabaseMigrated(tenantId: string, encryptedUrl: string) {
  const existing = tenantMigrations.get(tenantId)
  if (existing?.encryptedUrl === encryptedUrl) return existing.task
  const migration = prepareTenant(decryptDatabaseUrl(encryptedUrl), tenantId).catch((error: unknown) => {
    if (tenantMigrations.get(tenantId)?.task === migration) tenantMigrations.delete(tenantId)
    throw error
  })
  tenantMigrations.set(tenantId, { encryptedUrl, task: migration })
  return migration
}

function syncConflict(message: string): never {
  throw Object.assign(new Error(message), { statusCode: 409 })
}

async function hasRecentDeleteTombstone(client: Prisma.TransactionClient, entityType: 'Order' | 'Payment', entityId: string) {
  const tombstone = await client.syncChange.findFirst({
    where: { entityType, entityId, operation: 'DELETE' },
    select: { id: true },
  })
  return Boolean(tombstone)
}

async function applyChange(tx: Prisma.TransactionClient, tenantId: string, change: z.infer<typeof changeSchema>, kitchen: boolean, settlements: Set<string>, pixChangeToken?: string) {
  if (change.entityType === 'AdminUser') syncConflict('Use account management for users.')
  const payloadValue = typeof change.payload === 'string' ? JSON.parse(change.payload) as unknown : change.payload
  const payload = toPrismaJsonValue(z.record(z.string(), z.unknown()).parse(payloadValue))
  const prior = await tx.syncChange.findUnique({ where: { eventId: change.id } })
  if (prior) {
    if (prior.establishmentId !== tenantId || prior.entityType !== change.entityType || prior.entityId !== change.entityId ||
        prior.operation !== change.operation || !isDeepStrictEqual(prior.payload, payload)) syncConflict('Conflicting event ID.')
    return
  }
  if (change.operation !== 'DELETE' && (change.entityType === 'Order' || change.entityType === 'Payment')) {
    if (await hasRecentDeleteTombstone(tx, change.entityType, change.entityId)) syncConflict('Deleted financial record.')
  }
  await tx.syncChange.create({
    data: { eventId: change.id, establishmentId: tenantId, entityType: change.entityType, entityId: change.entityId, operation: change.operation, payload },
  })
  if (change.operation === 'DELETE') {
    if (change.entityType === 'VenueTable') await tx.venueTable.deleteMany({ where: { id: change.entityId, establishmentId: 'establishment' } })
    if (change.entityType === 'Product') await tx.product.deleteMany({ where: { id: change.entityId, establishmentId: 'establishment' } })
    if (change.entityType === 'Order') {
      const order = await tx.order.findUnique({ where: { id: change.entityId } })
      if (order) {
        const payments = await tx.payment.findMany({ where: { orderId: order.id }, orderBy: { createdAt: 'desc' }, take: 1 })
        const payment = payments[0]
        const items = Array.isArray(order.items) ? order.items as Array<{ quantity?: number; priceCents?: number }> : []
        const itemCount = items.reduce((sum, item) => sum + (Number(item.quantity) || 0), 0)
        const subtotalCents = items.reduce((sum, item) => sum + (Number(item.quantity) || 0) * (Number(item.priceCents) || 0), 0)
        const totalCents = order.totalCents ?? subtotalCents
        await tx.financialLedger.upsert({
          where: { establishmentId_orderId: { establishmentId: 'establishment', orderId: order.id } },
          create: { id: `ledger:${order.id}`, establishmentId: 'establishment', orderId: order.id, closedAt: order.closedAt ?? order.openedAt, status: 'CANCELED', paymentMethod: order.paymentMethod ?? payment?.method ?? null, subtotalCents, discountCents: order.discountCents, serviceChargeCents: Math.max(0, totalCents - subtotalCents + order.discountCents), totalCents, itemCount, archivedAt: new Date() },
          update: { closedAt: order.closedAt ?? order.openedAt, status: 'CANCELED', paymentMethod: order.paymentMethod ?? payment?.method ?? null, subtotalCents, discountCents: order.discountCents, serviceChargeCents: Math.max(0, totalCents - subtotalCents + order.discountCents), totalCents, itemCount },
        })
        await tx.order.update({ where: { id: order.id }, data: { status: 'CANCELED', productionStatus: 'CANCELED', attendantName: 'Cliente anonimizado', closedAt: order.closedAt ?? new Date(), items: [] } })
      }
    }
    if (change.entityType === 'Payment') {
      const payment = await tx.payment.findUnique({ where: { id: change.entityId } })
      if (payment) {
        await tx.financialLedger.updateMany({ where: { establishmentId: 'establishment', orderId: payment.orderId }, data: { paymentMethod: payment.method, totalCents: payment.amountCents } })
      }
    }
    if (change.entityType === 'Review') await tx.review.deleteMany({ where: { id: change.entityId, establishmentId: 'establishment' } })
    return
  }
  if (change.entityType === 'Establishment') {
    const value = establishmentSchema.parse(payload)
    const current = await tx.establishment.findUnique({ where: { id: 'establishment' }, select: { appearance: true } })
    const currentAppearance = (current?.appearance ?? {}) as { pixKey?: string; pixReceiverName?: string; pixCity?: string }
    if (pixSettingsDigest(currentAppearance) !== pixSettingsDigest(value.appearance)) {
      const claims = pixChangeToken ? verifyToken(pixChangeToken) : undefined
      if (!claims || claims.kind !== PIX_CHANGE_TOKEN_KIND || claims.tenantId !== tenantId || claims.pixDigest !== pixSettingsDigest(value.appearance)) {
        throw Object.assign(new Error('Confirme a senha da conta para alterar os dados Pix.'), { statusCode: 403 })
      }
    }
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
    if (value.id !== change.entityId) syncConflict('Order ID mismatch.')
    if (value.status === 'PAID') settlements.add(value.id)
    const existing = await tx.order.findUnique({ where: { id: value.id } })
    const paidCompletion = value.status === 'PAID' && value.productionStatus === 'COMPLETED'
    if (!kitchen && !paidCompletion && (value.productionStatus !== (existing?.productionStatus ?? 'RECEIVED') ||
        (value.kanbanHiddenAt ?? null) !== (existing?.kanbanHiddenAt?.toISOString() ?? null))) {
      throw Object.assign(new Error('Kitchen feature required.'), { statusCode: 403 })
    }
    if (existing?.status === 'PAID' && (value.status !== 'PAID' || value.totalCents !== existing.totalCents ||
        value.paymentMethod !== existing.paymentMethod || value.closedAt !== existing.closedAt?.toISOString() ||
        !isDeepStrictEqual(value.items, existing.items) || value.discountCents !== existing.discountCents ||
        value.serviceChargeRate !== existing.serviceChargeRate)) syncConflict('Order already settled.')
    if (value.updatedAt && existing && existing.updatedAt.getTime() > Date.parse(value.updatedAt)) {
      const conflict = new Error('Comanda foi alterada em outro dispositivo.') as Error & { statusCode: number }
      conflict.statusCode = 409
      throw conflict
    }
    const { serverName: _serverName, ...orderValue } = value
    await tx.order.upsert({ where: { id: value.id }, create: { ...orderValue, establishmentId: 'establishment', items: value.items as object, openedAt: new Date(value.openedAt), closedAt: value.closedAt ? new Date(value.closedAt) : null, kanbanHiddenAt: value.kanbanHiddenAt ? new Date(value.kanbanHiddenAt) : null }, update: { tableId: value.tableId, attendantName: value.attendantName, items: toPrismaJsonValue(value.items), openedAt: new Date(value.openedAt), discountCents: value.discountCents, serviceChargeRate: value.serviceChargeRate, status: value.status, productionStatus: value.productionStatus, totalCents: value.totalCents, closedAt: value.closedAt ? new Date(value.closedAt) : null, paymentMethod: value.paymentMethod, kanbanHiddenAt: value.kanbanHiddenAt ? new Date(value.kanbanHiddenAt) : null, updatedAt: value.updatedAt ? new Date(value.updatedAt) : undefined, ...(value.publicRequestId ? { publicRequestId: value.publicRequestId } : {}) } })
  } else if (change.entityType === 'Payment') {
    const value = paymentSchema.parse(payload)
    if (value.id !== change.entityId) syncConflict('Payment ID mismatch.')
    settlements.add(value.orderId)
    const order = await tx.order.findUnique({ where: { id: value.orderId } })
    if (!order || order.status === 'CANCELED') syncConflict('Order unavailable.')
    const paid = await tx.payment.findFirst({ where: { OR: [{ orderId: value.orderId }, { id: value.id }] } })
    if (paid) syncConflict('Payment already recorded.')
    await tx.payment.upsert({ where: { id: value.id }, create: { ...value, establishmentId: 'establishment', createdAt: new Date(value.createdAt) }, update: { orderId: value.orderId, method: value.method, amountCents: value.amountCents, receivedCents: value.receivedCents, changeCents: value.changeCents, createdAt: new Date(value.createdAt) } })
  } else if (change.entityType === 'RetentionPolicy') {
    const value = retentionPolicySchema.parse(payload)
    await tx.retentionPolicy.upsert({
      where: { establishmentId: 'establishment' },
      create: { establishmentId: 'establishment', operationalDays: value.operationalDays, archiveDays: value.archiveDays, financialDays: value.financialDays, updatedAt: new Date(value.updatedAt) },
      update: { operationalDays: value.operationalDays, archiveDays: value.archiveDays, financialDays: value.financialDays, updatedAt: new Date(value.updatedAt) },
    })
  } else if (change.entityType === 'FinancialLedger') {
    const value = financialLedgerSchema.parse(payload)
    await tx.financialLedger.upsert({
      where: { establishmentId_orderId: { establishmentId: 'establishment', orderId: value.orderId } },
      create: { id: value.id, establishmentId: 'establishment', orderId: value.orderId, closedAt: new Date(value.closedAt), status: value.status, paymentMethod: value.paymentMethod, subtotalCents: value.subtotalCents, discountCents: value.discountCents, serviceChargeCents: value.serviceChargeCents, totalCents: value.totalCents, itemCount: value.itemCount, archivedAt: new Date(value.archivedAt) },
      update: { closedAt: new Date(value.closedAt), status: value.status, paymentMethod: value.paymentMethod, subtotalCents: value.subtotalCents, discountCents: value.discountCents, serviceChargeCents: value.serviceChargeCents, totalCents: value.totalCents, itemCount: value.itemCount, archivedAt: new Date(value.archivedAt) },
    })
  } else if (change.entityType === 'Review') {
    const value = reviewSchema.parse(payload)
    await tx.review.upsert({ where: { id: value.id }, create: { ...value, establishmentId: 'establishment', createdAt: new Date(value.createdAt) }, update: { orderId: value.orderId, attendantName: value.attendantName, rating: value.rating, comment: value.comment, createdAt: new Date(value.createdAt) } })
  }
}

async function purgeTenantHistory(client: TenantClient, now = new Date()) {
  const policy = await client.retentionPolicy.findUnique({ where: { establishmentId: 'establishment' } })
  const operationalDays = normalizeRetentionPolicy({ operationalDays: policy?.operationalDays, archiveDays: policy?.archiveDays, financialDays: policy?.financialDays }).operationalDays
  const cutoff = new Date(now.getTime() - operationalDays * 24 * 60 * 60 * 1000)
  const expiredOrders = await client.order.findMany({
    where: {
      AND: [
        { OR: [{ status: { in: ['PAID', 'CANCELED'] } }, { productionStatus: { in: ['COMPLETED', 'CANCELED'] } }] },
        { OR: [{ closedAt: { lt: cutoff } }, { closedAt: null, openedAt: { lt: cutoff } }] },
      ],
    },
    include: { establishment: { select: { id: true } } },
  })

  await client.$transaction(async (tx) => {
    for (const order of expiredOrders) {
      const payments = await tx.payment.findMany({ where: { orderId: order.id }, orderBy: { createdAt: 'desc' }, take: 1 })
      const payment = payments[0]
      const items = Array.isArray(order.items) ? order.items as Array<{ quantity?: number; priceCents?: number }> : []
      const itemCount = items.reduce((sum, item) => sum + (Number(item.quantity) || 0), 0)
      const subtotalCents = items.reduce((sum, item) => sum + (Number(item.quantity) || 0) * (Number(item.priceCents) || 0), 0)
      const totalCents = order.totalCents ?? subtotalCents
      const ledgerId = `ledger:${order.id}`
      await tx.financialLedger.upsert({
        where: { establishmentId_orderId: { establishmentId: 'establishment', orderId: order.id } },
        create: { id: ledgerId, establishmentId: 'establishment', orderId: order.id, closedAt: order.closedAt ?? order.openedAt, status: order.status, paymentMethod: order.paymentMethod ?? payment?.method ?? null, subtotalCents, discountCents: order.discountCents, serviceChargeCents: Math.max(0, totalCents - subtotalCents + order.discountCents), totalCents, itemCount, archivedAt: now },
        update: {},
      })
      await tx.order.update({
        where: { id: order.id },
        data: { attendantName: 'Cliente anonimizado', kanbanHiddenAt: order.kanbanHiddenAt ?? now },
      })
      await tx.review.updateMany({
        where: { orderId: order.id },
        data: { attendantName: 'Atendente anonimizado', comment: null },
      })
    }
  })
  return expiredOrders.length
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
        await ensureTenantDatabaseMigrated(tenant.id, tenant.encryptedDatabaseUrl)
        const entry = tenantDatabaseUrl(tenant.id, tenant.encryptedDatabaseUrl)
        try {
          const removed = await purgeTenantHistory(entry.client)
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
  credentials: true,
})
app.addHook('onSend', async (_request, reply, payload) => {
  reply.header('x-content-type-options', 'nosniff')
  reply.header('x-frame-options', 'DENY')
  reply.header('referrer-policy', 'strict-origin-when-cross-origin')
  reply.header('permissions-policy', 'camera=(), microphone=(), geolocation=(), payment=()')
  reply.header('content-security-policy', "default-src 'self'; base-uri 'self'; frame-ancestors 'none'; object-src 'none'; img-src 'self' data:; connect-src 'self' http://127.0.0.1:* http://localhost:* https://*; font-src 'self' data: https://fonts.gstatic.com; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; script-src 'self'")
  if (process.env.NODE_ENV === 'production') reply.header('strict-transport-security', 'max-age=31536000; includeSubDomains')
  return payload
})
app.addHook('preHandler', async (request, reply) => {
  if (!['POST', 'PUT', 'PATCH', 'DELETE'].includes(request.method)) return
  const cookieNames = request.url.startsWith('/api/crm')
    ? [CRM_COOKIE, TENANT_COOKIE]
    : [TENANT_COOKIE, CRM_COOKIE]
  const cookieToken = cookieNames
    .map((name) => readCookie(request.headers.cookie, name))
    .find(Boolean)
  if (!cookieToken) return
  const exempt = [
    // /api/equipe valida CSRF na própria rota para os dois cookies
    // (funcionário e bootstrap do dono); o hook global exigiria o CSRF
    // da loja e quebraria login/aceite/mutação do funcionário no mesmo
    // navegador em que o dono já entrou.
    '/api/equipe/',
    '/api/crm/login',
    // MFA challenge endpoints authenticate with the mfaToken in the body,
    // before any CRM cookie exists; a shop cookie in the same browser must
    // not make them demand a CSRF token they cannot have yet.
    '/api/crm/mfa/verify',
    '/api/crm/mfa/setup-confirm',
    '/api/crm/profiles/setup-password',
    '/api/auth/login',
    '/api/auth/setup-password',
    '/api/auth/password-reset-request',
    '/api/auth/change-temporary-password',
  ].some((path) => request.url.startsWith(path))
  if (exempt) return
  const claims = verifyToken(cookieToken)
  if (!claims || !isValidCookieCsrf(request as unknown as { headers: { cookie?: string; [key: string]: unknown } }, claims)) {
    reply.code(403).send({ error: 'CSRF validation failed.' })
  }
})
const authLimiter = new InMemoryRateLimiter()

async function persistentRateLimit(
  request: { ip: string },
  reply: { header: (name: string, value: string) => void; code: (statusCode: number) => { send: (payload: unknown) => unknown } },
  key: string,
  limit: number,
  windowMs: number,
) {
  const now = new Date()
  let row
  try {
    row = await prisma.securityRateLimit.findUnique({ where: { key } })
  } catch {
    return rateLimit(request, reply, key, limit, windowMs)
  }
  if (!row || row.resetAt <= now) {
    await prisma.securityRateLimit.upsert({
      where: { key },
      create: { key, count: 1, resetAt: new Date(now.getTime() + windowMs) },
      update: { count: 1, resetAt: new Date(now.getTime() + windowMs) },
    })
    return rateLimit(request, reply, key, limit, windowMs)
  }
  if (row.count >= limit) {
    const retryAfterSeconds = Math.max(1, Math.ceil((row.resetAt.getTime() - now.getTime()) / 1000))
    reply.header('retry-after', String(retryAfterSeconds))
    reply.header('ratelimit-limit', String(limit))
    reply.header('ratelimit-remaining', '0')
    reply.code(429).send({ error: 'Muitas tentativas. Aguarde alguns minutos e tente novamente.' })
    return false
  }
  await prisma.securityRateLimit.update({ where: { key }, data: { count: { increment: 1 } } })
  return rateLimit(request, reply, key, limit, windowMs)
}

function rateLimit(
  _request: { ip: string },
  reply: { header: (name: string, value: string) => void; code: (statusCode: number) => { send: (payload: unknown) => unknown } },
  key: string,
  limit: number,
  windowMs: number,
) {
  const result = authLimiter.check(key, limit, windowMs)
  reply.header('ratelimit-limit', String(limit))
  reply.header('ratelimit-remaining', String(result.remaining))
  if (!result.allowed) {
    reply.header('retry-after', String(result.retryAfterSeconds))
    reply.code(429).send({ error: 'Muitas tentativas. Aguarde alguns minutos e tente novamente.' })
  }
  return result.allowed
}
const tenantClientReaper = setInterval(evictTenantClients, 60_000)
tenantClientReaper.unref()
requireSecretConfiguration()
if (!maintenance) {
  if (isNeon(centralUrl)) await verifyNeonRuntime(prisma, 'master')
  else await bindDatabase(prisma, 'master')
}

app.get('/live', async (_request, reply) => {
  reply.header('cache-control', 'no-store')
  return { ok: true, maintenance, revision: releaseRevision(process.env) }
})

app.get('/health', async (_request, reply) => {
  reply.header('cache-control', 'no-store')
  try {
    await prisma.$queryRaw`SELECT 1`
    return { ok: true, service: 'brubar-api', database: 'connected', revision: releaseRevision(process.env) }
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

// Fotos dos produtos ficam em arquivo local no servidor, fora do banco de
// dados: uploads/product-images/<tenantId>/<productId>.jpg (raiz configurável
// por PRODUCT_IMAGES_ROOT, para apontar para um disco persistente em produção).
const productImagesRoot = path.resolve(process.env.PRODUCT_IMAGES_ROOT ?? 'uploads/product-images')
const safeImageSegment = /^[A-Za-z0-9_-]{1,120}$/
function productImagePath(tenantId: string, productId: string) {
  if (!safeImageSegment.test(tenantId) || !safeImageSegment.test(productId)) return undefined
  return path.join(productImagesRoot, tenantId, `${productId}.jpg`)
}
// Foto de perfil do estabelecimento: arquivo local no servidor, fora do
// banco de dados: uploads/establishment-images/<tenantId>.jpg
const establishmentImagesRoot = path.resolve(process.env.ESTABLISHMENT_IMAGES_ROOT ?? 'uploads/establishment-images')
function establishmentImagePath(tenantId: string) {
  if (!safeImageSegment.test(tenantId)) return undefined
  return path.join(establishmentImagesRoot, `${tenantId}.jpg`)
}
async function establishmentImageVersion(tenantId: string) {
  const filePath = establishmentImagePath(tenantId)
  if (!filePath) return undefined
  try {
    const info = await stat(filePath)
    return info.isFile() ? Math.floor(info.mtimeMs) : undefined
  } catch {
    return undefined
  }
}
async function productImageVersion(tenantId: string, productId: string) {
  const filePath = productImagePath(tenantId, productId)
  if (!filePath) return undefined
  try {
    const info = await stat(filePath)
    return info.isFile() ? Math.floor(info.mtimeMs) : undefined
  } catch {
    return undefined
  }
}

app.get('/api/public/:slug/menu', async (request, reply) => {
  const params = z.object({ slug: z.string().min(3).max(80) }).parse(request.params)
  const query = z.object({ mesa: z.string().trim().min(1).max(120).optional() }).parse(request.query)
  reply.header('cache-control', 'no-store')
  const tenant = await findPublicTenant(params.slug)
  if (!tenant) return reply.code(404).send({ error: 'Cardápio não disponível.' })
  const entitlements = await resolveTenantEntitlements(tenant)
  if (entitlements.features.qr_menu !== 'AVAILABLE') return entitlementDenied(reply, 'qr_menu')
  const entry = tenantDatabaseUrl(tenant.id, tenant.encryptedDatabaseUrl!)
  try {
    const [establishment, products, table] = await Promise.all([
      entry.client.establishment.findUnique({ where: { id: 'establishment' } }),
      entry.client.product.findMany({ where: { establishmentId: 'establishment', active: true }, orderBy: [{ category: 'asc' }, { name: 'asc' }] }),
      query.mesa ? entry.client.venueTable.findUnique({ where: { id: query.mesa } }) : Promise.resolve(null),
    ])
    if (!establishment) return reply.code(404).send({ error: 'Cardápio não disponível.' })
    if (query.mesa && (!table || table.establishmentId !== 'establishment')) return reply.code(400).send({ error: 'QR de mesa inválido. Peça ajuda ao atendimento.' })
    return {
      establishment: { name: establishment.name, phone: establishment.phone, address: establishment.address, serviceChargeRate: establishment.serviceChargeRate, imageUrl: await establishmentImageVersion(tenant.id).then((version) => version ? `/api/public/${params.slug}/image?v=${version}` : null) },
      categories: ((establishment.appearance as { menuCategories?: unknown } | null)?.menuCategories as string[] | undefined) ?? [],
      table: table ? { id: table.id, name: table.name, sector: table.sector, status: table.status, openedAt: table.openedAt?.toISOString() ?? null } : null,
      products: await Promise.all(products.map(async ({ id, section, category, name, description, priceCents }) => {
        const version = await productImageVersion(tenant.id, id)
        return { id, section, category, name, description, priceCents, imageUrl: version ? `/api/public/${params.slug}/products/${id}/image?v=${version}` : null }
      })),
    }
  } finally {
    releaseTenantClient(tenant.id)
  }
})

app.get('/api/public/:slug/products/:productId/image', async (request, reply) => {
  const params = z.object({ slug: z.string().min(3).max(80), productId: z.string().min(1).max(120) }).parse(request.params)
  const tenant = await findPublicTenant(params.slug)
  if (!tenant) return reply.code(404).send({ error: 'Foto não encontrada.' })
  const filePath = productImagePath(tenant.id, params.productId)
  if (!filePath) return reply.code(404).send({ error: 'Foto não encontrada.' })
  const entry = tenantDatabaseUrl(tenant.id, tenant.encryptedDatabaseUrl!)
  try {
    const product = await entry.client.product.findUnique({ where: { id: params.productId } })
    if (!product || !product.active || product.establishmentId !== 'establishment') return reply.code(404).send({ error: 'Foto não encontrada.' })
    const image = await readFile(filePath).catch(() => undefined)
    if (!image) return reply.code(404).send({ error: 'Foto não encontrada.' })
    return reply.header('content-type', 'image/jpeg').header('cache-control', 'public, max-age=86400, immutable').send(image)
  } finally {
    releaseTenantClient(tenant.id)
  }
})

app.put('/api/products/:productId/image', async (request, reply) => {
  const params = z.object({ productId: z.string().min(1).max(120) }).parse(request.params)
  const input = z.object({ imageBase64: z.string().min(100).max(900_000) }).parse(request.body)
  if (!await persistentRateLimit(request, reply, `product-image:${request.ip}`, 60, 10 * 60 * 1000)) return
  const authenticated = await authenticatedTenant(request, reply)
  if (!authenticated) return
  if (authenticated.support) return reply.code(403).send({ error: 'Sessão de suporte não altera fotos do cardápio.' })
  const filePath = productImagePath(authenticated.tenant.id, params.productId)
  if (!filePath) return reply.code(400).send({ error: 'Produto inválido.' })
  const image = Buffer.from(input.imageBase64, 'base64')
  // O painel sempre envia JPEG já reduzido; qualquer outra coisa é recusada.
  if (image.length < 100 || image.length > 600_000 || image[0] !== 0xff || image[1] !== 0xd8 || image[2] !== 0xff) {
    return reply.code(400).send({ error: 'Envie uma foto válida (JPEG de até 600 KB).' })
  }
  await mkdir(path.dirname(filePath), { recursive: true })
  await writeFile(filePath, image)
  const version = await productImageVersion(authenticated.tenant.id, params.productId)
  return { imageUrl: version ? `/api/public/${authenticated.tenant.publicSlug}/products/${params.productId}/image?v=${version}` : null }
})

app.delete('/api/products/:productId/image', async (request, reply) => {
  const params = z.object({ productId: z.string().min(1).max(120) }).parse(request.params)
  const authenticated = await authenticatedTenant(request, reply)
  if (!authenticated) return
  if (authenticated.support) return reply.code(403).send({ error: 'Sessão de suporte não altera fotos do cardápio.' })
  const filePath = productImagePath(authenticated.tenant.id, params.productId)
  if (!filePath) return reply.code(400).send({ error: 'Produto inválido.' })
  await unlink(filePath).catch(() => undefined)
  return { imageUrl: null }
})

app.get('/api/public/:slug/image', async (request, reply) => {
  const params = z.object({ slug: z.string().min(3).max(80) }).parse(request.params)
  const tenant = await findPublicTenant(params.slug)
  if (!tenant) return reply.code(404).send({ error: 'Foto não encontrada.' })
  const filePath = establishmentImagePath(tenant.id)
  if (!filePath) return reply.code(404).send({ error: 'Foto não encontrada.' })
  const image = await readFile(filePath).catch(() => undefined)
  if (!image) return reply.code(404).send({ error: 'Foto não encontrada.' })
  return reply.header('content-type', 'image/jpeg').header('cache-control', 'public, max-age=86400, immutable').send(image)
})

app.put('/api/establishment/image', async (request, reply) => {
  const input = z.object({ imageBase64: z.string().min(100).max(900_000) }).parse(request.body)
  if (!await persistentRateLimit(request, reply, `establishment-image:${request.ip}`, 60, 10 * 60 * 1000)) return
  const authenticated = await authenticatedTenant(request, reply)
  if (!authenticated) return
  if (authenticated.support) return reply.code(403).send({ error: 'Sessão de suporte não altera a foto de perfil.' })
  const filePath = establishmentImagePath(authenticated.tenant.id)
  if (!filePath) return reply.code(400).send({ error: 'Estabelecimento inválido.' })
  const image = Buffer.from(input.imageBase64, 'base64')
  if (image.length < 100 || image.length > 600_000 || image[0] !== 0xff || image[1] !== 0xd8 || image[2] !== 0xff) {
    return reply.code(400).send({ error: 'Envie uma foto válida (JPEG de até 600 KB).' })
  }
  await mkdir(path.dirname(filePath), { recursive: true })
  await writeFile(filePath, image)
  const version = await establishmentImageVersion(authenticated.tenant.id)
  return { version, imageUrl: version ? `/api/public/${authenticated.tenant.publicSlug}/image?v=${version}` : null }
})

app.delete('/api/establishment/image', async (request, reply) => {
  const authenticated = await authenticatedTenant(request, reply)
  if (!authenticated) return
  if (authenticated.support) return reply.code(403).send({ error: 'Sessão de suporte não altera a foto de perfil.' })
  const filePath = establishmentImagePath(authenticated.tenant.id)
  if (!filePath) return reply.code(400).send({ error: 'Estabelecimento inválido.' })
  await unlink(filePath).catch(() => undefined)
  return { imageUrl: null }
})

app.post('/api/public/:slug/orders', async (request, reply) => {
  const params = z.object({ slug: z.string().min(3).max(80) }).parse(request.params)
  if (!await persistentRateLimit(request, reply, `public-order:${request.ip}:${params.slug}`, 30, 10 * 60 * 1000)) return
  const tenant = await findPublicTenant(params.slug)
  if (!tenant) return reply.code(404).send({ error: 'Este estabelecimento não está recebendo pedidos.' })
  const entitlements = await resolveTenantEntitlements(tenant)
  if (entitlements.features.digital_orders !== 'AVAILABLE') return entitlementDenied(reply, 'digital_orders')
  const input = z.object({
    requestId: z.uuid(),
    customerName: z.string().trim().min(1).max(120),
    tableId: z.string().trim().min(1).max(120),
    items: z.array(z.object({ productId: z.string().min(1).max(120), quantity: z.number().int().min(1).max(30) })).min(1).max(40),
  }).parse(request.body)
  const entry = tenantDatabaseUrl(tenant.id, tenant.encryptedDatabaseUrl!)
  try {
    const existing = await entry.client.order.findUnique({ where: { publicRequestId: input.requestId } })
    if (existing) {
      return reply.code(200).send({
        orderId: existing.id,
        totalCents: existing.totalCents ?? 0,
        status: existing.productionStatus,
        duplicated: true,
      })
    }
    const [products, table, establishment] = await Promise.all([
      entry.client.product.findMany({
        where: { id: { in: input.items.map((item) => item.productId) }, establishmentId: 'establishment', active: true },
      }),
      entry.client.venueTable.findUnique({ where: { id: input.tableId } }),
      entry.client.establishment.findUnique({ where: { id: 'establishment' } }),
    ])
    const productById = new Map(products.map((product) => [product.id, product]))
    if (input.items.some((item) => !productById.has(item.productId))) return reply.code(400).send({ error: 'Um ou mais produtos não estão disponíveis. Atualize o cardápio.' })
    if (!table || table.establishmentId !== 'establishment') return reply.code(400).send({ error: 'QR de mesa inválido. Peça ajuda ao atendimento.' })
    if (!establishment) return reply.code(404).send({ error: 'Cardápio não disponível.' })

    const now = new Date()
    // Sessão de atendimento da mesa: começa na abertura ou no primeiro pedido pelo QR
    // e só termina quando a última comanda da mesa é paga no painel.
    const sessionInProgress = (table.status === 'OCCUPIED' || table.status === 'WAITING_PAYMENT') && table.openedAt
    const sessionOpenedAt: Date = sessionInProgress && table.openedAt ? table.openedAt : now
    const legacyTableId = `qr:${tenant.publicSlug}:${table.id}`

    // Comanda separada por cliente dentro da mesma sessão da mesa.
    const openComanda = sessionInProgress ? await entry.client.order.findFirst({
      where: {
        establishmentId: 'establishment',
        status: 'OPEN',
        publicRequestId: { not: null },
        tableId: { in: [table.id, legacyTableId] },
        attendantName: { equals: input.customerName, mode: 'insensitive' },
        openedAt: { gte: sessionOpenedAt },
      },
      orderBy: { openedAt: 'asc' },
    }) : null

    const incoming = input.items.map(({ productId, quantity }) => {
      const product = productById.get(productId)!
      return { id: product.id, section: product.section, category: product.category, name: product.name, description: product.description, priceCents: product.priceCents, favorite: product.favorite, active: product.active, createdAt: product.createdAt.toISOString(), updatedAt: product.updatedAt.toISOString(), quantity }
    })
    const previousItems = openComanda && Array.isArray(openComanda.items) ? openComanda.items as Array<Record<string, unknown> & { id: string; quantity: number; priceCents: number }> : []
    const items = [...previousItems]
    for (const item of incoming) {
      const found = items.find((current) => current.id === item.id)
      if (found) found.quantity += item.quantity
      else items.push(item)
    }
    // Total da comanda sem taxa: a taxa de serviço é opcional e decidida no pagamento.
    const totalCents = calculateCheckout({
      lines: items.map((item) => ({ quantity: item.quantity, unitPriceCents: item.priceCents })),
      discountCents: openComanda?.discountCents ?? 0,
      serviceChargeRate: 0,
    }).totalCents
    const registeredEmployees = (establishment.appearance as { employees?: Array<{ name?: unknown; active?: unknown }> } | null)?.employees ?? []
    const tableServerName = table.attendantName && registeredEmployees.some((employee) => employee.active !== false && employee.name === table.attendantName) ? table.attendantName : undefined
    const order = {
      id: openComanda?.id ?? randomUUID(),
      publicRequestId: input.requestId,
      tableId: table.id,
      attendantName: openComanda?.attendantName ?? input.customerName,
      serverName: tableServerName,
      items,
      openedAt: (openComanda?.openedAt ?? now).toISOString(),
      updatedAt: now.toISOString(),
      discountCents: openComanda?.discountCents ?? 0,
      serviceChargeRate: establishment.serviceChargeRate,
      status: 'OPEN' as const,
      productionStatus: 'RECEIVED' as const,
      totalCents,
    }
    const tablePayload = {
      id: table.id,
      name: table.name,
      sector: table.sector,
      status: 'OCCUPIED' as const,
      attendantName: table.attendantName ?? input.customerName,
      openedAt: sessionOpenedAt.toISOString(),
      totalCents: 0,
    }
    await entry.client.$transaction(async (tx) => {
      await tx.order.upsert({
        where: { id: order.id },
        create: { id: order.id, publicRequestId: order.publicRequestId, tableId: order.tableId, attendantName: order.attendantName, discountCents: order.discountCents, serviceChargeRate: order.serviceChargeRate, status: order.status, productionStatus: order.productionStatus, totalCents: order.totalCents, establishmentId: 'establishment', items: toPrismaJsonValue(items), openedAt: new Date(order.openedAt) },
        update: { publicRequestId: order.publicRequestId, tableId: order.tableId, attendantName: order.attendantName, items: toPrismaJsonValue(items), discountCents: order.discountCents, serviceChargeRate: order.serviceChargeRate, status: order.status, productionStatus: order.productionStatus, totalCents: order.totalCents, closedAt: null },
      })
      const openOrders = await tx.order.findMany({ where: { establishmentId: 'establishment', status: 'OPEN', tableId: { in: [table.id, legacyTableId] } } })
      tablePayload.totalCents = openOrders.reduce((sum, current) => {
        const lines = Array.isArray(current.items) ? current.items as Array<{ quantity?: number; priceCents?: number }> : []
        return sum + Math.max(0, lines.reduce((lineSum, line) => lineSum + (line.quantity ?? 0) * (line.priceCents ?? 0), 0) - current.discountCents)
      }, 0)
      await tx.venueTable.update({
        where: { id: table.id },
        data: { status: tablePayload.status, attendantName: tablePayload.attendantName, openedAt: sessionOpenedAt, totalCents: tablePayload.totalCents },
      })
      await tx.syncChange.upsert({
        where: { eventId: input.requestId },
        create: { establishmentId: tenant.id, eventId: input.requestId, entityType: 'Order', entityId: order.id, operation: openComanda ? 'UPDATE' : 'CREATE', payload: toPrismaJsonValue(order) },
        update: {},
      })
      await tx.syncChange.upsert({
        where: { eventId: `${input.requestId}:table` },
        create: { establishmentId: tenant.id, eventId: `${input.requestId}:table`, entityType: 'VenueTable', entityId: table.id, operation: 'UPDATE', payload: toPrismaJsonValue(tablePayload) },
        update: {},
      })
    })
    return reply.code(openComanda ? 200 : 201).send({
      orderId: order.id,
      totalCents,
      status: order.productionStatus,
      customerName: order.attendantName,
      table: { id: table.id, name: table.name, sector: table.sector, openedAt: sessionOpenedAt.toISOString() },
    })
  } finally {
    releaseTenantClient(tenant.id)
  }
})

async function findPublicOrder(client: PrismaClient, slug: string, orderId: string) {
  return client.order.findFirst({
    where: {
      id: orderId,
      establishmentId: 'establishment',
      OR: [{ publicRequestId: { not: null } }, { tableId: { startsWith: `qr:${slug}` } }],
    },
  })
}

app.get('/api/public/:slug/orders/:orderId', async (request, reply) => {
  const params = z.object({ slug: z.string().min(3).max(80), orderId: z.uuid() }).parse(request.params)
  reply.header('cache-control', 'no-store')
  const tenant = await findPublicTenant(params.slug)
  if (!tenant) return reply.code(404).send({ error: 'Pedido não encontrado.' })
  const entitlements = await resolveTenantEntitlements(tenant)
  if (entitlements.features.digital_orders !== 'AVAILABLE') return entitlementDenied(reply, 'digital_orders')
  const entry = tenantDatabaseUrl(tenant.id, tenant.encryptedDatabaseUrl!)
  try {
    const order = await findPublicOrder(entry.client, tenant.publicSlug, params.orderId)
    if (!order) return reply.code(404).send({ error: 'Pedido não encontrado.' })
    const tableId = order.tableId.startsWith('qr:') ? order.tableId.split(':').slice(2).join(':') : order.tableId
    const [table, review] = await Promise.all([
      entry.client.venueTable.findUnique({ where: { id: tableId } }),
      entry.client.review.findFirst({ where: { establishmentId: 'establishment', orderId: order.id }, orderBy: { createdAt: 'desc' } }),
    ])
    return {
      orderId: order.id,
      customerName: order.attendantName,
      status: order.productionStatus,
      paymentStatus: order.status,
      totalCents: order.totalCents,
      serviceChargeRate: order.serviceChargeRate,
      openedAt: order.openedAt,
      closedAt: order.closedAt,
      items: order.items,
      table: table ? { id: table.id, name: table.name, sector: table.sector, openedAt: table.openedAt?.toISOString() ?? null } : null,
      review: review ? { rating: review.rating, comment: review.comment, createdAt: review.createdAt.toISOString() } : null,
    }
  } finally {
    releaseTenantClient(tenant.id)
  }
})

app.post('/api/public/:slug/orders/:orderId/complete', async (request, reply) => {
  const params = z.object({ slug: z.string().min(3).max(80), orderId: z.uuid() }).parse(request.params)
  if (!await persistentRateLimit(request, reply, `public-complete:${request.ip}:${params.orderId}`, 20, 10 * 60 * 1000)) return
  const tenant = await findPublicTenant(params.slug)
  if (!tenant) return reply.code(404).send({ error: 'Pedido não encontrado.' })
  const entry = tenantDatabaseUrl(tenant.id, tenant.encryptedDatabaseUrl!)
  try {
    const order = await findPublicOrder(entry.client, tenant.publicSlug, params.orderId)
    if (!order) return reply.code(404).send({ error: 'Pedido não encontrado.' })
    if (order.status === 'PAID' || order.productionStatus === 'COMPLETED') return { orderId: order.id, status: order.productionStatus, paymentStatus: order.status }
    if (order.productionStatus !== 'READY') return reply.code(409).send({ error: 'O pedido ainda não está pronto para confirmação de recebimento.' })
    const now = new Date()
    const completed = await entry.client.order.update({ where: { id: order.id }, data: { productionStatus: 'COMPLETED' } })
    const payload = {
      id: completed.id,
      publicRequestId: completed.publicRequestId ?? undefined,
      tableId: completed.tableId.startsWith('qr:') ? completed.tableId.split(':').slice(2).join(':') : completed.tableId,
      attendantName: completed.attendantName,
      items: completed.items,
      openedAt: completed.openedAt.toISOString(),
      updatedAt: now.toISOString(),
      discountCents: completed.discountCents,
      serviceChargeRate: completed.serviceChargeRate,
      status: completed.status,
      productionStatus: completed.productionStatus,
      totalCents: completed.totalCents ?? undefined,
    }
    await entry.client.syncChange.upsert({
      where: { eventId: `${completed.id}:completed:${now.getTime()}` },
      create: { establishmentId: tenant.id, eventId: `${completed.id}:completed:${now.getTime()}`, entityType: 'Order', entityId: completed.id, operation: 'UPDATE', payload: toPrismaJsonValue(payload) },
      update: {},
    })
    return { orderId: completed.id, status: 'COMPLETED', paymentStatus: completed.status }
  } finally {
    releaseTenantClient(tenant.id)
  }
})

app.post('/api/public/:slug/orders/:orderId/review', async (request, reply) => {
  const params = z.object({ slug: z.string().min(3).max(80), orderId: z.uuid() }).parse(request.params)
  if (!await persistentRateLimit(request, reply, `public-review:${request.ip}:${params.orderId}`, 10, 60 * 60 * 1000)) return
  const input = z.object({
    rating: z.number().int().min(1).max(5),
    comment: z.string().trim().max(1000).optional(),
  }).parse(request.body)
  const tenant = await findPublicTenant(params.slug)
  if (!tenant) return reply.code(404).send({ error: 'Pedido não encontrado.' })
  const entry = tenantDatabaseUrl(tenant.id, tenant.encryptedDatabaseUrl!)
  try {
    const order = await findPublicOrder(entry.client, tenant.publicSlug, params.orderId)
    if (!order) return reply.code(404).send({ error: 'Pedido não encontrado.' })
    if (order.status !== 'PAID') return reply.code(409).send({ error: 'A avaliação abre depois do pagamento da comanda.' })
    const existing = await entry.client.review.findFirst({ where: { establishmentId: 'establishment', orderId: order.id }, orderBy: { createdAt: 'desc' } })
    if (existing) return { review: { rating: existing.rating, comment: existing.comment, createdAt: existing.createdAt.toISOString() }, duplicated: true }
    const review = {
      id: randomUUID(),
      orderId: order.id,
      attendantName: order.attendantName,
      rating: input.rating,
      comment: input.comment?.trim() || undefined,
      createdAt: new Date().toISOString(),
    }
    await entry.client.$transaction(async (tx) => {
      await tx.review.create({ data: { ...review, establishmentId: 'establishment', createdAt: new Date(review.createdAt) } })
      await tx.syncChange.upsert({
        where: { eventId: `${review.id}:review` },
        create: { establishmentId: tenant.id, eventId: `${review.id}:review`, entityType: 'Review', entityId: review.id, operation: 'CREATE', payload: toPrismaJsonValue(review) },
        update: {},
      })
    })
    return reply.code(201).send({ review: { rating: review.rating, comment: review.comment ?? null, createdAt: review.createdAt } })
  } finally {
    releaseTenantClient(tenant.id)
  }
})

app.get('/api/crm/backups', async (request, reply) => {
  const claims = bearerClaims(request)
  if (claims?.kind !== CRM_TOKEN_KIND || claims.crmRole !== 'MASTER' || await isSessionRevoked(claims)) return reply.code(403).send({ error: 'Backup audit requires master access.' })
  const runs = await prisma.backupRun.findMany({ orderBy: { startedAt: 'desc' }, take: 100 })
  return { runs, retentionDays: backupRetentionDays, backupRoot: process.env.BACKUP_OBJECT_LABEL ?? 'separate-storage-required' }
})

app.post('/api/crm/backups/run', async (request, reply) => {
  const claims = bearerClaims(request)
  if (claims?.kind !== CRM_TOKEN_KIND || claims.crmRole !== 'MASTER' || await isSessionRevoked(claims)) return reply.code(403).send({ error: 'Manual backup requires master access.' })
  const result = await runAllBackups()
  return reply.send(result)
})

app.post('/api/crm/login', async (request, reply) => {
  const input = z.object({ email: z.email(), password: z.string().min(1) }).parse(request.body)
  if (!await persistentRateLimit(request, reply, `crm-login:${request.ip}:${input.email.toLowerCase()}`, 5, 15 * 60 * 1000)) return
  const email = input.email.trim().toLowerCase()
  if (email === crmMasterEmail) {
    const expectedPassword = process.env.CRM_ADMIN_PASSWORD
    if (!expectedPassword) return reply.code(503).send({ error: 'CRM master password is not configured.' })
    const supplied = Buffer.from(`${email}\0${input.password}`)
    const expected = Buffer.from(`${crmMasterEmail}\0${expectedPassword}`)
    const emailDigest = createHmac('sha256', tokenSecret).update(supplied).digest()
    const expectedDigest = createHmac('sha256', tokenSecret).update(expected).digest()
    if (!timingSafeEqual(emailDigest, expectedDigest)) return reply.code(401).send({ error: 'E-mail ou senha inválidos.' })
    const enrollment = await prisma.masterMfaEnrollment.findUnique({ where: { id: 'master' } })
    if (!enrollment?.enabled) {
      const secret = base32Encode(randomBytes(20))
      // O segredo gerado pelo servidor viaja criptografado dentro do token de setup;
      // o setup-confirm nunca aceita um segredo arbitrário vindo do cliente.
      const mfaSetupToken = createToken(MFA_SETUP_TOKEN_KIND, undefined, undefined, { crmEmail: crmMasterEmail, crmRole: 'MASTER' }, undefined, { mfaSecretEncrypted: encryptDatabaseUrl(secret) })
      return { mfaSetupRequired: true, mfaSetupToken, mfaSecret: secret }
    }
    return { mfaRequired: true, mfaToken: createToken(MFA_VERIFY_TOKEN_KIND, undefined, undefined, { crmEmail: crmMasterEmail, crmRole: 'MASTER' }) }
  }
  const profile = await prisma.crmProfile.findUnique({ where: { email } })
  if (!profile || !profile.active || (profile.role !== 'OPERATIONS' && profile.role !== 'SUPPORT' && profile.role !== 'SALES') || !await verifyPassword(input.password, profile.passwordHash)) {
    return reply.code(401).send({ error: 'E-mail ou senha inválidos.' })
  }
  // Funcionário entra só com e-mail e senha. Autenticador (MFA) é exclusivo do perfil mestre.
  const token = createToken(CRM_TOKEN_KIND, undefined, profile.authVersion, { crmEmail: profile.email, crmRole: profile.role, crmProfileId: profile.id })
  const sessionClaims = verifyToken(token)!
  reply.header('set-cookie', sessionCookie(CRM_COOKIE, token, CRM_SESSION_MS / 1000))
  return { token, csrfToken: csrfForClaims(sessionClaims) }
})

app.post('/api/crm/mfa/setup-confirm', async (request, reply) => {
  const input = z.object({
    mfaSetupToken: z.string().min(20),
    // Aceito só por compatibilidade com o frontend atual e ignorado: o segredo
    // válido é o que o servidor gerou e embutiu (criptografado) no token de setup.
    mfaSecret: z.string().regex(/^[A-Z2-7]+$/).min(16).max(80).optional(),
    code: z.string().regex(/^\d{6}$/),
  }).parse(request.body)
  const claims = verifyToken(input.mfaSetupToken)
  // Token de verificação (conta que já tem MFA) não serve para setup, e vice-versa.
  if (!claims || claims.kind !== MFA_SETUP_TOKEN_KIND || !claims.mfaSecretEncrypted) {
    return reply.code(401).send({ error: 'O desafio MFA expirou ou é inválido.' })
  }
  if (claims.crmRole === 'MASTER' && claims.crmEmail !== crmMasterEmail) {
    return reply.code(401).send({ error: 'O desafio MFA é inválido para esta conta.' })
  }
  if (claims.crmRole !== 'MASTER' && (!claims.crmProfileId || claims.crmRole !== 'OPERATIONS' && claims.crmRole !== 'SUPPORT' && claims.crmRole !== 'SALES')) {
    return reply.code(401).send({ error: 'O desafio MFA é inválido para esta conta.' })
  }
  let mfaSecret: string
  try {
    mfaSecret = decryptDatabaseUrl(claims.mfaSecretEncrypted)
  } catch {
    return reply.code(401).send({ error: 'O desafio MFA expirou ou é inválido.' })
  }
  if (!verifyTotp(mfaSecret, input.code)) {
    return reply.code(401).send({ error: 'Código MFA inválido.' })
  }
  // Setup só com MFA ainda inativo, com escrita condicional para não perder corrida.
  // Trocar um MFA ativo não é possível por este fluxo.
  if (claims.crmRole === 'MASTER') {
    const enrollment = await prisma.masterMfaEnrollment.findUnique({ where: { id: 'master' } })
    if (enrollment?.enabled) return reply.code(409).send({ error: 'O MFA já está ativo nesta conta.' })
    if (enrollment) {
      const enrolled = await prisma.masterMfaEnrollment.updateMany({
        where: { id: 'master', enabled: false },
        data: { secretEncrypted: claims.mfaSecretEncrypted, enabled: true },
      })
      if (enrolled.count !== 1) return reply.code(409).send({ error: 'O MFA já está ativo nesta conta.' })
    } else {
      try {
        await prisma.masterMfaEnrollment.create({ data: { id: 'master', secretEncrypted: claims.mfaSecretEncrypted, enabled: true } })
      } catch (error) {
        if ((error as { code?: string }).code === 'P2002') return reply.code(409).send({ error: 'O MFA já está ativo nesta conta.' })
        throw error
      }
    }
  } else if (claims.crmProfileId) {
    const profile = await prisma.crmProfile.findUnique({ where: { id: claims.crmProfileId } })
    if (!profile || !profile.active || profile.authVersion !== claims.authVersion) return reply.code(401).send({ error: 'Conta inválida.' })
    if (!isMfaEnrollmentOpen(profile.mfaEnabled, profile.mfaSecretEncrypted)) return reply.code(409).send({ error: 'O MFA já está ativo nesta conta.' })
    const enrolled = await prisma.crmProfile.updateMany({
      where: { id: claims.crmProfileId, OR: [{ mfaEnabled: false }, { mfaSecretEncrypted: null }] },
      data: { mfaSecretEncrypted: claims.mfaSecretEncrypted, mfaEnabled: true },
    })
    if (enrolled.count !== 1) return reply.code(409).send({ error: 'O MFA já está ativo nesta conta.' })
  }
  const recoveryCodes = Array.from({ length: 10 }, () => randomBytes(5).toString('hex').toUpperCase())
  if (claims.crmRole === 'MASTER') {
    await prisma.masterMfaRecoveryCode.deleteMany({})
    await prisma.masterMfaRecoveryCode.createMany({
      data: recoveryCodes.map((code) => ({ codeHash: createHmac('sha256', tokenSecret).update(code).digest('hex') })),
    })
  } else if (claims.crmProfileId) {
    await prisma.mfaRecoveryCode.deleteMany({ where: { scope: 'crm-profile', subjectId: claims.crmProfileId } })
    await prisma.mfaRecoveryCode.createMany({
      data: recoveryCodes.map((code) => ({ scope: 'crm-profile', subjectId: claims.crmProfileId!, codeHash: createHmac('sha256', tokenSecret).update(code).digest('hex') })),
    })
  }
  if (claims.crmRole === 'MASTER') {
    await recordCrmAudit(null, 'crm.mfa-enabled', undefined, prisma, crmMasterEmail)
  } else if (claims.crmProfileId) {
    await recordCrmAudit(null, 'crm.profile-mfa-enabled', { profileId: claims.crmProfileId }, prisma, claims.crmEmail)
  }
  const profile = claims.crmRole === 'MASTER' ? null : claims.crmProfileId ? await prisma.crmProfile.findUnique({ where: { id: claims.crmProfileId } }) : null
  const token = createToken(CRM_TOKEN_KIND, undefined, claims.crmRole === 'MASTER' ? undefined : profile?.authVersion, claims.crmRole === 'MASTER' ? { crmEmail: crmMasterEmail, crmRole: 'MASTER' } : { crmEmail: claims.crmEmail!, crmRole: claims.crmRole, crmProfileId: claims.crmProfileId })
  const sessionClaims = verifyToken(token)!
  reply.header('set-cookie', sessionCookie(CRM_COOKIE, token, CRM_SESSION_MS / 1000))
  return { token, csrfToken: csrfForClaims(sessionClaims), recoveryCodes }
})

app.post('/api/crm/mfa/verify', async (request, reply) => {
  const input = z.object({
    mfaToken: z.string().min(20),
    code: z.string().trim().regex(/^(?:\d{6}|[A-F0-9]{10})$/),
  }).parse(request.body)
  if (!await persistentRateLimit(request, reply, `crm-mfa:${request.ip}`, 10, 15 * 60 * 1000)) return
  const claims = verifyToken(input.mfaToken)
  if (!claims || claims.kind !== MFA_VERIFY_TOKEN_KIND) {
    return reply.code(401).send({ error: 'O desafio MFA expirou ou é inválido.' })
  }
  if (claims.crmRole === 'MASTER' && claims.crmEmail !== crmMasterEmail) {
    return reply.code(401).send({ error: 'O desafio MFA é inválido para esta conta.' })
  }
  if (claims.crmRole !== 'MASTER' && (!claims.crmProfileId || (claims.crmRole !== 'OPERATIONS' && claims.crmRole !== 'SUPPORT' && claims.crmRole !== 'SALES'))) {
    return reply.code(401).send({ error: 'O desafio MFA é inválido para esta conta.' })
  }
  let verified = false
  let secretEncrypted: string | undefined
  if (claims.crmRole === 'MASTER') {
    const enrollment = await prisma.masterMfaEnrollment.findUnique({ where: { id: 'master' } })
    if (!enrollment?.enabled) return reply.code(409).send({ error: 'Configure o MFA antes de entrar.' })
    secretEncrypted = enrollment.secretEncrypted
  } else if (claims.crmProfileId) {
    const profile = await prisma.crmProfile.findUnique({ where: { id: claims.crmProfileId } })
    if (!profile?.mfaEnabled || !profile.mfaSecretEncrypted) return reply.code(409).send({ error: 'Configure o MFA antes de entrar.' })
    secretEncrypted = profile.mfaSecretEncrypted
  }
  if (/^\d{6}$/.test(input.code)) {
    try {
      if (!secretEncrypted) throw new Error('MFA secret unavailable')
      verified = verifyTotp(decryptDatabaseUrl(secretEncrypted), input.code)
    } catch {
      return reply.code(503).send({ error: 'Não foi possível validar o MFA configurado.' })
    }
  } else if (claims.crmRole === 'MASTER') {
    const codeHash = createHmac('sha256', tokenSecret).update(input.code).digest('hex')
    const recovery = await prisma.masterMfaRecoveryCode.findFirst({ where: { codeHash, usedAt: null } })
    if (recovery) {
      const consumed = await prisma.masterMfaRecoveryCode.updateMany({ where: { id: recovery.id, usedAt: null }, data: { usedAt: new Date() } })
      verified = consumed.count === 1
    }
  }
  if (!verified) {
    if (claims.crmRole !== 'MASTER' && claims.crmProfileId) {
      const codeHash = createHmac('sha256', tokenSecret).update(input.code).digest('hex')
      const recovery = await prisma.mfaRecoveryCode.findFirst({ where: { scope: 'crm-profile', subjectId: claims.crmProfileId, codeHash, usedAt: null } })
      if (recovery) {
        const consumed = await prisma.mfaRecoveryCode.updateMany({ where: { id: recovery.id, usedAt: null }, data: { usedAt: new Date() } })
        verified = consumed.count === 1
      }
    }
  }
  if (!verified) return reply.code(401).send({ error: 'Código MFA ou código de recuperação inválido.' })
  const profile = claims.crmRole === 'MASTER' ? null : claims.crmProfileId ? await prisma.crmProfile.findUnique({ where: { id: claims.crmProfileId } }) : null
  const token = createToken(CRM_TOKEN_KIND, undefined, claims.crmRole === 'MASTER' ? undefined : profile?.authVersion, claims.crmRole === 'MASTER' ? { crmEmail: crmMasterEmail, crmRole: 'MASTER' } : { crmEmail: claims.crmEmail!, crmRole: claims.crmRole, crmProfileId: claims.crmProfileId })
  const sessionClaims = verifyToken(token)!
  reply.header('set-cookie', sessionCookie(CRM_COOKIE, token, CRM_SESSION_MS / 1000))
  return { token, csrfToken: csrfForClaims(sessionClaims) }
})

app.get('/api/crm/session', async (request, reply) => {
  const claims = await authenticateCrm(request)
  if (!claims) return reply.code(401).send({ error: 'Sua sessão expirou. Entre novamente.' })
  const profile = claims.crmProfileId ? await prisma.crmProfile.findUnique({ where: { id: claims.crmProfileId }, select: { name: true } }) : null
  return { email: claims.crmEmail, role: claims.crmRole, name: profile?.name ?? 'Perfil mestre', csrfToken: csrfForClaims(claims) }
})

app.post('/api/crm/logout', async (request, reply) => {
  const claims = await authenticateCrm(request)
  if (!claims) return reply.code(401).send({ error: 'Sua sessão expirou. Entre novamente.' })
  await revokeSession(claims)
  reply.header('set-cookie', `${CRM_COOKIE}=; HttpOnly; Path=/; SameSite=Lax; Max-Age=0`)
  return { ok: true }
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
    role: z.enum(['OPERATIONS', 'SUPPORT', 'SALES']).default('OPERATIONS'),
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
    role: z.enum(['OPERATIONS', 'SUPPORT', 'SALES']).optional(),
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
  if (!await persistentRateLimit(request, reply, `crm-password:${request.ip}:${input.token.slice(0, 12)}`, 10, 60 * 60 * 1000)) return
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
  if (await isSessionRevoked(claims)) {
    reply.code(401).send({ error: 'Esta sessão foi encerrada.' })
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


app.get('/api/crm/doutor/search', async (request, reply) => {
  if (!await requireCrmRole(request, reply, ['MASTER'])) return
  const query = z.object({ q: z.string().min(2).max(200) }).parse(request.query)
  try {
    const response = await fetch(`https://html.duckduckgo.com/html/?q=${encodeURIComponent(query.q)}`, { headers: { 'user-agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) BrubarDoutor/1.0' } })
    const html = await response.text()
    const decode = (value: string) => value.replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#x27;/g, "'").replace(/<[^>]+>/g, '').trim()
    const titles = [...html.matchAll(/class="result__a" href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/g)]
    const snippets = [...html.matchAll(/class="result__snippet"[^>]*>([\s\S]*?)<\/a>/g)]
    const items = titles.slice(0, 6).map((match, index) => {
      const rawLink = decode(match[1])
      const uddg = rawLink.match(/uddg=([^&]+)/)?.[1]
      return { title: decode(match[2]), link: uddg ? decodeURIComponent(uddg) : rawLink, description: decode(snippets[index]?.[1] ?? '') }
    }).filter((item) => item.title)
    if (items.length) return { query: query.q, results: items }
    const fallback = await fetch(`https://www.bing.com/search?format=rss&q=${encodeURIComponent(query.q)}`, { headers: { 'user-agent': 'Mozilla/5.0 BrubarDoutor/1.0' } })
    const xml = await fallback.text()
    const fallbackItems = [...xml.matchAll(/<item>([\s\S]*?)<\/item>/g)].slice(0, 6).map((match) => {
      const block = match[1]
      const pick = (tag: string) => decode(block.match(new RegExp(`<${tag}>([\\s\\S]*?)</${tag}>`))?.[1] ?? '')
      return { title: pick('title'), link: pick('link'), description: pick('description') }
    }).filter((item) => item.title)
    return { query: query.q, results: fallbackItems }
  } catch {
    return reply.code(502).send({ error: 'SEARCH_UNAVAILABLE' })
  }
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

app.get('/api/crm/plans', async (request, reply) => {
  if (!await requireCrmRole(request, reply, ['MASTER'])) return
  const plans = await prisma.subscriptionPlan.findMany({ orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }] })
  return { plans: plans.map(publicSubscriptionPlan) }
})

app.post('/api/crm/plans', async (request, reply) => {
  const claims = await requireCrmRole(request, reply, ['MASTER'])
  if (!claims) return
  const input = planInputSchema.parse(request.body)
  try {
    const plan = await prisma.$transaction(async (client) => {
      const created = await client.subscriptionPlan.create({ data: { ...input, features: toPrismaJsonValue(input.features) } })
      await recordCrmAudit(null, 'subscription-plan.created', { planId: created.id, name: created.name }, client, claims.crmEmail ?? crmMasterEmail)
      return created
    })
    return reply.code(201).send({ plan: publicSubscriptionPlan(plan) })
  } catch (error) {
    if (error && typeof error === 'object' && 'code' in error && error.code === 'P2002') {
      return reply.code(409).send({ error: 'Já existe um plano com este nome ou identificador.' })
    }
    throw error
  }
})

app.patch('/api/crm/plans/:id', async (request, reply) => {
  const claims = await requireCrmRole(request, reply, ['MASTER'])
  if (!claims) return
  const params = z.object({ id: z.uuid() }).parse(request.params)
  const input = planInputSchema.partial().parse(request.body)
  try {
    const plan = await prisma.$transaction(async (client) => {
      const updated = await client.subscriptionPlan.update({
        where: { id: params.id },
        data: {
          ...input,
          ...(input.features ? { features: toPrismaJsonValue(input.features) } : {}),
        },
      })
      await recordCrmAudit(null, 'subscription-plan.updated', { planId: updated.id, name: updated.name }, client, claims.crmEmail ?? crmMasterEmail)
      return updated
    })
    return { plan: publicSubscriptionPlan(plan) }
  } catch (error) {
    if (error && typeof error === 'object' && 'code' in error && error.code === 'P2025') {
      return reply.code(404).send({ error: 'Plano não encontrado.' })
    }
    if (error && typeof error === 'object' && 'code' in error && error.code === 'P2002') {
      return reply.code(409).send({ error: 'Já existe um plano com este nome ou identificador.' })
    }
    throw error
  }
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
    return { key: monthKey(date), label: `${month.replace('.', '')}/${year}`, subscriptionRevenueCents: 0, cancellations: 0, tickets: 0, newClients: 0 }
  })
  const buckets = new Map(months.map((month) => [month.key, month]))
  const [tenants, payments, allPayments, tickets, ticketStatuses, cancellationEvents] = await Promise.all([
    prisma.tenant.findMany({ select: { id: true, planName: true, subscriptionStatus: true, monthlyAmountCents: true, trialEndsAt: true, nextDueAt: true, createdAt: true, archivedAt: true } }),
    prisma.tenantPayment.findMany({ where: { paidAt: { gte: firstMonth } }, select: { paidAt: true, amountCents: true, tenant: { select: { planName: true } } } }),
    prisma.tenantPayment.findMany({ select: { amountCents: true } }),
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
  for (const tenant of tenants) {
    const month = buckets.get(monthKey(tenant.createdAt))
    if (month) month.newClients += 1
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
  const delinquentTenants = tenants.filter((tenant) => !tenant.archivedAt && (
    tenant.subscriptionStatus === 'PAST_DUE'
    || (tenant.subscriptionStatus === 'ACTIVE' && Boolean(tenant.nextDueAt && tenant.nextDueAt <= now))
  ))
  const trialTenants = tenants.filter((tenant) => tenant.subscriptionStatus === 'TRIAL' && Boolean(tenant.trialEndsAt && tenant.trialEndsAt > now))
  const monthlyRecurringRevenueCents = activeTenants.reduce((total, tenant) => total + tenant.monthlyAmountCents, 0)
  const churnCount = months.reduce((total, month) => total + month.cancellations, 0)
  const churnBase = Math.max(1, activeTenants.length + tenants.filter((tenant) => tenant.archivedAt && tenant.createdAt >= firstMonth).length)
  const averageTicketCents = allPayments.length
    ? Math.round(allPayments.reduce((total, payment) => total + payment.amountCents, 0) / allPayments.length)
    : 0
  const cumulativeRevenueCents = allPayments.reduce((total, payment) => total + payment.amountCents, 0)
  const revenueByPlan = payments.reduce<Record<string, number>>((totals, payment) => {
    const planName = payment.tenant?.planName ?? 'Sem plano'
    totals[planName] = (totals[planName] ?? 0) + payment.amountCents
    return totals
  }, {})
  const planRevenue = Object.entries(revenueByPlan).map(([planName, revenueCents]) => ({ planName, revenueCents }))
  const ticketCountByStatus = Object.fromEntries(ticketStatuses.map((status) => [status.status, status._count._all]))
  return {
    months,
    metrics: {
      activeTenants: activeTenants.length,
      delinquentTenants: delinquentTenants.length,
      trialTenants: trialTenants.length,
      monthlyRecurringRevenueCents,
      annualRecurringRevenueCents: monthlyRecurringRevenueCents * 12,
      averageTicketCents,
      subscriptionRevenueCents: months.reduce((total, month) => total + month.subscriptionRevenueCents, 0),
      cumulativeRevenueCents,
      cancellations: churnCount,
      churnRatePercent: Number(((churnCount / churnBase) * 100).toFixed(2)),
      newClients: months.reduce((total, month) => total + month.newClients, 0),
      openTickets: (ticketCountByStatus.OPEN ?? 0) + (ticketCountByStatus.IN_PROGRESS ?? 0) + (ticketCountByStatus.WAITING_CUSTOMER ?? 0),
      planRevenue,
    },
  }
})



app.get('/api/crm/sales-overview', async (request, reply) => {
  const claims = await requireCrmRole(request, reply, ['MASTER'])
  if (!claims) return
  const tenants = await prisma.tenant.findMany({
    orderBy: { createdAt: 'desc' },
    select: { id: true, businessName: true, createdAt: true, planName: true, monthlyAmountCents: true, subscriptionStatus: true, soldByProfileId: true, soldByName: true, archivedAt: true },
  })
  const sellers = await prisma.crmProfile.findMany({ where: { role: 'SALES' }, select: { id: true, name: true, email: true, active: true } })
  const now = Date.now()
  const inWindow = (date: Date, fromDays: number, toDays: number) => { const age = now - date.getTime(); return age >= toDays * 86400000 && age < fromDays * 86400000 }
  const summarize = (list: typeof tenants) => {
    const active = list.filter((t) => !t.archivedAt && (t.subscriptionStatus === 'ACTIVE' || t.subscriptionStatus === 'TRIAL'))
    const last30 = list.filter((t) => inWindow(t.createdAt, 30, 0))
    const prior30 = list.filter((t) => inWindow(t.createdAt, 60, 30))
    const trendPercent = prior30.length ? Math.round(((last30.length - prior30.length) / prior30.length) * 100) : last30.length ? 100 : 0
    return {
      sold: list.length, active: active.length,
      monthlyRevenueCents: active.reduce((sum, t) => sum + t.monthlyAmountCents, 0),
      last30: last30.length, prior30: prior30.length, trendPercent,
      trend: last30.length > prior30.length ? 'up' : last30.length < prior30.length ? 'down' : 'flat',
    }
  }
  const months = Array.from({ length: 6 }, (_, i) => {
    const d = new Date(); d.setDate(1); d.setMonth(d.getMonth() - (5 - i))
    const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`
    const inMonth = tenants.filter((t) => t.createdAt.toISOString().startsWith(key))
    return { key, label: d.toLocaleDateString('pt-BR', { month: 'short' }), sold: inMonth.length, revenueCents: inMonth.reduce((sum, t) => sum + t.monthlyAmountCents, 0) }
  })
  return {
    total: summarize(tenants),
    months,
    sellers: sellers.map((seller) => ({ id: seller.id, name: seller.name, email: seller.email, profileActive: seller.active, ...summarize(tenants.filter((t) => t.soldByProfileId === seller.id)), clients: tenants.filter((t) => t.soldByProfileId === seller.id).slice(0, 20) })),
    unassigned: summarize(tenants.filter((t) => !t.soldByProfileId)),
  }
})


const leadStages = ['NOVO', 'CONTATO', 'DEMO', 'PROPOSTA', 'FECHOU', 'PERDEU'] as const

app.get('/api/crm/leads', async (request, reply) => {
  const claims = await requireCrmRole(request, reply, ['MASTER', 'OPERATIONS', 'SALES'])
  if (!claims) return
  const leads = await prisma.crmLead.findMany({
    where: claims.crmRole === 'SALES' ? { ownerProfileId: claims.crmProfileId } : undefined,
    orderBy: { updatedAt: 'desc' },
    include: { tasks: { orderBy: [{ doneAt: 'asc' }, { dueAt: 'asc' }] } },
    take: 500,
  })
  const openTasks = leads.flatMap((lead) => lead.tasks.filter((task) => !task.doneAt).map((task) => ({ ...task, businessName: lead.businessName })))
    .sort((a, b) => a.dueAt.getTime() - b.dueAt.getTime())
  const closed = leads.filter((lead) => lead.stage === 'FECHOU').length
  const lost = leads.filter((lead) => lead.stage === 'PERDEU').length
  return { leads, openTasks, metrics: { total: leads.length, open: leads.length - closed - lost, closed, lost, conversionPercent: closed + lost ? Math.round((closed / (closed + lost)) * 100) : 0, overdueTasks: openTasks.filter((task) => task.dueAt < new Date()).length } }
})

app.post('/api/crm/leads', async (request, reply) => {
  const claims = await requireCrmRole(request, reply, ['MASTER', 'OPERATIONS', 'SALES'])
  if (!claims) return
  const input = z.object({
    businessName: z.string().trim().min(2).max(120),
    contactName: z.string().trim().min(2).max(120),
    phone: z.string().trim().min(8).max(40),
    email: z.email().optional().or(z.literal('')),
    city: z.string().trim().max(80).optional(),
    segment: z.string().trim().max(80).optional(),
    notes: z.string().trim().max(2000).optional(),
  }).parse(request.body)
  const owner = claims.crmProfileId ? await prisma.crmProfile.findUnique({ where: { id: claims.crmProfileId }, select: { name: true } }) : null
  const lead = await prisma.crmLead.create({ data: { ...input, email: input.email || null, ownerProfileId: claims.crmProfileId ?? null, ownerName: owner?.name ?? 'Bruno (mestre)' }, include: { tasks: true } })
  return reply.code(201).send({ lead })
})

app.patch('/api/crm/leads/:id', async (request, reply) => {
  const claims = await requireCrmRole(request, reply, ['MASTER', 'OPERATIONS', 'SALES'])
  if (!claims) return
  const params = z.object({ id: z.uuid() }).parse(request.params)
  const input = z.object({
    stage: z.enum(leadStages).optional(),
    notes: z.string().trim().max(2000).optional(),
    lostReason: z.string().trim().max(300).optional(),
  }).parse(request.body)
  const existing = await prisma.crmLead.findUnique({ where: { id: params.id } })
  if (!existing) return reply.code(404).send({ error: 'Lead não encontrado.' })
  if (claims.crmRole === 'SALES' && existing.ownerProfileId !== claims.crmProfileId) return reply.code(403).send({ error: 'Lead de outro vendedor.' })
  const lead = await prisma.crmLead.update({ where: { id: params.id }, data: input, include: { tasks: { orderBy: [{ doneAt: 'asc' }, { dueAt: 'asc' }] } } })
  return { lead }
})

app.post('/api/crm/leads/:id/tasks', async (request, reply) => {
  const claims = await requireCrmRole(request, reply, ['MASTER', 'OPERATIONS', 'SALES'])
  if (!claims) return
  const params = z.object({ id: z.uuid() }).parse(request.params)
  const input = z.object({ title: z.string().trim().min(3).max(200), dueAt: z.iso.datetime() }).parse(request.body)
  const lead = await prisma.crmLead.findUnique({ where: { id: params.id } })
  if (!lead) return reply.code(404).send({ error: 'Lead não encontrado.' })
  if (claims.crmRole === 'SALES' && lead.ownerProfileId !== claims.crmProfileId) return reply.code(403).send({ error: 'Lead de outro vendedor.' })
  const task = await prisma.crmLeadTask.create({ data: { leadId: params.id, title: input.title, dueAt: new Date(input.dueAt), ownerProfileId: lead.ownerProfileId } })
  return reply.code(201).send({ task })
})

app.patch('/api/crm/lead-tasks/:id', async (request, reply) => {
  const claims = await requireCrmRole(request, reply, ['MASTER', 'OPERATIONS', 'SALES'])
  if (!claims) return
  const params = z.object({ id: z.uuid() }).parse(request.params)
  const input = z.object({ done: z.boolean() }).parse(request.body)
  const task = await prisma.crmLeadTask.findUnique({ where: { id: params.id }, include: { lead: true } })
  if (!task) return reply.code(404).send({ error: 'Tarefa não encontrada.' })
  if (claims.crmRole === 'SALES' && task.lead.ownerProfileId !== claims.crmProfileId) return reply.code(403).send({ error: 'Tarefa de outro vendedor.' })
  const updated = await prisma.crmLeadTask.update({ where: { id: params.id }, data: { doneAt: input.done ? new Date() : null } })
  return { task: updated }
})

app.get('/api/crm/my-sales', async (request, reply) => {
  const claims = await requireCrmRole(request, reply, ['SALES', 'MASTER'])
  if (!claims) return
  const tenants = await prisma.tenant.findMany({
    where: claims.crmRole === 'SALES' ? { soldByProfileId: claims.crmProfileId } : { soldByProfileId: { not: null } },
    orderBy: { createdAt: 'desc' },
    select: { id: true, businessName: true, contactName: true, email: true, phone: true, language: true, createdAt: true, planName: true, monthlyAmountCents: true, subscriptionStatus: true, trialEndsAt: true, nextDueAt: true, soldByName: true, archivedAt: true },
  })
  const active = tenants.filter((t) => !t.archivedAt && (t.subscriptionStatus === 'ACTIVE' || t.subscriptionStatus === 'TRIAL'))
  const months = Array.from({ length: 6 }, (_, i) => {
    const d = new Date(); d.setDate(1); d.setMonth(d.getMonth() - (5 - i))
    const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`
    return { key, label: d.toLocaleDateString('pt-BR', { month: 'short' }), sold: tenants.filter((t) => t.createdAt.toISOString().startsWith(key)).length, revenueCents: tenants.filter((t) => t.createdAt.toISOString().startsWith(key)).reduce((sum, t) => sum + t.monthlyAmountCents, 0) }
  })
  return { tenants, metrics: { sold: tenants.length, active: active.length, trial: tenants.filter((t) => t.subscriptionStatus === 'TRIAL').length, monthlyRevenueCents: active.reduce((sum, t) => sum + t.monthlyAmountCents, 0) }, months }
})

app.get('/api/crm/staff-notifications', async (request, reply) => {
  const claims = await requireCrmRole(request, reply, ['OPERATIONS', 'SUPPORT', 'SALES'])
  if (!claims?.crmProfileId) return
  const notifications = await prisma.crmStaffNotification.findMany({ where: { profileId: claims.crmProfileId }, orderBy: { createdAt: 'desc' }, take: 50 })
  return { notifications, unread: notifications.filter((n) => !n.readAt).length }
})

app.post('/api/crm/staff-notifications/read', async (request, reply) => {
  const claims = await requireCrmRole(request, reply, ['OPERATIONS', 'SUPPORT', 'SALES'])
  if (!claims?.crmProfileId) return
  await prisma.crmStaffNotification.updateMany({ where: { profileId: claims.crmProfileId, readAt: null }, data: { readAt: new Date() } })
  return { ok: true }
})

// O Doutor é exclusivo do mestre, mas avisa a equipe quando detecta algo.
app.post('/api/crm/doutor/notify', async (request, reply) => {
  const claims = await requireCrmRole(request, reply, ['MASTER'])
  if (!claims) return
  const input = z.object({
    title: z.string().trim().min(3).max(160),
    message: z.string().trim().min(3).max(1000),
    roles: z.array(z.enum(['OPERATIONS', 'SUPPORT', 'SALES'])).min(1).max(3),
    dedupeKey: z.string().trim().min(3).max(200),
  }).parse(request.body)
  const profiles = await prisma.crmProfile.findMany({ where: { active: true, role: { in: input.roles } }, select: { id: true } })
  let created = 0
  for (const profile of profiles) {
    const result = await prisma.crmStaffNotification.createMany({ data: [{ profileId: profile.id, title: input.title, message: input.message, dedupeKey: input.dedupeKey }], skipDuplicates: true })
    created += result.count
  }
  return { ok: true, notified: created }
})

app.get('/api/crm/tenants', async (request, reply) => {
  const claims = await requireCrmRole(request, reply, ['MASTER', 'OPERATIONS', 'SALES'])
  if (!claims) return
  if (claims.crmRole === 'MASTER') {
    const tenants = await prisma.tenant.findMany({ orderBy: { createdAt: 'desc' }, include: { payments: { orderBy: { paidAt: 'desc' }, take: 5 } } })
    return { tenants: tenants.map(publicTenant) }
  }
  const tenants = await prisma.tenant.findMany({
    where: claims.crmRole === 'SALES' ? { soldByProfileId: claims.crmProfileId } : undefined,
    orderBy: { createdAt: 'desc' },
    select: { id: true, businessName: true, contactName: true, email: true, phone: true, createdAt: true, planName: true, monthlyAmountCents: true, subscriptionStatus: true, trialEndsAt: true, nextDueAt: true, soldByName: true },
  })
  return { tenants }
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

// Logs de acontecimentos do painel do cliente (últimos 7 dias), para suporte.
app.get('/api/crm/tenants/:id/system-logs', async (request, reply) => {
  if (!await requireCrmRole(request, reply, ['MASTER', 'OPERATIONS', 'SUPPORT'])) return
  const params = z.object({ id: z.uuid() }).parse(request.params)
  const tenant = await prisma.tenant.findUnique({ where: { id: params.id }, select: { id: true } })
  if (!tenant) return reply.code(404).send({ error: 'Client not found.' })
  const logs = await prisma.tenantSystemLog.findMany({
    where: { tenantId: tenant.id, createdAt: { gte: new Date(Date.now() - 7 * 24 * 60 * 60 * 1000) } },
    orderBy: { createdAt: 'desc' },
    take: 500,
    select: { id: true, level: true, category: true, message: true, details: true, createdAt: true },
  })
  return { logs }
})

app.post('/api/crm/tenants', async (request, reply) => {
  const claims = await requireCrmRole(request, reply, ['MASTER', 'OPERATIONS', 'SALES'])
  if (!claims) return
  const input = z.object({
    businessName: z.string().trim().min(2).max(120),
    contactName: z.string().trim().min(2).max(120),
    email: z.string().trim().pipe(z.email().max(254)),
    phone: z.string().trim().min(6).max(40),
    planName: z.string().trim().min(1).max(80).optional(),
    monthlyAmountCents: z.number().int().min(0).max(100_000_000).optional(),
    trialDays: z.number().int().min(0).max(90).optional(),
    notes: z.string().max(2000).optional(),
    language: z.enum(['pt-BR', 'en']).optional(),
  }).parse(request.body)
  if (claims.crmRole === 'MASTER' && (!input.planName || input.monthlyAmountCents === undefined || input.trialDays === undefined)) {
    return reply.code(400).send({ error: 'The master profile must provide the plan, monthly amount, and trial duration.' })
  }
  const configuredPlan = claims.crmRole === 'MASTER' && input.planName
    ? await prisma.subscriptionPlan.findFirst({ where: { name: input.planName, active: true } })
    : null
  if (claims.crmRole === 'MASTER' && input.planName && !configuredPlan) {
    return reply.code(400).send({ error: 'Select an active subscription plan.' })
  }
  const planName = claims.crmRole === 'MASTER' ? configuredPlan?.name ?? input.planName ?? 'Essencial' : 'Essencial'
  const monthlyAmountCents = claims.crmRole === 'MASTER'
    ? input.monthlyAmountCents ?? configuredPlan?.monthlyAmountCents ?? 4990
    : 4990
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
        planId: configuredPlan?.id,
        monthlyAmountCents,
        subscriptionStatus: trialDays > 0 ? 'TRIAL' : 'ACTIVE',
        trialEndsAt,
        nextDueAt,
        databaseStatus: 'PENDING_DATABASE',
        onboardingStatus: 'IN_PROGRESS',
        onboardingStep: 2,
        onboardingError: null,
        language: input.language ?? 'pt-BR',
        soldByProfileId: claims.crmRole === 'SALES' ? claims.crmProfileId : undefined,
        soldByName: claims.crmRole === 'SALES' ? (await prisma.crmProfile.findUnique({ where: { id: claims.crmProfileId! }, select: { name: true } }))?.name : undefined,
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
  const expiresAt = new Date(Date.now() + 24 * 60 * 60 * 1000)
  const temporaryPassword = generateTemporaryPassword()
  const updated = await prisma.$transaction(async (client) => {
    const result = await client.tenant.updateMany({
      where: { id: params.id, archivedAt: null },
      data: {
        passwordHash: await hashPassword(temporaryPassword),
        passwordSetupTokenHash: `${TEMPORARY_PASSWORD_MARKER_PREFIX}${params.id}`,
        passwordSetupExpiresAt: expiresAt,
        authVersion: { increment: 1 },
        onboardingError: null,
      },
    })
    if (result.count) {
      await client.supportTicket.updateMany({
        where: { tenantId: params.id, category: 'PASSWORD_RESET', status: { in: ['OPEN', 'IN_PROGRESS', 'WAITING_CUSTOMER'] } },
        data: { status: 'RESOLVED', resolvedAt: new Date() },
      })
      await recordCrmAudit(params.id, 'password.temporary-reset', { expiresAt: expiresAt.toISOString() }, client, claims.crmEmail)
    }
    return result
  })
  if (!updated.count) {
    const tenant = await prisma.tenant.findUnique({ where: { id: params.id }, select: { id: true } })
    return reply.code(tenant ? 409 : 404).send({ error: tenant ? 'Restaure este cliente antes de resetar a senha.' : 'Cliente não encontrado.' })
  }
  return { temporaryPassword, expiresAt: expiresAt.toISOString() }
})

app.get('/api/auth/session', async (request, reply) => {
  const claims = bearerClaims(request)
  if ((claims?.kind !== TENANT_TOKEN_KIND && claims?.kind !== SUPPORT_TOKEN_KIND) || !claims.tenantId || claims.authVersion === undefined) {
    return reply.code(401).send({ error: 'Sua sessão expirou. Entre novamente.' })
  }
  if (await isSessionRevoked(claims)) return reply.code(401).send({ error: 'Esta sessão foi encerrada.' })
  const tenant = await prisma.tenant.findUnique({ where: { id: claims.tenantId } })
  if (!tenant || tenant.archivedAt || tenant.authVersion !== claims.authVersion || tenant.databaseStatus !== 'ACTIVE' || !tenant.encryptedDatabaseUrl) {
    return reply.code(403).send({ error: 'Client access is not active.' })
  }
  if (claims.kind === SUPPORT_TOKEN_KIND && !await supportTokenIsActive(tenant.id, claims)) {
    return reply.code(403).send({ error: 'This support session has ended or been revoked.' })
  }
  if (claims.kind === TENANT_TOKEN_KIND && !hasActiveSubscription(tenant)) return reply.code(402).send({ error: 'Subscription is expired or suspended.' })
  if (claims.kind === SUPPORT_TOKEN_KIND) {
    const rawToken = request.headers.authorization?.startsWith('Bearer ') ? request.headers.authorization.slice(7) : ''
    if (rawToken) reply.header('set-cookie', sessionCookie(TENANT_COOKIE, rawToken, SUPPORT_SESSION_MS / 1000))
  }
  return {
    tenantId: tenant.id,
    publicSlug: tenant.publicSlug,
    language: tenant.language,
    support: claims.kind === SUPPORT_TOKEN_KIND,
    csrfToken: csrfForClaims(claims),
    user: { id: `user-${tenant.id}`, establishmentId: 'establishment', name: tenant.contactName, email: tenant.email, role: 'ADMIN' as const, createdAt: tenant.createdAt.toISOString() },
  }
})

app.post('/api/auth/verify-password', async (request, reply) => {
  const claims = bearerClaims(request)
  if (claims?.kind !== TENANT_TOKEN_KIND || !claims.tenantId || claims.authVersion === undefined) {
    return reply.code(401).send({ error: 'Sua sessão expirou. Entre novamente.' })
  }
  if (await isSessionRevoked(claims)) return reply.code(401).send({ error: 'Esta sessão foi encerrada.' })
  const input = z.object({
    password: z.string().min(1).max(200),
    pixKey: z.string().max(77).optional(),
    pixReceiverName: z.string().max(60).optional(),
    pixCity: z.string().max(40).optional(),
  }).parse(request.body)
  if (!await persistentRateLimit(request, reply, `pix-password:${claims.tenantId}:${request.ip}`, 5, 15 * 60 * 1000)) return
  const tenant = await prisma.tenant.findUnique({ where: { id: claims.tenantId } })
  if (!tenant || tenant.archivedAt || tenant.authVersion !== claims.authVersion || !await verifyPassword(input.password, tenant.passwordHash)) {
    return reply.code(401).send({ error: 'Senha incorreta. A chave Pix não foi alterada.' })
  }
  return { ok: true, pixChangeToken: createPixChangeToken(tenant.id, pixSettingsDigest(input)) }
})

app.post('/api/auth/logout', async (request, reply) => {
  const claims = bearerClaims(request)
  if (!claims || (claims.kind !== TENANT_TOKEN_KIND && claims.kind !== SUPPORT_TOKEN_KIND) || !claims.tenantId) {
    return reply.code(401).send({ error: 'Sua sessão expirou. Entre novamente.' })
  }
  await revokeSession(claims)
  reply.header('set-cookie', `${TENANT_COOKIE}=; HttpOnly; Path=/; SameSite=Lax; Max-Age=0`)
  return { ok: true }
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
  if (!isAllowedSubscriptionTransition(currentTenant.subscriptionStatus, input.subscriptionStatus)) {
    return reply.code(409).send({ error: `Transição de assinatura inválida: ${currentTenant.subscriptionStatus} -> ${input.subscriptionStatus}.` })
  }
  const configuredPlan = await prisma.subscriptionPlan.findFirst({ where: { name: input.planName, active: true } })
  if (!configuredPlan && input.planName !== currentTenant.planName) {
    return reply.code(400).send({ error: 'Select a plan available in the subscription catalog.' })
  }
  const revokeSessions = input.subscriptionStatus === 'SUSPENDED' || input.subscriptionStatus === 'CANCELED'
  const tenant = await prisma.$transaction(async (client) => {
    const updated = await client.tenant.update({
      where: { id: params.id },
      data: { ...input, ...(configuredPlan ? { planId: configuredPlan.id } : {}), trialEndsAt: input.trialEndsAt ? new Date(input.trialEndsAt) : null, nextDueAt: input.nextDueAt ? new Date(input.nextDueAt) : null, ...(revokeSessions ? { authVersion: { increment: 1 } } : {}) },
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
    method: z.enum(['PIX', 'CARD', 'TRANSFER', 'CASH', 'OTHER']),
    paidAt: z.iso.datetime(),
    periodStartsAt: z.iso.datetime().optional(),
    periodEndsAt: z.iso.datetime(),
    reference: z.string().max(120).optional(),
    note: z.string().max(1000).optional(),
    idempotencyKey: z.string().trim().min(8).max(120).optional(),
    paymentKind: z.enum(['SUBSCRIPTION', 'UPGRADE', 'DOWNGRADE', 'PRORATION']).default('SUBSCRIPTION'),
    prorationCents: z.number().int().min(0).max(100_000_000).default(0),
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
  const idempotencyKey = input.idempotencyKey ?? 'manual:' + createHash('sha256').update(JSON.stringify([
    tenant.id, input.amountCents, input.method, Date.parse(input.paidAt), Date.parse(input.periodEndsAt), input.paymentKind,
  ])).digest('hex')
  const result = await prisma.$transaction(async (client) => {
    await client.$queryRaw`SELECT 1 FROM pg_advisory_xact_lock(hashtext(${'manual:' + idempotencyKey}))`
    const existing = await client.tenantPayment.findUnique({ where: { idempotencyKey } })
    if (existing) {
      if (existing.tenantId !== tenant.id || existing.provider !== 'MANUAL' || existing.amountCents !== input.amountCents ||
          existing.method !== input.method || existing.paymentKind !== input.paymentKind || existing.prorationCents !== input.prorationCents ||
          existing.paidAt.getTime() !== Date.parse(input.paidAt) || existing.periodEndsAt?.getTime() !== Date.parse(input.periodEndsAt) ||
          existing.periodStartsAt?.getTime() !== (input.periodStartsAt ? Date.parse(input.periodStartsAt) : undefined) ||
          existing.reference !== (input.reference ?? null) || existing.note !== (input.note ?? null)) {
        return { conflict: true } as const
      }
      return { payment: existing, duplicated: true } as const
    }
    const updated = await client.tenant.updateMany({
      where: { id: tenant.id, archivedAt: null, subscriptionStatus: { not: 'CANCELED' },
        OR: [{ nextDueAt: null }, { nextDueAt: { lte: new Date(input.periodEndsAt) } }] },
      data: { subscriptionStatus: 'ACTIVE', nextDueAt: new Date(input.periodEndsAt), billingAlertMessage: null, billingAlertCreatedAt: null },
    })
    if (!updated.count) return { conflict: true } as const
    const created = await client.tenantPayment.create({
      data: {
        tenantId: tenant.id,
        amountCents: input.amountCents,
        method: input.method,
        status: 'CONFIRMED',
        provider: 'MANUAL',
        idempotencyKey,
        paymentKind: input.paymentKind,
        prorationCents: input.prorationCents,
        confirmedAt: new Date(input.paidAt),
        paidAt: new Date(input.paidAt),
        periodStartsAt: input.periodStartsAt ? new Date(input.periodStartsAt) : null,
        periodEndsAt: new Date(input.periodEndsAt),
        reference: input.reference,
        note: input.note,
      },
    })
    await recordCrmAudit(tenant.id, 'payment.recorded', { amountCents: input.amountCents, method: input.method, periodEndsAt: input.periodEndsAt }, client, claims.crmEmail)
    return { payment: created, duplicated: false } as const
  })
  if ('conflict' in result) return reply.code(409).send({ error: 'Confira a chave, os dados do pagamento e o vencimento da assinatura.' })
  return reply.code(result.duplicated ? 200 : 201).send(result)
})

app.post('/api/webhooks/:provider/payments', async (request, reply) => {
  const params = z.object({ provider: z.enum(['TEST', 'ASAAS', 'MERCADO_PAGO']) }).parse(request.params)
  if (params.provider !== process.env.PAYMENT_WEBHOOK_PROVIDER ||
      (params.provider === 'TEST' && process.env.NODE_ENV === 'production')) {
    return reply.code(503).send({ error: 'Automatic billing disabled for this provider.' })
  }
  const signature = request.headers['x-webhook-signature']
  const secret = process.env.PAYMENT_WEBHOOK_SECRET ?? ''
  if (!secret) return reply.code(503).send({ error: 'Payment webhook authentication is not configured.' })
  if (typeof signature !== 'string') return reply.code(401).send({ error: 'Webhook signature required.' })
  const payload = JSON.stringify(request.body)
  const expected = createHmac('sha256', secret).update(payload).digest('hex')
  const actual = Buffer.from(signature.replace(/^sha256=/, ''), 'hex')
  const expectedBuffer = Buffer.from(expected, 'hex')
  if (actual.length !== expectedBuffer.length || !timingSafeEqual(actual, expectedBuffer)) {
    return reply.code(401).send({ error: 'Invalid webhook signature.' })
  }
  const input = z.object({
    eventId: z.string().trim().min(1).max(160),
    eventType: z.enum(['payment.pending', 'payment.confirmed', 'payment.failed', 'payment.refunded']),
    tenantId: z.uuid(),
    providerPaymentId: z.string().trim().min(1).max(160),
    idempotencyKey: z.string().trim().min(8).max(120),
    amountCents: z.number().int().positive().max(100_000_000),
    periodEndsAt: z.iso.datetime(),
    periodStartsAt: z.iso.datetime().optional(),
    paymentKind: z.enum(['SUBSCRIPTION', 'UPGRADE', 'DOWNGRADE', 'PRORATION']).default('SUBSCRIPTION'),
  }).parse(request.body)
  const tenant = await prisma.tenant.findUnique({ where: { id: input.tenantId } })
  if (!tenant) return reply.code(404).send({ error: 'Tenant not found.' })
  const status = input.eventType === 'payment.confirmed'
    ? 'CONFIRMED'
    : input.eventType === 'payment.pending'
      ? 'PENDING'
      : input.eventType === 'payment.refunded'
        ? 'REFUNDED'
        : 'FAILED'
  const outcome = await prisma.$transaction(async (client) => {
    // Serialize provider transitions before looking up either payment identifier.
    await client.$queryRaw`SELECT 1 FROM pg_advisory_xact_lock(hashtext(${'billing:' + params.provider}))`
    const provider = params.provider
    const eventId = input.eventId
    const seen = await client.paymentWebhookEvent.findUnique({ where: { provider_eventId: { provider, eventId } } })
    if (seen) {
      if (seen.tenantId !== tenant.id || seen.eventType !== input.eventType) syncConflict('Conflicting billing event.')
      return 'duplicate' as const
    }
    const matches = await client.tenantPayment.findMany({
      where: { OR: [{ idempotencyKey: input.idempotencyKey }, { provider, providerPaymentId: input.providerPaymentId }] },
      take: 2,
    })
    const existing = matches[0]
    if (matches.length > 1 || (existing && (existing.tenantId !== tenant.id || existing.provider !== provider ||
        existing.providerPaymentId !== input.providerPaymentId || existing.amountCents !== input.amountCents ||
        existing.paymentKind !== input.paymentKind || existing.periodEndsAt?.getTime() !== Date.parse(input.periodEndsAt)))) {
      syncConflict('Conflicting payment reference.')
    }
    const event = await client.paymentWebhookEvent.create({
      data: { provider, eventId, tenantId: tenant.id, eventType: input.eventType },
    })
    if (existing && (existing.status === status || existing.status === 'REFUNDED' ||
        (existing.status === 'CONFIRMED' && status !== 'REFUNDED') ||
        (existing.status === 'FAILED' && status === 'PENDING'))) {
      await client.paymentWebhookEvent.update({ where: { id: event.id }, data: { processedAt: new Date() } })
      return 'duplicate' as const
    }
    const now = new Date()
    const transition = {
      status, gatewayEventId: eventId,
      ...(status === 'CONFIRMED' ? { confirmedAt: now, paidAt: now } : {}),
    }
    if (existing) {
      await client.tenantPayment.update({ where: { id: existing.id }, data: transition })
    } else {
      await client.tenantPayment.create({
        data: {
          ...transition, tenantId: tenant.id, provider, providerPaymentId: input.providerPaymentId,
          amountCents: input.amountCents, method: 'OTHER', idempotencyKey: input.idempotencyKey,
          paymentKind: input.paymentKind, periodEndsAt: new Date(input.periodEndsAt),
          periodStartsAt: input.periodStartsAt ? new Date(input.periodStartsAt) : null,
        },
      })
    }
    if (status === 'CONFIRMED') {
      const due = new Date(input.periodEndsAt)
      if (due > now) await client.tenant.updateMany({
        where: { id: tenant.id, subscriptionStatus: { not: 'CANCELED' }, OR: [{ nextDueAt: null }, { nextDueAt: { lte: due } }] },
        data: { subscriptionStatus: 'ACTIVE', nextDueAt: due, billingAlertMessage: null, billingAlertCreatedAt: null },
      })
    } else if (status === 'REFUNDED') {
      await client.tenant.updateMany({
        where: { id: tenant.id, billingAlertMessage: null },
        data: { billingAlertMessage: 'Estorno registrado. Revise o periodo da assinatura com o suporte.', billingAlertCreatedAt: now },
      })
    } else if (status === 'FAILED') {
      await client.tenant.updateMany({
        where: { id: tenant.id, subscriptionStatus: 'ACTIVE', nextDueAt: { lte: now } },
        data: { subscriptionStatus: 'PAST_DUE' },
      })
    }
    await client.paymentWebhookEvent.update({
      where: { id: event.id },
      data: { processedAt: new Date() },
    })
    await recordCrmAudit(tenant.id, `payment.webhook-${status.toLowerCase()}`, {
      provider: params.provider,
      eventId: input.eventId,
      status,
      providerPaymentId: input.providerPaymentId,
    }, client, `webhook:${params.provider.toLowerCase()}`)
    return 'processed' as const
  })
  if (outcome === 'duplicate') return { received: true, duplicated: true }
  return { received: true, processed: true }
})

app.patch('/api/crm/tenants/:id/discount', async (request, reply) => {
  const claims = await requireCrmRole(request, reply, ['MASTER'])
  if (!claims) return
  const params = z.object({ id: z.uuid() }).parse(request.params)
  const input = z.object({
    discountPercentBps: z.number().int().min(0).max(10000),
    discountAmountCents: z.number().int().min(0).max(100_000_000),
    couponCode: z.string().trim().max(40).nullable(),
  }).parse(request.body)
  const tenant = await prisma.tenant.update({
    where: { id: params.id },
    data: input,
  }).catch((error: unknown) => {
    if (error && typeof error === 'object' && 'code' in error && error.code === 'P2025') return null
    throw error
  })
  if (!tenant) return reply.code(404).send({ error: 'Cliente não encontrado.' })
  await recordCrmAudit(tenant.id, 'tenant.discount.updated', {
    discountPercentBps: input.discountPercentBps,
    discountAmountCents: input.discountAmountCents,
    couponCode: input.couponCode,
  }, prisma, claims.crmEmail ?? crmMasterEmail)
  return { tenant: publicTenant(tenant) }
})

app.get('/api/crm/coupons', async (request, reply) => {
  if (!await requireCrmRole(request, reply, ['MASTER'])) return
  const coupons = await prisma.commercialCoupon.findMany({ orderBy: { createdAt: 'desc' } })
  return { coupons }
})

app.post('/api/crm/coupons', async (request, reply) => {
  const claims = await requireCrmRole(request, reply, ['MASTER'])
  if (!claims) return
  const input = z.object({
    code: z.string().trim().regex(/^[A-Z0-9_-]+$/i).min(3).max(40).transform((value) => value.toUpperCase()),
    name: z.string().trim().min(2).max(120),
    kind: z.enum(['PERCENT', 'FIXED']),
    percentBps: z.number().int().min(0).max(10000).default(0),
    amountCents: z.number().int().min(0).max(100_000_000).default(0),
    maxRedemptions: z.number().int().min(0).max(1000000).default(0),
    expiresAt: z.iso.datetime().nullable().default(null),
    active: z.boolean().default(true),
    tenantId: z.uuid().nullable().default(null),
  }).parse(request.body)
  if ((input.kind === 'PERCENT' && input.percentBps === 0) || (input.kind === 'FIXED' && input.amountCents === 0)) {
    return reply.code(400).send({ error: 'Informe o valor do cupom conforme o tipo escolhido.' })
  }
  try {
    const coupon = await prisma.$transaction(async (client) => {
      const created = await client.commercialCoupon.create({
        data: { ...input, expiresAt: input.expiresAt ? new Date(input.expiresAt) : null },
      })
      await recordCrmAudit(input.tenantId, 'coupon.created', { couponId: created.id, code: created.code }, client, claims.crmEmail ?? crmMasterEmail)
      return created
    })
    return reply.code(201).send({ coupon })
  } catch (error) {
    if (error && typeof error === 'object' && 'code' in error && error.code === 'P2002') {
      return reply.code(409).send({ error: 'Este código de cupom já existe.' })
    }
    throw error
  }
})

app.patch('/api/crm/coupons/:id', async (request, reply) => {
  const claims = await requireCrmRole(request, reply, ['MASTER'])
  if (!claims) return
  const params = z.object({ id: z.uuid() }).parse(request.params)
  const input = z.object({ active: z.boolean().optional(), expiresAt: z.iso.datetime().nullable().optional() }).parse(request.body)
  const coupon = await prisma.commercialCoupon.update({
    where: { id: params.id },
    data: { ...input, expiresAt: input.expiresAt === undefined ? undefined : input.expiresAt ? new Date(input.expiresAt) : null },
  }).catch((error: unknown) => {
    if (error && typeof error === 'object' && 'code' in error && error.code === 'P2025') return null
    throw error
  })
  if (!coupon) return reply.code(404).send({ error: 'Cupom não encontrado.' })
  await recordCrmAudit(coupon.tenantId, 'coupon.updated', { couponId: coupon.id, ...input }, prisma, claims.crmEmail ?? crmMasterEmail)
  return { coupon }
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
    const plan = await client.subscriptionPlan.findFirst({
      where: { name: planRequest.requestedPlanName, active: true },
    })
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
        data: { planName: plan.name, planId: plan.id, monthlyAmountCents: plan.monthlyAmountCents },
      })
    }
    const message = input.decision === 'APPROVE'
      ? `Sua solicitação foi aprovada. Seu plano agora é ${plan.name}.`
      : `Sua solicitação de plano para ${plan.name} não foi aprovada. Fale com a equipe Brubar se precisar de ajuda.`
    await client.crmNotification.create({
      data: { tenantId: planRequest.tenantId, title: 'Solicitação de plano atualizada', message, senderEmail: claims.crmEmail ?? crmMasterEmail },
    })
    await recordCrmAudit(planRequest.tenantId, `subscription.plan-${input.decision.toLowerCase()}`, { requestId: planRequest.id, planName: plan.name }, client, claims.crmEmail)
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

app.post('/api/crm/tenants/:id/provision-staging', async (request, reply) => {
  const claims = await requireCrmRole(request, reply, ['MASTER'])
  if (!claims) return
  if (process.env.NODE_ENV !== 'staging') {
    return reply.code(409).send({ error: 'Provisionamento compartilhado está disponível somente em staging.' })
  }
  const params = z.object({ id: z.uuid() }).parse(request.params)
  const tenant = await prisma.tenant.findUnique({ where: { id: params.id } })
  if (!tenant) return reply.code(404).send({ error: 'Cliente não encontrado.' })
  if (tenant.archivedAt) return reply.code(409).send({ error: 'Restaurar o cliente antes de provisionar o banco.' })
  if (tenant.databaseStatus === 'ACTIVE' && tenant.encryptedDatabaseUrl) {
    return { tenant: publicTenant(tenant), provisioned: false }
  }
  if (tenant.databaseStatus === 'LINKING') {
    return reply.code(409).send({ error: 'Provisionamento já está em andamento.' })
  }
  const adminUrl = normalizeTenantDatabaseUrl(process.env.SHARED_POSTGRES_ADMIN_URL ?? '', 'staging')
  if (!adminUrl) {
    return reply.code(503).send({ error: 'SHARED_POSTGRES_ADMIN_URL não está configurada para staging.' })
  }
  const shared = buildSharedTenantDatabaseUrl(adminUrl, tenant.id)
  if (!shared) return reply.code(500).send({ error: 'Não foi possível gerar o nome do banco do tenant.' })
  const roleName = buildTenantDatabaseRole(tenant.id)
  if (!roleName) return reply.code(500).send({ error: 'Não foi possível gerar o role do tenant.' })
  const rolePassword = randomBytes(24).toString('base64url')
  const claim = await prisma.tenant.updateMany({
    where: { id: tenant.id, databaseStatus: { in: ['PENDING_DATABASE', 'FAILED'] } },
    data: {
      databaseStatus: 'LINKING',
      onboardingStatus: 'PROVISIONING',
      onboardingStep: 3,
      onboardingError: null,
    },
  })
  if (claim.count !== 1) return reply.code(409).send({ error: 'O banco já está vinculado ou sendo provisionado.' })
  const admin = new PrismaClient({ datasourceUrl: adminUrl })
  try {
    await admin.$connect()
    const existsRows = await admin.$queryRawUnsafe<Array<{ exists: boolean }>>(
      'SELECT EXISTS (SELECT 1 FROM pg_database WHERE datname = $1) AS "exists"',
      shared.databaseName,
    )
    if (!existsRows[0]?.exists) {
      await admin.$executeRawUnsafe(
        `DO $$ BEGIN
          IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = '${roleName}') THEN
            CREATE ROLE "${roleName}" LOGIN PASSWORD '${rolePassword}' NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT;
          ELSE
            ALTER ROLE "${roleName}" WITH LOGIN PASSWORD '${rolePassword}' NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT;
          END IF;
        END $$`,
      )
      await admin.$executeRawUnsafe(`CREATE DATABASE "${shared.databaseName}" OWNER "${roleName}"`)
    } else {
      await admin.$executeRawUnsafe(
        `DO $$ BEGIN
          IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = '${roleName}') THEN
            CREATE ROLE "${roleName}" LOGIN PASSWORD '${rolePassword}' NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT;
          ELSE
            ALTER ROLE "${roleName}" WITH LOGIN PASSWORD '${rolePassword}' NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT;
          END IF;
        END $$`,
      )
      await admin.$executeRawUnsafe(`ALTER DATABASE "${shared.databaseName}" OWNER TO "${roleName}"`)
    }
    await admin.$executeRawUnsafe(`REVOKE CONNECT ON DATABASE "${shared.databaseName}" FROM PUBLIC`)
    await admin.$executeRawUnsafe(`GRANT CONNECT ON DATABASE "${shared.databaseName}" TO "${roleName}"`)
    const tenantCredentialUrl = buildTenantCredentialUrl(shared.databaseUrl, roleName, rolePassword, 5)
    if (!tenantCredentialUrl) {
      throw new Error('Could not generate the tenant database credential URL.')
    }
    await admin.$disconnect()
    await prepareTenant(tenantCredentialUrl, tenant.id, true)
    const client = new PrismaClient({ datasourceUrl: tenantCredentialUrl })
    try {
      await client.$connect()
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
        data: {
          establishmentId: tenant.id,
          eventId: randomUUID(),
          entityType: 'Establishment',
          entityId: 'establishment',
          operation: 'CREATE',
          payload: toPrismaJsonValue(await client.establishment.findUniqueOrThrow({ where: { id: 'establishment' } })),
        },
      })
    } finally {
      await client.$disconnect()
    }
    const updated = await prisma.$transaction(async (central) => {
      const linked = await central.tenant.update({
        where: { id: tenant.id },
        data: {
          databaseStatus: 'ACTIVE',
          databaseResourceId: databaseFingerprint(tenantCredentialUrl, tokenSecret) ?? null,
          encryptedDatabaseUrl: encryptDatabaseUrl(tenantCredentialUrl),
          onboardingStatus: tenant.passwordSetupTokenHash ? 'INVITE_PENDING' : 'READY',
          onboardingStep: tenant.passwordSetupTokenHash ? 4 : 6,
          onboardingError: null,
        },
      })
      await recordCrmAudit(tenant.id, 'database.shared-staging-provisioned', {
        databaseName: shared.databaseName,
        roleName,
        connectionLimit: 5,
      }, central, claims.crmEmail)
      return linked
    })
    return { tenant: publicTenant(updated), provisioned: true, databaseName: shared.databaseName }
  } catch (error) {
    await prisma.tenant.update({
      where: { id: tenant.id },
      data: {
        databaseStatus: 'FAILED',
        databaseResourceId: null,
        onboardingStatus: 'FAILED',
        onboardingStep: 3,
        onboardingError: 'Provisionamento compartilhado falhou.',
      },
    })
    await recordCrmAudit(tenant.id, 'database.shared-staging-failed', undefined, prisma, claims.crmEmail)
    app.log.error({ tenantId: tenant.id, errorName: error instanceof Error ? error.name : 'UnknownError' }, 'Shared staging provisioning failed')
    return reply.code(502).send({ error: 'Provisionamento compartilhado falhou. Consulte o histórico e tente novamente.' })
  } finally {
    await admin.$disconnect().catch(() => undefined)
  }
})

app.post('/api/crm/tenants/:id/link-database', async (request, reply) => {
  const claims = await requireCrmRole(request, reply, ['MASTER'])
  if (!claims) return
  const params = z.object({ id: z.uuid() }).parse(request.params)
  const input = z.object({ databaseUrl: z.string().trim().min(30).max(2000), copyLegacyData: z.boolean() }).parse(request.body)
  const url = normalizeTenantDatabaseUrl(input.databaseUrl)
  if (!url) return reply.code(400).send({ error: 'Informe uma conexão PostgreSQL válida do Render ou da Neon.' })
  const resource = databaseResourceId(url)
  if (resource === databaseResourceId(centralUrl) ||
      await prisma.tenant.findFirst({ where: { databaseResourceId: resource, id: { not: params.id } } })) {
    return reply.code(409).send({ error: 'Banco reservado para outro uso.' })
  }
  const tenant = await prisma.tenant.findUnique({ where: { id: params.id } })
  if (!tenant) return reply.code(404).send({ error: 'Client not found.' })
  if (tenant.archivedAt) return reply.code(409).send({ error: 'Restore this client before linking a database.' })
  if (tenant.databaseStatus === 'LINKING') return reply.code(409).send({ error: 'A database link is already in progress for this client.' })
  if (tenant.databaseStatus === 'ACTIVE') return reply.code(409).send({ error: 'This client already has a linked database. Use the migration process before replacing it.' })
  // Um banco, um cliente. O fingerprint (HMAC de host+porta+banco, sem credencial)
  // fica no campo unique databaseResourceId. Clientes vinculados antes desta
  // proteção têm o campo nulo, então as URLs já vinculadas também são comparadas.
  const fingerprint = databaseFingerprint(url, tokenSecret)
  if (!fingerprint) return reply.code(400).send({ error: 'Não foi possível identificar o banco informado.' })
  const otherTenants = await prisma.tenant.findMany({
    where: { id: { not: tenant.id }, OR: [{ databaseResourceId: fingerprint }, { encryptedDatabaseUrl: { not: null } }] },
    select: { databaseResourceId: true, encryptedDatabaseUrl: true },
  })
  for (const other of otherTenants) {
    if (other.databaseResourceId === fingerprint) return reply.code(409).send({ error: 'Este banco já está vinculado a outro cliente.' })
    if (other.encryptedDatabaseUrl) {
      let otherFingerprint: string | undefined
      try { otherFingerprint = databaseFingerprint(decryptDatabaseUrl(other.encryptedDatabaseUrl), tokenSecret) } catch { otherFingerprint = undefined }
      if (otherFingerprint === fingerprint) return reply.code(409).send({ error: 'Este banco já está vinculado a outro cliente.' })
    }
  }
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
  let claim: { count: number }
  try {
    claim = await prisma.tenant.updateMany({
      where: {
        id: tenant.id,
        databaseStatus: { in: ['PENDING_DATABASE', 'FAILED'] },
      },
      data: {
        databaseStatus: 'LINKING',
        // Reserva o banco já no claim: o unique impede dois vínculos simultâneos.
        databaseResourceId: fingerprint,
        onboardingStatus: 'PROVISIONING',
        onboardingStep: 3,
        onboardingError: null,
      },
    })
  } catch (error) {
    if ((error as { code?: string }).code === 'P2002') return reply.code(409).send({ error: 'Este banco já está vinculado a outro cliente.' })
    throw error
  }
  if (claim.count !== 1) return reply.code(409).send({ error: 'This client is already being linked or has an active database.' })
  try {
    await prepareTenant(url, tenant.id, true)
    const client = new PrismaClient({ datasourceUrl: url })
    try {
      await client.$connect()
      if (input.copyLegacyData) await copyLegacyData(client, tenant)
      else {
        // Banco já populado por outro estabelecimento não é reaproveitado em silêncio.
        const existingUsers = await client.adminUser.findMany({ select: { id: true } })
        const syncMarkers = await client.syncChange.findMany({ distinct: ['establishmentId'], select: { establishmentId: true } })
        if (hasForeignTenantData(tenant.id, existingUsers.map((user: { id: string }) => user.id), syncMarkers.map((marker: { establishmentId: string }) => marker.establishmentId))) {
          throw new Error('DATABASE_ALREADY_POPULATED: banco com dados de outro estabelecimento')
        }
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
        data: {
          databaseStatus: 'ACTIVE',
          databaseResourceId: fingerprint,
          encryptedDatabaseUrl: encryptDatabaseUrl(url),
          onboardingStatus: tenant.passwordSetupTokenHash ? 'INVITE_PENDING' : 'READY',
          onboardingStep: tenant.passwordSetupTokenHash ? 4 : 6,
          onboardingError: null,
        },
      })
      await recordCrmAudit(tenant.id, 'database.linked', undefined, client, claims.crmEmail)
      return linked
    })
    const previousClient = tenantClients.get(tenant.id)
    tenantClients.delete(tenant.id)
    if (previousClient) void previousClient.client.$disconnect().catch((error: unknown) => app.log.error({ errorName: error instanceof Error ? error.name : 'UnknownError' }, 'Tenant database disconnect failed'))
    return { tenant: publicTenant(updated) }
  } catch (error) {
    await prisma.tenant.update({
      where: { id: tenant.id },
      data: {
        databaseStatus: 'FAILED',
        databaseResourceId: null,
        onboardingStatus: 'FAILED',
        onboardingStep: 3,
        onboardingError: 'Falha ao validar ou preparar o banco. Confira a identidade e as permissões.',
      },
    })
    await recordCrmAudit(tenant.id, 'database.link-failed', undefined, prisma, claims.crmEmail)
    app.log.error({ tenantId: tenant.id, errorName: error instanceof Error ? error.name : 'UnknownError' }, 'Tenant database linking failed')
    if (error instanceof Error && error.message.startsWith('DATABASE_ALREADY_POPULATED')) {
      return reply.code(409).send({ error: 'Este banco já contém dados de outro estabelecimento e não foi vinculado.' })
    }
    return reply.code(502).send({ error: 'Falha ao vincular o banco. Confira identidade, migrations e permissões.' })
  }
})

app.post('/api/auth/login', async (request, reply) => {
  const input = z.object({ email: z.string().trim().pipe(z.email()), password: z.string().min(1) }).parse(request.body)
  if (!await persistentRateLimit(request, reply, `tenant-login:${request.ip}:${input.email.toLowerCase()}`, 5, 15 * 60 * 1000)) return
  const tenant = await prisma.tenant.findUnique({ where: { email: input.email.toLowerCase() } })
  const temporaryPasswordActive = Boolean(tenant?.passwordSetupTokenHash?.startsWith(TEMPORARY_PASSWORD_MARKER_PREFIX))
  if (!tenant || tenant.archivedAt || (tenant.passwordSetupTokenHash && !temporaryPasswordActive) || !await verifyPassword(input.password, tenant.passwordHash)) return reply.code(401).send({ error: 'E-mail ou senha inválidos.' })
  if (temporaryPasswordActive) {
    if (!tenant.passwordSetupExpiresAt || tenant.passwordSetupExpiresAt <= new Date()) {
      return reply.code(403).send({ error: 'A senha temporária expirou. Solicite uma nova redefinição ao administrador do Brubar.' })
    }
    return {
      passwordChangeRequired: true,
      passwordChangeToken: createToken(PASSWORD_CHANGE_TOKEN_KIND, tenant.id, tenant.authVersion),
      tenantId: tenant.id,
      publicSlug: tenant.publicSlug,
    }
  }
  if (tenant.databaseStatus !== 'ACTIVE' || !tenant.encryptedDatabaseUrl) return reply.code(403).send({ error: 'A conta ainda aguarda a configuração do banco de dados.' })
  const entitlements = await resolveTenantEntitlements(tenant)
  if (entitlements.maxUsers > 0) {
    await ensureTenantDatabaseMigrated(tenant.id, tenant.encryptedDatabaseUrl)
    const entry = tenantDatabaseUrl(tenant.id, tenant.encryptedDatabaseUrl)
    try {
      const currentUsers = await entry.client.adminUser.count({ where: { establishmentId: 'establishment' } })
      if (currentUsers > entitlements.maxUsers) {
        return reply.code(403).send({ error: 'O limite de usuários deste plano foi excedido.', code: 'USER_LIMIT_REACHED', maxUsers: entitlements.maxUsers })
      }
    } finally {
      releaseTenantClient(tenant.id)
    }
  }
  const subscriptionActive = hasActiveSubscription(tenant)
  if (!subscriptionActive && !tenant.billingAlertMessage) return reply.code(402).send({ error: 'Assinatura vencida ou suspensa. Entre em contato com o suporte.' })
  // MFA is only for the CRM control panel. Shop clients log in with password only.
  const token = createToken(TENANT_TOKEN_KIND, tenant.id, tenant.authVersion)
  const sessionClaims = verifyToken(token)!
  reply.header('set-cookie', sessionCookie(TENANT_COOKIE, token, TENANT_SESSION_MS / 1000))
  return {
    token,
    csrfToken: csrfForClaims(sessionClaims),
    tenantId: tenant.id,
    publicSlug: tenant.publicSlug,
    subscriptionActive,
    user: { id: `user-${tenant.id}`, establishmentId: 'establishment', name: tenant.contactName, email: tenant.email, role: 'ADMIN' as const, createdAt: tenant.createdAt.toISOString() },
  }

})

app.post('/api/auth/mfa/setup-confirm', async (request, reply) => {
  // mfaSecret é aceito só por compatibilidade e ignorado: vale o segredo que o
  // servidor gerou e embutiu (criptografado) no token de setup.
  const input = z.object({ mfaSetupToken: z.string().min(20), mfaSecret: z.string().regex(/^[A-Z2-7]+$/).min(16).max(80).optional(), code: z.string().trim().regex(/^\d{6}$/) }).parse(request.body)
  const claims = verifyToken(input.mfaSetupToken)
  if (!claims || claims.kind !== MFA_SETUP_TOKEN_KIND || !claims.tenantId || !claims.mfaSecretEncrypted) return reply.code(401).send({ error: 'O desafio MFA expirou ou é inválido.' })
  let mfaSecret: string
  try {
    mfaSecret = decryptDatabaseUrl(claims.mfaSecretEncrypted)
  } catch {
    return reply.code(401).send({ error: 'O desafio MFA expirou ou é inválido.' })
  }
  if (!verifyTotp(mfaSecret, input.code)) return reply.code(401).send({ error: 'Código MFA inválido.' })
  const tenant = await prisma.tenant.findUnique({ where: { id: claims.tenantId } })
  if (!tenant || tenant.archivedAt || tenant.authVersion !== claims.authVersion) return reply.code(401).send({ error: 'Conta inválida.' })
  if (!isMfaEnrollmentOpen(tenant.mfaEnabled, tenant.mfaSecretEncrypted)) return reply.code(409).send({ error: 'O MFA já está ativo nesta conta.' })
  const enrolled = await prisma.tenant.updateMany({
    where: { id: tenant.id, OR: [{ mfaEnabled: false }, { mfaSecretEncrypted: null }] },
    data: { mfaSecretEncrypted: claims.mfaSecretEncrypted, mfaEnabled: true },
  })
  if (enrolled.count !== 1) return reply.code(409).send({ error: 'O MFA já está ativo nesta conta.' })
  const recoveryCodes = Array.from({ length: 10 }, () => randomBytes(5).toString('hex').toUpperCase())
  await prisma.mfaRecoveryCode.deleteMany({ where: { scope: 'tenant', subjectId: tenant.id } })
  await prisma.mfaRecoveryCode.createMany({ data: recoveryCodes.map((code) => ({ scope: 'tenant', subjectId: tenant.id, codeHash: createHmac('sha256', tokenSecret).update(code).digest('hex') })) })
  await recordCrmAudit(tenant.id, 'tenant.mfa-enabled', undefined, prisma, tenant.email)
  const token = createToken(TENANT_TOKEN_KIND, tenant.id, tenant.authVersion)
  const sessionClaims = verifyToken(token)!
  reply.header('set-cookie', sessionCookie(TENANT_COOKIE, token, TENANT_SESSION_MS / 1000))
  return {
    token,
    csrfToken: csrfForClaims(sessionClaims),
    tenantId: tenant.id,
    publicSlug: tenant.publicSlug,
    subscriptionActive: hasActiveSubscription(tenant),
    user: { id: `user-${tenant.id}`, establishmentId: 'establishment', name: tenant.contactName, email: tenant.email, role: 'ADMIN' as const, createdAt: tenant.createdAt.toISOString() },
  }
})

app.post('/api/auth/mfa/verify', async (request, reply) => {
  const input = z.object({ mfaToken: z.string().min(20), code: z.string().trim().regex(/^(?:\d{6}|[A-F0-9]{10})$/) }).parse(request.body)
  if (!await persistentRateLimit(request, reply, `tenant-mfa:${request.ip}`, 10, 15 * 60 * 1000)) return
  const claims = verifyToken(input.mfaToken)
  if (!claims || claims.kind !== MFA_VERIFY_TOKEN_KIND || !claims.tenantId || claims.authVersion === undefined) return reply.code(401).send({ error: 'O desafio MFA expirou ou é inválido.' })
  const tenant = await prisma.tenant.findUnique({ where: { id: claims.tenantId } })
  if (!tenant || tenant.archivedAt || tenant.authVersion !== claims.authVersion || !tenant.mfaEnabled || !tenant.mfaSecretEncrypted) return reply.code(409).send({ error: 'Configure o MFA antes de entrar.' })
  let verified = false
  if (/^\d{6}$/.test(input.code)) {
    try { verified = verifyTotp(decryptDatabaseUrl(tenant.mfaSecretEncrypted), input.code) } catch { return reply.code(503).send({ error: 'Não foi possível validar o MFA configurado.' }) }
  } else {
    const codeHash = createHmac('sha256', tokenSecret).update(input.code).digest('hex')
    const recovery = await prisma.mfaRecoveryCode.findFirst({ where: { scope: 'tenant', subjectId: tenant.id, codeHash, usedAt: null } })
    if (recovery) {
      const consumed = await prisma.mfaRecoveryCode.updateMany({ where: { id: recovery.id, usedAt: null }, data: { usedAt: new Date() } })
      verified = consumed.count === 1
    }
  }
  if (!verified) return reply.code(401).send({ error: 'Código MFA ou código de recuperação inválido.' })
  const token = createToken(TENANT_TOKEN_KIND, tenant.id, tenant.authVersion)
  const sessionClaims = verifyToken(token)!
  reply.header('set-cookie', sessionCookie(TENANT_COOKIE, token, TENANT_SESSION_MS / 1000))
  return {
    token,
    csrfToken: csrfForClaims(sessionClaims),
    tenantId: tenant.id,
    publicSlug: tenant.publicSlug,
    subscriptionActive: hasActiveSubscription(tenant),
    user: { id: `user-${tenant.id}`, establishmentId: 'establishment', name: tenant.contactName, email: tenant.email, role: 'ADMIN' as const, createdAt: tenant.createdAt.toISOString() },
  }
})

app.post('/api/auth/setup-password', async (request, reply) => {
  const input = z.object({
    token: z.string().min(32).max(128),
    password: z.string().max(128),
  }).parse(request.body)
  if (!await persistentRateLimit(request, reply, `tenant-password:${request.ip}:${input.token.slice(0, 12)}`, 10, 60 * 60 * 1000)) return
  const passwordFailures = getPasswordPolicyFailures(input.password)
  if (passwordFailures.length) return reply.code(400).send({ error: `A senha precisa atender a estes requisitos: ${passwordFailures.join(', ')}.` })
  const setupTokenHash = createHmac('sha256', tokenSecret).update(input.token).digest('hex')
  const tenant = await prisma.tenant.findUnique({ where: { passwordSetupTokenHash: setupTokenHash } })
  if (!tenant || !tenant.passwordSetupExpiresAt || tenant.passwordSetupExpiresAt <= new Date() || tenant.archivedAt) {
    return reply.code(400).send({ error: 'O convite é inválido ou expirou. Solicite um novo link ao administrador.' })
  }
  const updated = await prisma.tenant.updateMany({
    where: { id: tenant.id, passwordSetupTokenHash: setupTokenHash, passwordSetupExpiresAt: { gt: new Date() } },
    data: {
      passwordHash: await hashPassword(input.password),
      passwordSetupTokenHash: null,
      passwordSetupExpiresAt: null,
      onboardingStatus: 'CONFIGURING',
      onboardingStep: 6,
      onboardingError: null,
    },
  })
  if (updated.count !== 1) return reply.code(400).send({ error: 'O convite já foi utilizado ou expirou. Solicite um novo link ao administrador.' })
  return { ok: true }
})

app.post('/api/auth/password-reset-request', async (request, reply) => {
  const input = z.object({ email: z.string().trim().pipe(z.email()) }).parse(request.body)
  const email = input.email.toLowerCase()
  if (!await persistentRateLimit(request, reply, `password-reset-request:${request.ip}:${email}`, 3, 60 * 60 * 1000)) return
  const tenant = await prisma.tenant.findUnique({ where: { email } })
  if (tenant && !tenant.archivedAt) {
    const existing = await prisma.supportTicket.findFirst({
      where: { tenantId: tenant.id, category: 'PASSWORD_RESET', status: { in: ['OPEN', 'IN_PROGRESS', 'WAITING_CUSTOMER'] } },
      select: { id: true },
    })
    if (!existing) {
      await prisma.$transaction(async (client) => {
        const ticket = await client.supportTicket.create({
          data: {
            tenantId: tenant.id,
            subject: `Redefinição de senha solicitada — ${tenant.businessName}`,
            category: 'PASSWORD_RESET',
            messages: {
              create: {
                authorType: 'TENANT',
                authorName: tenant.contactName,
                authorEmail: tenant.email,
                body: 'O cliente informou que esqueceu a senha e confirmou a solicitação de redefinição na tela de login. Pesquise o cliente em Clientes e use a opção de resetar a senha.',
              },
            },
          },
        })
        await recordCrmAudit(tenant.id, 'password.reset-requested', { ticketId: ticket.id }, client, tenant.email)
      })
    }
  }
  return { ok: true }
})

app.post('/api/auth/change-temporary-password', async (request, reply) => {
  const input = z.object({ token: z.string().min(20), password: z.string().max(128) }).parse(request.body)
  if (!await persistentRateLimit(request, reply, `temporary-password-change:${request.ip}`, 10, 60 * 60 * 1000)) return
  const claims = verifyToken(input.token)
  if (!claims || claims.kind !== PASSWORD_CHANGE_TOKEN_KIND || !claims.tenantId || claims.authVersion === undefined) {
    return reply.code(401).send({ error: 'A sessão de troca de senha expirou. Entre novamente com a senha temporária.' })
  }
  if (/^Brubar-[A-Z2-9]{8}$/.test(input.password)) return reply.code(400).send({ error: 'Escolha uma senha diferente da senha temporária.' })
  const passwordFailures = getPasswordPolicyFailures(input.password)
  if (passwordFailures.length) return reply.code(400).send({ error: `A senha precisa atender a estes requisitos: ${passwordFailures.join(', ')}.` })
  const tenant = await prisma.tenant.findUnique({ where: { id: claims.tenantId } })
  if (!tenant || tenant.archivedAt || tenant.authVersion !== claims.authVersion
    || tenant.passwordSetupTokenHash !== `${TEMPORARY_PASSWORD_MARKER_PREFIX}${tenant.id}`
    || !tenant.passwordSetupExpiresAt || tenant.passwordSetupExpiresAt <= new Date()) {
    return reply.code(403).send({ error: 'A senha temporária não é mais válida. Solicite uma nova redefinição ao administrador do Brubar.' })
  }
  const updated = await prisma.$transaction(async (client) => {
    const result = await client.tenant.updateMany({
      where: {
        id: tenant.id,
        authVersion: claims.authVersion,
        passwordSetupTokenHash: `${TEMPORARY_PASSWORD_MARKER_PREFIX}${tenant.id}`,
        passwordSetupExpiresAt: { gt: new Date() },
      },
      data: {
        passwordHash: await hashPassword(input.password),
        passwordSetupTokenHash: null,
        passwordSetupExpiresAt: null,
        authVersion: { increment: 1 },
        onboardingError: null,
      },
    })
    if (result.count) await recordCrmAudit(tenant.id, 'password.temporary-changed', undefined, client, tenant.email)
    return result
  })
  if (updated.count !== 1) return reply.code(409).send({ error: 'A senha já foi alterada. Entre com a nova senha.' })
  return { ok: true }
})

async function authenticatedTenant(request: Parameters<typeof bearerClaims>[0], reply: { code: (statusCode: number) => { send: (payload: unknown) => unknown } }) {
  const claims = bearerClaims(request)
  if ((claims?.kind !== TENANT_TOKEN_KIND && claims?.kind !== SUPPORT_TOKEN_KIND) || !claims.tenantId || claims.authVersion === undefined) {
    reply.code(401).send({ error: 'Sua sessão expirou. Entre novamente.' })
    return undefined
  }
  if (await isSessionRevoked(claims)) {
    reply.code(401).send({ error: 'Esta sessão foi encerrada.' })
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
  const entitlements = await resolveTenantEntitlements(tenant)
  const entry = tenantDatabaseUrl(tenant.id, tenant.encryptedDatabaseUrl)
  return { tenant, client: entry.client, entitlements, support: claims.kind === SUPPORT_TOKEN_KIND, supportActorEmail: claims.crmEmail }
}

async function authenticatedTenantAccount(request: Parameters<typeof bearerClaims>[0], reply: { code: (statusCode: number) => { send: (payload: unknown) => unknown } }) {
  const claims = bearerClaims(request)
  if (claims?.kind !== TENANT_TOKEN_KIND || !claims.tenantId || claims.authVersion === undefined) {
    reply.code(401).send({ error: 'Sua sessão expirou. Entre novamente.' })
    return undefined
  }
  if (await isSessionRevoked(claims)) {
    reply.code(401).send({ error: 'Esta sessão foi encerrada.' })
    return undefined
  }
  const tenant = await prisma.tenant.findUnique({ where: { id: claims.tenantId } })
  if (!tenant || tenant.archivedAt || tenant.authVersion !== claims.authVersion || tenant.databaseStatus !== 'ACTIVE') {
    reply.code(403).send({ error: 'Client account is not active.' })
    return undefined
  }
  return tenant
}

// ---------------------------------------------------------------------------
// Brubar Equipe (Premium) — rotas registradas, feature DESLIGADA.
// brubar_equipe continua FUTURE no catálogo: o gate de equipe-routes.ts
// bloqueia toda rota em produção (nem BRUBAR_EQUIPE_ALLOW_FUTURE abre) e
// fora de produção só abre Premium com a flag explícita de homologação.
// Nenhuma migration é aplicada por este registro: o client do tenant só é
// resolvido (e ensureTenantDatabaseMigrated só roda) depois que o gate
// libera, dentro do repositório. Aplicar a migration das tabelas Equipe
// continua sendo decisão/deploy aprovado pelo Bruno.
// ---------------------------------------------------------------------------

const EQUIPE_INVITE_TTL_MS = 7 * 24 * 60 * 60 * 1000

const equipeRepository = new PrismaEquipeRepository({
  resolveClient: async (tenantId) => {
    const tenant = await prisma.tenant.findUnique({ where: { id: tenantId } })
    if (!tenant || tenant.archivedAt || tenant.databaseStatus !== 'ACTIVE' || !tenant.encryptedDatabaseUrl) {
      throw new Error('Banco do estabelecimento indisponível para o Brubar Equipe.')
    }
    await ensureTenantDatabaseMigrated(tenant.id, tenant.encryptedDatabaseUrl)
    const entry = tenantDatabaseUrl(tenant.id, tenant.encryptedDatabaseUrl)
    return {
      // Fronteira de tipos: o repositório usa interface estrutural mínima
      // sobre os delegates Equipe* do PrismaClient do tenant.
      client: entry.client as unknown as EquipePrismaClient,
      release: () => releaseTenantClient(tenant.id),
    }
  },
})

async function equipeContextForTenant(tenant: {
  id: string; planId: string | null; planName: string
  subscriptionStatus: string; trialEndsAt: Date | null; nextDueAt: Date | null
}): Promise<EquipeTenantContext> {
  const entitlements = await resolveTenantEntitlements(tenant)
  return {
    tenantId: tenant.id,
    planName: entitlements.planName,
    featureStatus: entitlements.features.brubar_equipe ?? null,
    subscriptionActive: hasActiveSubscription(tenant),
  }
}

async function equipeTenantById(tenantId: string) {
  const tenant = await prisma.tenant.findUnique({ where: { id: tenantId } })
  if (!tenant || tenant.archivedAt || tenant.databaseStatus !== 'ACTIVE' || !tenant.encryptedDatabaseUrl) {
    return undefined
  }
  return tenant
}

/** Sessão da loja (dono), nunca sessão de suporte do CRM. */
async function equipeShopSession(request: Parameters<typeof bearerClaims>[0]) {
  const claims = bearerClaims(request)
  if (claims?.kind !== TENANT_TOKEN_KIND || !claims.tenantId || claims.authVersion === undefined) {
    return undefined
  }
  if (await isSessionRevoked(claims)) return undefined
  const tenant = await equipeTenantById(claims.tenantId)
  if (!tenant || tenant.authVersion !== claims.authVersion) return undefined
  return { claims, tenant }
}

let equipeDummyPasswordHash: Promise<string> | undefined
function dummyPasswordHash() {
  // Comparação dummy: e-mail inexistente/inativo gasta o mesmo scrypt.
  equipeDummyPasswordHash ??= hashPassword(randomBytes(24).toString('hex'))
  return equipeDummyPasswordHash
}

function equipeInviteTokenHash(token: string) {
  return createHmac('sha256', tokenSecret).update(`equipe-invite:${token}`).digest('hex')
}

registerEquipeRoutes(app, {
  tokenSecret,
  repository: equipeRepository,
  allowFutureFeature: equipeAllowFutureFromEnv(),
  // Mesma lista do CORS: login/aceite públicos aceitam a origem web
  // configurada mesmo com a API em outro domínio.
  publicAllowedOrigins: allowedOrigins?.length ? allowedOrigins : ['http://localhost:5173'],
  resolveTenantContext: async (request, employeeClaims) => {
    if (employeeClaims) {
      const tenant = await equipeTenantById(employeeClaims.tenantId)
      return tenant ? equipeContextForTenant(tenant) : null
    }
    const session = await equipeShopSession(request)
    return session ? equipeContextForTenant(session.tenant) : null
  },
  resolveTenantForLogin: async (identifier) => {
    const tenant = await prisma.tenant.findUnique({ where: { publicSlug: identifier } })
    if (!tenant || tenant.archivedAt || tenant.databaseStatus !== 'ACTIVE' || !tenant.encryptedDatabaseUrl) {
      return null
    }
    return equipeContextForTenant(tenant)
  },
  resolveBootstrapOwner: async (request, context) => {
    const session = await equipeShopSession(request)
    if (!session || session.tenant.id !== context.tenantId) return null
    // Mutação autenticada pelo cookie da loja exige CSRF (o cookie tem
    // Path=/ e também chega em /api/equipe). Bearer dispensa, como no
    // restante da API.
    const mutating = request.method !== 'GET' && request.method !== 'HEAD'
    if (mutating && !request.headers.authorization && !isValidCookieCsrf(request, session.claims)) {
      return null
    }
    const ownerRole = SYSTEM_ROLES.find((role) => role.id === 'owner')!
    return {
      employeeId: `owner:${session.tenant.id}`,
      role: { ...ownerRole, permissions: [...ownerRole.permissions] },
      active: true,
    }
  },
  verifyEmployeeCredentials: async (context, email, password) => {
    const credential = await equipeRepository.findCredentialByEmail(context.tenantId, email)
    const stored = credential?.passwordHash ?? await dummyPasswordHash()
    const passwordOk = await verifyPassword(password, stored)
    if (!credential || !credential.passwordHash
      || credential.status !== 'active' || !passwordOk) return null
    await equipeRepository.touchEmployeeLogin(context.tenantId, credential.employeeId, new Date())
      .catch((error: unknown) => app.log.error(
        { errorName: error instanceof Error ? error.name : 'UnknownError' },
        'Equipe last-login update failed',
      ))
    return { employeeId: credential.employeeId, sessionVersion: credential.sessionVersion }
  },
  issueEmployeeInvite: async (context, employee, actorEmployeeId) => {
    const inviteToken = randomBytes(32).toString('base64url')
    const inviteExpiresAt = new Date(Date.now() + EQUIPE_INVITE_TTL_MS)
    const issued = await equipeRepository.issueInvite(
      context.tenantId, employee.id, actorEmployeeId,
      equipeInviteTokenHash(inviteToken), inviteExpiresAt, new Date(),
    )
    return issued ? { inviteToken, inviteExpiresAt: inviteExpiresAt.toISOString() } : null
  },
  acceptEmployeeInvite: async (context, token, password) => {
    const accepted = await equipeRepository.acceptInvite(
      context.tenantId, equipeInviteTokenHash(token),
      await hashPassword(password), new Date(),
    )
    return accepted !== null
  },
  changeEmployeePassword: async (context, employee, currentPassword, newPassword) => {
    const credential = await equipeRepository.findCredentialByEmail(context.tenantId, employee.email)
    const stored = credential?.passwordHash ?? await dummyPasswordHash()
    const passwordOk = await verifyPassword(currentPassword, stored)
    if (!credential || credential.employeeId !== employee.id
      || !credential.passwordHash || credential.status !== 'active' || !passwordOk) return false
    return equipeRepository.changePassword(
      context.tenantId, employee.id, await hashPassword(newPassword), new Date(),
    )
  },
  isSessionRevoked: (claims) => isSessionRevoked({
    kind: claims.kind, sid: claims.sid, tenantId: claims.tenantId, exp: claims.exp,
  }),
  revokeSession: (claims) => revokeSession({
    kind: claims.kind, sid: claims.sid, tenantId: claims.tenantId, exp: claims.exp,
  }),
})

app.get('/api/auth/history', async (request, reply) => {
  const authenticated = await authenticatedTenant(request, reply)
  if (!authenticated) return
  const query = z.object({
    page: z.coerce.number().int().min(1).default(1),
    pageSize: z.coerce.number().int().min(10).max(100).default(25),
    from: z.iso.date().optional(),
    to: z.iso.date().optional(),
    search: z.string().trim().max(120).optional(),
    status: z.enum(['TODOS', 'PAGO', 'CANCELADO', 'COMPLETED']).default('TODOS'),
    payment: z.enum(['TODOS', 'PIX', 'CASH', 'DEBIT', 'CREDIT', 'OTHER']).default('TODOS'),
  }).parse(request.query)
  const and: Record<string, unknown>[] = []
  if (query.from || query.to) {
    and.push({ OR: [
      { closedAt: { ...(query.from ? { gte: new Date(`${query.from}T00:00:00.000Z`) } : {}), ...(query.to ? { lte: new Date(`${query.to}T23:59:59.999Z`) } : {}) } },
      { closedAt: null, openedAt: { ...(query.from ? { gte: new Date(`${query.from}T00:00:00.000Z`) } : {}), ...(query.to ? { lte: new Date(`${query.to}T23:59:59.999Z`) } : {}) } },
    ] })
  }
  if (query.search) and.push({ OR: [{ attendantName: { contains: query.search, mode: 'insensitive' } }, { tableId: { contains: query.search, mode: 'insensitive' } }] })
  const where: Record<string, unknown> = and.length ? { AND: and } : {}
  if (query.status === 'PAGO') and.push({ status: 'PAID' })
  if (query.status === 'CANCELADO') and.push({ OR: [{ status: 'CANCELED' }, { productionStatus: 'CANCELED' }] })
  if (query.status === 'COMPLETED') and.push({ productionStatus: 'COMPLETED' })
  if (query.payment !== 'TODOS') and.push({ paymentMethod: query.payment })

  try {
    const [total, orders] = await Promise.all([
      authenticated.client.order.count({ where: where as never }),
      authenticated.client.order.findMany({ where: where as never, orderBy: [{ closedAt: 'desc' }, { openedAt: 'desc' }], skip: (query.page - 1) * query.pageSize, take: query.pageSize }),
    ])
    const orderIds = orders.map((order) => order.id)
    const payments = await authenticated.client.payment.findMany({ where: { orderId: { in: orderIds } }, orderBy: { createdAt: 'desc' } })
    return {
      page: query.page,
      pageSize: query.pageSize,
      total,
      totalPages: Math.max(1, Math.ceil(total / query.pageSize)),
      orders: orders.map((order) => ({ ...order, items: order.items, closedAt: order.closedAt?.toISOString() ?? null, openedAt: order.openedAt.toISOString() })),
      payments,
    }
  } finally {
    releaseTenantClient(authenticated.tenant.id)
  }
})

app.get('/api/auth/profile', async (request, reply) => {
  const tenant = await authenticatedTenantAccount(request, reply)
  if (!tenant) return
  const [pendingRequest, payments, configuredPlan, availablePlans] = await Promise.all([
    prisma.planChangeRequest.findFirst({
      where: { tenantId: tenant.id, status: 'PENDING' },
      select: { id: true, requestedPlanName: true, requestedAt: true },
    }),
    prisma.tenantPayment.findMany({
      where: { tenantId: tenant.id },
      orderBy: { paidAt: 'desc' },
      take: 50,
      select: { id: true, amountCents: true, method: true, status: true, provider: true, providerPaymentId: true, paymentKind: true, prorationCents: true, paidAt: true, periodStartsAt: true, periodEndsAt: true, reference: true },
    }),
    tenant.planId
      ? prisma.subscriptionPlan.findUnique({ where: { id: tenant.planId } })
      : prisma.subscriptionPlan.findUnique({ where: { name: tenant.planName } }),
    prisma.subscriptionPlan.findMany({ where: { active: true }, orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }] }),
  ])
  const expiredTrial = tenant.subscriptionStatus === 'TRIAL' && (!tenant.trialEndsAt || tenant.trialEndsAt <= new Date())
  const expiredActive = tenant.subscriptionStatus === 'ACTIVE' && Boolean(tenant.nextDueAt && tenant.nextDueAt <= new Date())
  const entitlements = await resolveTenantEntitlements(tenant)
  let currentUsers = 1
  if (tenant.encryptedDatabaseUrl) {
    try {
      await ensureTenantDatabaseMigrated(tenant.id, tenant.encryptedDatabaseUrl)
      const entry = tenantDatabaseUrl(tenant.id, tenant.encryptedDatabaseUrl)
      try {
        currentUsers = await entry.client.adminUser.count({ where: { establishmentId: 'establishment' } })
      } finally {
        releaseTenantClient(tenant.id)
      }
    } catch {
      currentUsers = 1
    }
  }
  return {
    tenant: {
      businessName: tenant.businessName,
      planName: tenant.planName,
      monthlyAmountCents: tenant.monthlyAmountCents,
      plan: configuredPlan ? publicSubscriptionPlan(configuredPlan) : null,
      subscriptionStatus: expiredTrial || expiredActive ? 'PAST_DUE' : tenant.subscriptionStatus,
      trialEndsAt: tenant.trialEndsAt,
      nextDueAt: tenant.nextDueAt,
      billingAlertMessage: tenant.billingAlertMessage,
      billingAlertCreatedAt: tenant.billingAlertCreatedAt,
      cancellationRequestedAt: tenant.cancellationRequestedAt,
      cancellationReason: tenant.cancellationReason,
      onboardingStatus: tenant.onboardingStatus,
      onboardingStep: tenant.onboardingStep,
      onboardingError: tenant.onboardingError,
      onboardingCompletedAt: tenant.onboardingCompletedAt,
    },
    availablePlans: availablePlans.map(publicSubscriptionPlan),
    entitlements: { ...entitlements, currentUsers },
    pendingPlanChangeRequest: pendingRequest,
    payments: payments.map((payment) => ({
      id: payment.id,
      amountCents: payment.amountCents,
      method: payment.method,
      paidAt: payment.paidAt,
      periodStartsAt: payment.periodStartsAt,
      periodEndsAt: payment.periodEndsAt,
      reference: payment.reference,
    })),
  }
})

app.post('/api/auth/subscription/upgrade-request', async (request, reply) => {
  const tenant = await authenticatedTenantAccount(request, reply)
  if (!tenant) return
  const input = z.object({ planName: z.string().trim().min(2).max(80) }).parse(request.body)
  const plan = await prisma.subscriptionPlan.findFirst({ where: { name: input.planName, active: true } })
  const currentPlan = tenant.planId
    ? await prisma.subscriptionPlan.findUnique({ where: { id: tenant.planId } })
    : await prisma.subscriptionPlan.findUnique({ where: { name: tenant.planName } })
  if (!plan || !currentPlan || plan.sortOrder <= currentPlan.sortOrder) {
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

app.post('/api/auth/subscription/change-request', async (request, reply) => {
  const tenant = await authenticatedTenantAccount(request, reply)
  if (!tenant) return
  if (tenant.subscriptionStatus === 'SUSPENDED' || tenant.subscriptionStatus === 'CANCELED') {
    return reply.code(409).send({ error: 'A assinatura suspensa ou cancelada precisa ser regularizada antes de alterar o plano.' })
  }
  const input = z.object({ planName: z.string().trim().min(2).max(80) }).parse(request.body)
  const plan = await prisma.subscriptionPlan.findFirst({ where: { name: input.planName, active: true } })
  const currentPlan = tenant.planId
    ? await prisma.subscriptionPlan.findUnique({ where: { id: tenant.planId } })
    : await prisma.subscriptionPlan.findUnique({ where: { name: tenant.planName } })
  if (!plan || !currentPlan) return reply.code(400).send({ error: 'O plano solicitado não está disponível.' })
  if (plan.sortOrder === currentPlan.sortOrder) return reply.code(400).send({ error: 'Selecione um plano diferente do plano atual.' })
  const existingRequest = await prisma.planChangeRequest.findFirst({ where: { tenantId: tenant.id, status: 'PENDING' }, select: { id: true } })
  if (existingRequest) return reply.code(409).send({ error: 'Já existe uma solicitação de plano aguardando aprovação.' })
  const planRequest = await prisma.$transaction(async (client) => {
    const created = await client.planChangeRequest.create({
      data: {
        tenantId: tenant.id,
        requestedPlanName: plan.name,
        requestedMonthlyAmountCents: plan.monthlyAmountCents,
        status: 'PENDING',
      },
    })
    await recordCrmAudit(tenant.id, plan.sortOrder > currentPlan.sortOrder ? 'subscription.upgrade-requested' : 'subscription.downgrade-requested', { requestId: created.id, planName: plan.name, previousPlanName: tenant.planName }, client, tenant.email)
    return created
  })
  return reply.code(201).send({
    request: {
      id: planRequest.id,
      requestedPlanName: planRequest.requestedPlanName,
      requestedAt: planRequest.requestedAt,
      status: planRequest.status,
      appliedAutomatically: false,
    },
  })
})

app.post('/api/auth/subscription/cancellation-request', async (request, reply) => {
  const tenant = await authenticatedTenantAccount(request, reply)
  if (!tenant) return
  const input = z.object({ reason: z.string().trim().min(3).max(1000) }).parse(request.body)
  if (tenant.cancellationRequestedAt) return reply.code(409).send({ error: 'A solicitação de cancelamento já foi enviada.' })
  await prisma.$transaction(async (client) => {
    await client.tenant.update({
      where: { id: tenant.id },
      data: { cancellationRequestedAt: new Date(), cancellationReason: input.reason },
    })
    await recordCrmAudit(
      tenant.id,
      'subscription.cancellation-requested',
      { reasonLength: input.reason.length },
      client,
      tenant.email,
    )
  })
  return reply.code(201).send({ ok: true })
})

app.post('/api/auth/onboarding/advance', async (request, reply) => {
  const tenant = await authenticatedTenantAccount(request, reply)
  if (!tenant) return
  const input = z.object({ step: z.number().int().min(7).max(11) }).parse(request.body)
  if (tenant.onboardingStatus === 'FAILED') {
    return reply.code(409).send({ error: 'Corrija a falha de provisionamento antes de continuar o onboarding.' })
  }
  if (input.step < tenant.onboardingStep && tenant.onboardingStatus !== 'COMPLETED') {
    return { onboardingStatus: tenant.onboardingStatus, onboardingStep: tenant.onboardingStep, onboardingCompletedAt: tenant.onboardingCompletedAt }
  }
  if (input.step > tenant.onboardingStep + 1) {
    return reply.code(409).send({ error: 'Complete as etapas anteriores antes de avançar.' })
  }
  const completed = input.step === 11
  const updated = await prisma.tenant.update({
    where: { id: tenant.id },
    data: {
      onboardingStatus: completed ? 'COMPLETED' : 'CONFIGURING',
      onboardingStep: input.step,
      onboardingCompletedAt: completed ? new Date() : null,
      onboardingError: null,
    },
  })
  await recordCrmAudit(
    tenant.id,
    completed ? 'onboarding.completed' : 'onboarding.step-completed',
    { step: input.step },
    prisma,
    tenant.email,
  )
  return {
    onboardingStatus: updated.onboardingStatus,
    onboardingStep: updated.onboardingStep,
    onboardingCompletedAt: updated.onboardingCompletedAt,
  }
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

app.delete('/api/auth/notifications', async (request, reply) => {
  const tenant = await authenticatedTenantAccount(request, reply)
  if (!tenant) return
  const result = await prisma.crmNotification.deleteMany({ where: { tenantId: tenant.id } })
  return { deletedCount: result.count }
})

// Logs de acontecimentos do painel do cliente, para suporte (futura IA no CRM).
// O cliente já mascara segredos; o servidor mascara de novo e corta o tamanho.
// Retenção de 7 dias: o que passa disso é apagado a cada envio.
const sanitizeSystemLogText = (text: string) => text
  .replace(/(senha|password|token|secret|chave pix|pixkey|authorization)\s*[:=]\s*\S+/gi, '$1=[oculto]')
  .replace(/\b\d{11}\b/g, '[documento oculto]')
  .replace(/\b\d{14}\b/g, '[documento oculto]')
  .slice(0, 600)

app.post('/api/system-logs', async (request, reply) => {
  const tenant = await authenticatedTenantAccount(request, reply)
  if (!tenant) return
  const input = z.object({
    logs: z.array(z.object({
      id: z.uuid(),
      level: z.enum(['INFO', 'WARN', 'ERROR']),
      category: z.string().trim().min(1).max(40),
      message: z.string().trim().min(1).max(600),
      details: z.string().max(600).optional(),
      createdAt: z.iso.datetime(),
    })).min(1).max(200),
  }).parse(request.body)
  const cutoff = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000)
  const fresh = input.logs.filter((log) => new Date(log.createdAt) >= cutoff)
  const result = fresh.length ? await prisma.tenantSystemLog.createMany({
    data: fresh.map((log) => ({
      id: log.id,
      tenantId: tenant.id,
      level: log.level,
      category: log.category,
      message: sanitizeSystemLogText(log.message),
      details: log.details ? sanitizeSystemLogText(log.details) : null,
      createdAt: new Date(log.createdAt),
    })),
    skipDuplicates: true,
  }) : { count: 0 }
  await prisma.tenantSystemLog.deleteMany({ where: { tenantId: tenant.id, createdAt: { lt: cutoff } } })
  return { received: result.count }
})

app.post('/api/sync/push', async (request, reply) => {
  const context = await authenticatedTenant(request, reply)
  if (!context) return
  try {
    const input = pushSchema.parse(request.body)
    if (input.changes.some(change => change.entityType === 'AdminUser')) return entitlementDenied(reply, 'team_permissions')
    if (new Set(input.changes.map(change => change.id)).size !== input.changes.length) syncConflict('Duplicate event ID in batch.')
    await context.client.$transaction(async tx => {
      await tx.$queryRaw`SELECT 1 FROM pg_advisory_xact_lock(hashtext(${context.tenant.id}))`
      const settlements = new Set<string>()
      for (const change of input.changes) {
        await applyChange(tx, context.tenant.id, change, context.entitlements.features.kitchen === 'AVAILABLE', settlements, typeof request.headers['x-pix-change-token'] === 'string' ? request.headers['x-pix-change-token'] : undefined)
      }
      for (const orderId of settlements) {
        const order = await tx.order.findUnique({ where: { id: orderId } })
        const payments = await tx.payment.findMany({ where: { orderId }, take: 2 })
        if (order?.status !== 'PAID' || !order.closedAt || payments.length !== 1 ||
            payments[0].method !== order.paymentMethod || payments[0].amountCents !== order.totalCents) {
          syncConflict('Inconsistent checkout.')
        }
      }
      // Brubar Equipe: comissão da venda paga, na mesma transação e sob
      // o mesmo advisory lock. Só com o gate aberto (Premium + AVAILABLE,
      // ou FUTURE em homologação fora de produção); em produção com
      // FUTURE isto é no-op e o checkout nem toca nas tabelas Equipe.
      // SAVEPOINT por pedido: qualquer erro da comissão (inclusive
      // migration ainda não aplicada) reverte só a comissão, nunca a
      // venda. Atribuição por attendantName único — ver repositório.
      const equipeGate = equipeFeatureGate({
        planName: context.entitlements.planName,
        featureStatus: context.entitlements.features.brubar_equipe ?? null,
        subscriptionActive: hasActiveSubscription(context.tenant),
        nodeEnv: process.env.NODE_ENV,
        allowFutureFeature: equipeAllowFutureFromEnv(),
      })
      if (equipeGate.allowed) {
        for (const orderId of settlements) {
          const order = await tx.order.findUnique({ where: { id: orderId } })
          if (!order || order.status !== 'PAID' || !order.closedAt || !order.totalCents) continue
          await tx.$executeRawUnsafe('SAVEPOINT brubar_equipe_commission')
          try {
            await equipeRepository.applyCheckoutCommissionWithClient(
              tx as unknown as EquipePrismaClient,
              context.tenant.id,
              {
                id: order.id, attendantName: order.attendantName,
                totalCents: order.totalCents, closedAt: order.closedAt.toISOString(),
              },
              new Date().toISOString(),
            )
            await tx.$executeRawUnsafe('RELEASE SAVEPOINT brubar_equipe_commission')
          } catch (error) {
            await tx.$executeRawUnsafe('ROLLBACK TO SAVEPOINT brubar_equipe_commission')
            app.log.error(
              { tenantId: context.tenant.id, errorName: error instanceof Error ? error.name : 'UnknownError' },
              'Equipe checkout commission skipped; sale preserved',
            )
          }
        }
      }
    }, { timeout: 30000 })
    if (context.support) await recordCrmAudit(context.tenant.id, 'support-session.data-changed', { changeCount: input.changes.length, entities: [...new Set(input.changes.map((change) => change.entityType))] }, prisma, context.supportActorEmail ?? crmMasterEmail)
    return reply.send({ accepted: input.changes.length, acceptedIds: input.changes.map(change => change.id) })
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

const backupRoot = path.resolve(process.env.BACKUP_ROOT ?? 'backups')
const backupRetentionDays = Math.min(365, Math.max(7, Number(process.env.BACKUP_RETENTION_DAYS ?? '30') || 30))

function backupEncryptionKey() {
  const configured = process.env.BACKUP_ENCRYPTION_KEY ?? ''
  if (Buffer.byteLength(configured) < 32) throw new Error('Configure BACKUP_ENCRYPTION_KEY with at least 32 bytes.')
  return createHash('sha256').update(configured).digest()
}

function encryptBackupBuffer(buffer: Buffer) {
  const iv = randomBytes(12)
  const cipher = createCipheriv('aes-256-gcm', backupEncryptionKey(), iv)
  const ciphertext = Buffer.concat([cipher.update(buffer), cipher.final()])
  return Buffer.concat([Buffer.from('BRUBAR1'), iv, cipher.getAuthTag(), ciphertext])
}

async function writeEncryptedBackup(scope: 'administrative' | 'tenant', tenantId: string | null, payload: unknown) {
  const now = new Date()
  const runId = randomUUID()
  const directory = path.join(backupRoot, scope, tenantId ?? 'administrative')
  await mkdir(directory, { recursive: true })
  const buffer = encryptBackupBuffer(Buffer.from(JSON.stringify(payload, null, 2)))
  const artifactPath = path.join(directory, `${runId}.brubar-backup`)
  await writeFile(artifactPath, buffer)
  const artifactSha256 = createHash('sha256').update(buffer).digest('hex')
  const expiresAt = new Date(now.getTime() + backupRetentionDays * 24 * 60 * 60 * 1000)
  await prisma.backupRun.create({
    data: { id: runId, scope, tenantId, status: 'SUCCESS', storageLocation: artifactPath, encrypted: true, artifactSha256, sizeBytes: buffer.length, startedAt: now, completedAt: new Date(), expiresAt },
  })
  await recordCrmAudit(tenantId, 'backup.success', { scope, runId, artifactSha256, sizeBytes: buffer.length, expiresAt: expiresAt.toISOString() }, prisma, 'system')
  return { runId, artifactPath, sha256: artifactSha256, sizeBytes: buffer.length, expiresAt }
}

async function failBackupRun(scope: 'administrative' | 'tenant', tenantId: string | null, error: unknown) {
  const runId = randomUUID()
  const errorMessage = error instanceof Error ? error.message : 'Unknown backup failure'
  await prisma.backupRun.create({ data: { id: runId, scope, tenantId, status: 'FAILURE', encrypted: true, startedAt: new Date(), completedAt: new Date(), errorMessage } })
  await recordCrmAudit(tenantId, 'backup.failure', { scope, runId, errorMessage }, prisma, 'system')
  return { runId, errorMessage }
}

async function runAdministrativeBackup() {
  try {
    const payload = {
      format: 'brubar-administrative-backup-v1',
      createdAt: new Date().toISOString(),
      tenants: await prisma.tenant.findMany({ orderBy: { createdAt: 'asc' } }),
      plans: await prisma.subscriptionPlan.findMany({ orderBy: [{ sortOrder: 'asc' }] }),
      couponRedemptions: await prisma.commercialCoupon.findMany({ orderBy: { createdAt: 'desc' } }),
      tenantPayments: await prisma.tenantPayment.findMany({ orderBy: { paidAt: 'desc' } }),
      crmProfiles: await prisma.crmProfile.findMany({ orderBy: { createdAt: 'asc' } }),
      supportTickets: await prisma.supportTicket.findMany({ orderBy: { createdAt: 'desc' } }),
      auditLogs: await prisma.crmAuditLog.findMany({ orderBy: { createdAt: 'desc' }, take: 10000 }),
    }
    return await writeEncryptedBackup('administrative', null, payload)
  } catch (error) {
    return await failBackupRun('administrative', null, error)
  }
}

async function runTenantBackup(tenantId: string) {
  try {
    const tenant = await prisma.tenant.findUnique({ where: { id: tenantId } })
    if (!tenant || !tenant.encryptedDatabaseUrl) throw new Error('Tenant database is not linked.')
    await ensureTenantDatabaseMigrated(tenant.id, tenant.encryptedDatabaseUrl)
    const context = tenantDatabaseUrl(tenant.id, tenant.encryptedDatabaseUrl)
    try {
      const payload = {
        format: 'brubar-tenant-backup-v1',
        tenantId,
        createdAt: new Date().toISOString(),
        establishment: await context.client.establishment.findMany(),
        users: await context.client.adminUser.findMany(),
        tables: await context.client.venueTable.findMany(),
        products: await context.client.product.findMany(),
        orders: await context.client.order.findMany(),
        payments: await context.client.payment.findMany(),
        reviews: await context.client.review.findMany(),
        retentionPolicies: await context.client.retentionPolicy.findMany(),
        financialLedger: await context.client.financialLedger.findMany(),
      }
      return await writeEncryptedBackup('tenant', tenantId, payload)
    } finally {
      releaseTenantClient(tenant.id)
    }
  } catch (error) {
    return await failBackupRun('tenant', tenantId, error)
  }
}

async function runAllBackups() {
  const administrative = await runAdministrativeBackup()
  const tenants = await prisma.tenant.findMany({ where: { archivedAt: null, databaseStatus: 'ACTIVE', encryptedDatabaseUrl: { not: null } }, select: { id: true } })
  const tenantResults = []
  for (const tenant of tenants) tenantResults.push(await runTenantBackup(tenant.id))
  await applyBackupRetention()
  return { administrative, tenants: tenantResults }
}

async function applyBackupRetention() {
  let removed = 0
  if (!await stat(backupRoot).then(() => true).catch(() => false)) return 0
  const cutoff = Date.now() - backupRetentionDays * 24 * 60 * 60 * 1000
  for (const scope of ['tenant', 'administrative']) {
    const scopePath = path.join(backupRoot, scope)
    if (!await stat(scopePath).then(() => true).catch(() => false)) continue
    for (const entry of await readdir(scopePath)) {
      const folderPath = path.join(scopePath, entry)
      const folderInfo = await stat(folderPath).catch(() => undefined)
      if (!folderInfo?.isDirectory()) continue
      for (const file of await readdir(folderPath)) {
        const filePath = path.join(folderPath, file)
        const fileInfo = await stat(filePath).catch(() => undefined)
        if (fileInfo?.isFile() && fileInfo.mtimeMs < cutoff) {
          await unlink(filePath)
          removed++
        }
      }
    }
  }
  await prisma.backupRun.updateMany({ where: { expiresAt: { lt: new Date() } }, data: { status: 'EXPIRED' } })
  return removed
}

async function purgeExpiredRevokedSessions() {
  await prisma.revokedSession.deleteMany({ where: { expiresAt: { lte: new Date() } } })
}

async function runSubscriptionLifecycle() {
  const now = new Date()
  await prisma.$transaction(async (client) => {
    const expiredTrials = await client.tenant.updateMany({
      where: { archivedAt: null, subscriptionStatus: 'TRIAL', trialEndsAt: { lte: now } },
      data: { subscriptionStatus: 'PAST_DUE' },
    })
    const expiredActive = await client.tenant.updateMany({
      where: { archivedAt: null, subscriptionStatus: 'ACTIVE', nextDueAt: { lte: now } },
      data: { subscriptionStatus: 'PAST_DUE' },
    })
    const graceCutoff = new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000)
    const overdueSuspended = await client.tenant.updateMany({
      where: buildOverdueSuspensionFilter(graceCutoff),
      data: { subscriptionStatus: 'SUSPENDED', authVersion: { increment: 1 } },
    })
    if (expiredTrials.count || expiredActive.count || overdueSuspended.count) {
      await recordCrmAudit(null, 'subscription.lifecycle-overdue', {
        expiredTrials: expiredTrials.count,
        expiredActive: expiredActive.count,
        overdueSuspended: overdueSuspended.count,
      }, client, 'system')
    }
  })
}

const port = Number(process.env.PORT ?? 8787)
const host = process.env.NODE_ENV === 'production' ? '0.0.0.0' : '127.0.0.1'
await app.listen({ port, host })
if (!maintenance) {
  const historyRetentionTimer = setInterval(() => {
    void runTenantHistoryRetention().catch((error: unknown) => app.log.error({ errorName: error instanceof Error ? error.name : 'UnknownError' }, 'Scheduled history retention failed'))
  }, 24 * 60 * 60 * 1000)
  historyRetentionTimer.unref()
  const backupTimer = setInterval(() => {
    if (process.env.BACKUP_ENABLED !== 'true') return
    void runAllBackups().catch((error: unknown) => app.log.error({ errorName: error instanceof Error ? error.message : 'UnknownError' }, 'Scheduled backup run failed'))
  }, 24 * 60 * 60 * 1000)
  backupTimer.unref()
  const subscriptionLifecycleTimer = setInterval(() => {
    void runSubscriptionLifecycle().catch((error: unknown) => app.log.error({ errorName: error instanceof Error ? error.name : 'UnknownError' }, 'Subscription lifecycle update failed'))
  }, 60 * 60 * 1000)
  subscriptionLifecycleTimer.unref()
  const revokedSessionCleanupTimer = setInterval(() => {
    void purgeExpiredRevokedSessions().catch((error: unknown) => app.log.error({ errorName: error instanceof Error ? error.name : 'UnknownError' }, 'Revoked-session cleanup failed'))
  }, 60 * 60 * 1000)
  revokedSessionCleanupTimer.unref()
  void runTenantHistoryRetention().catch((error: unknown) => app.log.error({ errorName: error instanceof Error ? error.name : 'UnknownError' }, 'Startup history retention failed'))
  void runSubscriptionLifecycle().catch((error: unknown) => app.log.error({ errorName: error instanceof Error ? error.name : 'UnknownError' }, 'Startup subscription lifecycle update failed'))
  if (process.env.BACKUP_ENABLED === 'true') void runAllBackups().catch((error: unknown) => app.log.error({ errorName: error instanceof Error ? error.message : 'UnknownError' }, 'Startup backup run failed'))

  async function shutdown() {
    clearInterval(tenantClientReaper)
    clearInterval(historyRetentionTimer)
    clearInterval(subscriptionLifecycleTimer)
    clearInterval(backupTimer)
    clearInterval(revokedSessionCleanupTimer)
    await app.close()
    await Promise.all([...tenantClients.values()].map(({ client }) => client.$disconnect()))
    await prisma.$disconnect()
  }

  process.on('SIGTERM', () => { void shutdown() })
  process.on('SIGINT', () => { void shutdown() })
}
