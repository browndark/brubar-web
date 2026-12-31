import { activateTenantLocalDatabase, deactivateTenantLocalDatabase, db, type SyncQueueItem } from './db'
import { classifySyncHttpStatus, getSyncRetryDelay, isDeterministicSyncStatus, nextSyncBatch, parseSyncCursor, serializeSyncCursor, shouldApplyRemoteChange, syncPushUnits, type SyncHttpFailure } from './sync-utils'

import { apiUrl } from './api-url'
const accessTokenKey = 'brubar-access-token'
const tenantIdKey = 'brubar-tenant-id'
const publicSlugKey = 'brubar-public-slug'
const restrictedAccountKey = 'brubar-subscription-restricted'
const entitlementsCacheKey = 'brubar-cached-entitlements'
let tenantCsrfToken = ''
let sessionExpiredNotified = false

export function cacheEntitlements(entitlements: unknown) {
  localStorage.setItem(entitlementsCacheKey, JSON.stringify(entitlements))
}

export function getCachedEntitlements() {
  try {
    const value = localStorage.getItem(entitlementsCacheKey)
    return value ? JSON.parse(value) as { maxUsers: number; currentUsers: number; features: Record<string, 'AVAILABLE' | 'FUTURE' | 'DISABLED'>; premiumFeatures: string[] } : undefined
  } catch {
    localStorage.removeItem(entitlementsCacheKey)
    return undefined
  }
}

export function setTenantSessionCsrf(token: string) {
  tenantCsrfToken = token
  if (token) sessionExpiredNotified = false
}

/** Disparado quando o servidor recusa a sessão (401): o painel pede novo
 * login sem apagar os dados locais nem a fila de sincronização. */
export const TENANT_SESSION_EXPIRED_EVENT = 'brubar-tenant-session-expired'

export class TenantSessionExpiredError extends Error {
  readonly httpStatus = 401
  constructor(message = 'Sua sessão expirou. Entre novamente.') {
    super(message)
    this.name = 'TenantSessionExpiredError'
  }
}

function noteTenantSessionExpired() {
  if (sessionExpiredNotified) return
  sessionExpiredNotified = true
  tenantCsrfToken = ''
  sessionStorage.removeItem(accessTokenKey)
  if (typeof window !== 'undefined') window.dispatchEvent(new Event(TENANT_SESSION_EXPIRED_EVENT))
}

/** Depois de entrar de novo, a fila bloqueada por 401/403 volta a tentar
 * na hora, sem esperar o backoff acumulado enquanto a sessão estava morta. */
async function releaseAuthBlockedQueue() {
  await db.syncQueue
    .filter((item) => !item.syncedAt && item.status === 'BLOCKED' && (item.httpStatus === 401 || item.httpStatus === 403))
    .modify((item) => {
      item.status = 'PENDING'
      item.attempts = 0
      delete item.nextRetryAt
      delete item.httpStatus
      delete item.lastError
    })
}

/** CSRF da sessão da loja, para mutações bootstrap do Brubar Equipe. */
export async function getTenantCsrfToken(): Promise<string | undefined> {
  await ensureTenantCsrfToken()
  return tenantCsrfToken || undefined
}

async function ensureTenantCsrfToken() {
  if (tenantCsrfToken) return
  if (!apiUrl) return
  // Manda também o token reserva: sem ele, cookie vencido/ausente gera 401
  // mesmo com sessão válida no sessionStorage.
  const fallbackToken = sessionStorage.getItem(accessTokenKey)
  const response = await fetch(`${apiUrl}/api/auth/session`, {
    credentials: 'include',
    headers: fallbackToken ? { authorization: `Bearer ${fallbackToken}` } : undefined,
  })
  if (response.status === 401) {
    noteTenantSessionExpired()
    throw new TenantSessionExpiredError()
  }
  if (!response.ok) return
  const data = await response.json() as { csrfToken?: string }
  tenantCsrfToken = data.csrfToken ?? ''
}

export function isSyncConfigured() { return Boolean(apiUrl) }
export function hasTenantSession() { return Boolean(localStorage.getItem(tenantIdKey)) }
export function hasRestrictedSubscription() { return localStorage.getItem(restrictedAccountKey) === 'true' }
export async function tenantAccountRequest<T>(path: string, init?: RequestInit): Promise<T> {
  if (!apiUrl) throw new Error('Acesse sua conta para consultar os dados da assinatura.')
  await ensureTenantCsrfToken()
  const headers = new Headers(init?.headers)
  if (tenantCsrfToken) headers.set('x-csrf-token', tenantCsrfToken)
  const fallbackToken = sessionStorage.getItem(accessTokenKey)
  if (fallbackToken) headers.set('authorization', `Bearer ${fallbackToken}`)
  if (init?.body === undefined || init.body === null) headers.delete('content-type')
  else if (!headers.has('content-type')) headers.set('content-type', 'application/json')
  const response = await fetch(`${apiUrl}${path}`, {
    ...init,
    headers,
    credentials: 'include',
  })
  const data = await response.json() as T & { error?: string }
  if (response.status === 401 && /sessão (expirou|foi encerrada)/i.test(data.error ?? '')) {
    // 401 de sessão pede novo login; 401 de senha errada (ex.: Pix) não.
    noteTenantSessionExpired()
    throw new TenantSessionExpiredError(data.error)
  }
  if (!response.ok) throw new Error(data.error ?? `Falha na API (${response.status}).`)
  return data
}
export async function logoutTenant() {
  if (apiUrl && hasTenantSession()) {
    try {
      await fetch(`${apiUrl}/api/auth/logout`, {
        method: 'POST',
        headers: tenantCsrfToken ? { 'x-csrf-token': tenantCsrfToken } : undefined,
        credentials: 'include',
      })
    } catch {
      // The local session is always cleared; the server may not be reachable.
    }
  }
  localStorage.removeItem(accessTokenKey)
  sessionStorage.removeItem(accessTokenKey)
  localStorage.removeItem(tenantIdKey)
  localStorage.removeItem(publicSlugKey)
  localStorage.removeItem(restrictedAccountKey)
  localStorage.removeItem('brubar-support-mode')
  localStorage.removeItem('brubar-authenticated-user')
  localStorage.removeItem('brubar-app-entered')
  await deactivateTenantLocalDatabase()
  tenantCsrfToken = ''
  window.dispatchEvent(new Event('brubar-tenant-session'))
}

export type TenantMfaChallenge = { mfaRequired: true; mfaSetupRequired: boolean; mfaToken: string; mfaSecret?: string }
export type TenantPasswordChangeChallenge = { passwordChangeRequired: true; passwordChangeToken: string }

export async function authenticateTenant(email: string, password: string): Promise<{ user: { id: string; establishmentId: string; name: string; email: string; role: 'ADMIN'; createdAt: string }; databaseSwitched: boolean; publicSlug: string; subscriptionActive: boolean } | TenantMfaChallenge | TenantPasswordChangeChallenge> {
  if (!apiUrl) throw new Error('A API online não está configurada.')
  const response = await fetch(`${apiUrl}/api/auth/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email, password }),
    credentials: 'include',
  })
  const data = await response.json() as { error?: string; token?: string; csrfToken?: string; tenantId?: string; publicSlug?: string; subscriptionActive?: boolean; mfaRequired?: boolean; mfaSetupRequired?: boolean; mfaToken?: string; mfaSetupToken?: string; mfaSecret?: string; passwordChangeRequired?: boolean; passwordChangeToken?: string; user?: { id: string; establishmentId: string; name: string; email: string; role: 'ADMIN'; createdAt: string } }
  if (response.ok && data.passwordChangeRequired && data.passwordChangeToken) return { passwordChangeRequired: true, passwordChangeToken: data.passwordChangeToken }
  const mfaToken = data.mfaSetupRequired ? data.mfaSetupToken : data.mfaToken
  if (response.ok && (data.mfaRequired || data.mfaSetupRequired) && mfaToken) return { mfaRequired: true, mfaSetupRequired: Boolean(data.mfaSetupRequired), mfaToken, mfaSecret: data.mfaSecret }
  if (!response.ok || !data.tenantId || !data.publicSlug || typeof data.subscriptionActive !== 'boolean' || !data.user) throw new Error(data.error ?? `Login failed: ${response.status}`)
  const databaseSwitched = await activateTenantLocalDatabase(data.tenantId)
  await releaseAuthBlockedQueue()
  tenantCsrfToken = data.csrfToken ?? ''
  if (data.token) sessionStorage.setItem(accessTokenKey, data.token)
  localStorage.setItem(tenantIdKey, data.tenantId)
  localStorage.setItem(publicSlugKey, data.publicSlug)
  localStorage.setItem(restrictedAccountKey, String(!data.subscriptionActive))
  window.dispatchEvent(new Event('brubar-tenant-session'))
  return { user: data.user, databaseSwitched, publicSlug: data.publicSlug, subscriptionActive: data.subscriptionActive }
}

export async function confirmTenantMfa(mfaToken: string, code: string, setup: boolean, mfaSecret = '') {
  if (!apiUrl) throw new Error('A API online não está configurada.')
  const response = await fetch(`${apiUrl}${setup ? '/api/auth/mfa/setup-confirm' : '/api/auth/mfa/verify'}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    credentials: 'include',
    body: JSON.stringify(setup ? { mfaSetupToken: mfaToken, mfaSecret, code } : { mfaToken, code }),
  })
  const data = await response.json() as { error?: string; token?: string; csrfToken?: string; tenantId?: string; publicSlug?: string; subscriptionActive?: boolean; recoveryCodes?: string[]; user?: { id: string; establishmentId: string; name: string; email: string; role: 'ADMIN'; createdAt: string } }
  if (!response.ok || !data.tenantId || !data.publicSlug || typeof data.subscriptionActive !== 'boolean' || !data.user) throw new Error(data.error ?? 'Não foi possível confirmar o MFA.')
  const databaseSwitched = await activateTenantLocalDatabase(data.tenantId)
  await releaseAuthBlockedQueue()
  tenantCsrfToken = data.csrfToken ?? ''
  if (data.token) sessionStorage.setItem(accessTokenKey, data.token)
  localStorage.setItem(tenantIdKey, data.tenantId)
  localStorage.setItem(publicSlugKey, data.publicSlug)
  localStorage.setItem(restrictedAccountKey, String(!data.subscriptionActive))
  window.dispatchEvent(new Event('brubar-tenant-session'))
  return { user: data.user, databaseSwitched, publicSlug: data.publicSlug, subscriptionActive: data.subscriptionActive, recoveryCodes: data.recoveryCodes }
}

export async function requestPasswordReset(email: string) {
  if (!apiUrl) throw new Error('A API online não está configurada.')
  const response = await fetch(`${apiUrl}/api/auth/password-reset-request`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    credentials: 'include',
    body: JSON.stringify({ email }),
  })
  const data = await response.json().catch(() => ({})) as { error?: string }
  if (!response.ok) throw new Error(data.error ?? 'Não foi possível enviar a solicitação agora.')
}

export async function changeTemporaryPassword(token: string, password: string) {
  if (!apiUrl) throw new Error('A API online não está configurada.')
  const response = await fetch(`${apiUrl}/api/auth/change-temporary-password`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    credentials: 'include',
    body: JSON.stringify({ token, password }),
  })
  const data = await response.json().catch(() => ({})) as { error?: string }
  if (!response.ok) throw new Error(data.error ?? 'Não foi possível redefinir a senha.')
}

export { classifySyncHttpStatus, type SyncHttpFailure }

async function markSyncFailure(items: SyncQueueItem[], cause: unknown, httpStatus?: number) {
  await db.transaction('rw', db.syncQueue, async () => {
    for (const item of items) {
      const attempts = item.attempts + 1
      const delayMs = getSyncRetryDelay(attempts)
      await db.syncQueue.update(item.id, {
        attempts,
        nextRetryAt: new Date(Date.now() + delayMs).toISOString(),
        lastError: cause instanceof Error ? cause.message : 'Falha desconhecida ao sincronizar.',
        httpStatus,
        status: httpStatus ? (classifySyncHttpStatus(httpStatus) === 'CONFLICT' ? 'CONFLICT' : classifySyncHttpStatus(httpStatus) === 'BLOCKED' || classifySyncHttpStatus(httpStatus) === 'AUTH' ? 'BLOCKED' : 'FAILED') : 'FAILED',
      })
    }
  })
}

export async function getPendingSyncCount() {
  return db.syncQueue.filter((item) => !item.syncedAt).count()
}

export async function getSyncHealth() {
  const pending = await db.syncQueue.filter((item) => !item.syncedAt).count()
  const conflicts = await db.syncConflicts.filter((item) => !item.resolvedAt).count()
  const blocked = await db.syncQueue.filter((item) => !item.syncedAt && item.status === 'BLOCKED').count()
  const failed = await db.syncQueue.filter((item) => !item.syncedAt && item.status === 'FAILED').count()
  return { pending, conflicts, blocked, failed }
}

async function pushPending() {
  if (!apiUrl || !hasTenantSession()) return
  const now = Date.now()
  await db.syncQueue.where('entityType').equals('AdminUser').filter(item => !item.syncedAt && item.status !== 'BLOCKED')
    .modify({ status: 'BLOCKED', lastError: 'Conta local. Use a gestao de contas.' })
  const pending = await db.syncQueue.orderBy('createdAt').filter(item => !item.syncedAt && item.entityType !== 'AdminUser').limit(501).toArray()
  const orderedPending = nextSyncBatch(pending, now)
  if (!orderedPending.length) return
  const headers = new Headers({ 'content-type': 'application/json' })
  const sendBatch = async (items: SyncQueueItem[]) => {
    const response = await fetch(`${apiUrl}/api/sync/push`, { method: 'POST', headers, credentials: 'include', body: JSON.stringify({ changes: items }) })
    if (!response.ok) return response.status
    const result = await response.json() as { accepted?: number; acceptedIds?: string[] }
    if (result.accepted !== items.length || !Array.isArray(result.acceptedIds) ||
        result.acceptedIds.length !== items.length || items.some((item, index) => result.acceptedIds?.[index] !== item.id)) throw new Error('Sync push acknowledgement did not match the submitted changes.')
    await db.transaction('rw', db.syncQueue, async () => { await db.syncQueue.bulkDelete(items.map((item) => item.id)) })
    return 0
  }
  let status: number
  try {
    // O CSRF é buscado dentro do try: se a API estiver fora do ar, o
    // "Failed to fetch" daqui também registra tentativa e backoff na fila,
    // em vez de estourar antes e a fila nunca sair do PENDING.
    await ensureTenantCsrfToken()
    if (tenantCsrfToken) headers.set('x-csrf-token', tenantCsrfToken)
    const fallbackToken = sessionStorage.getItem(accessTokenKey)
    if (fallbackToken) headers.set('authorization', `Bearer ${fallbackToken}`)
    const pixChangeToken = sessionStorage.getItem('brubar-pix-change-token')
    if (pixChangeToken) headers.set('x-pix-change-token', pixChangeToken)
    status = await sendBatch(orderedPending)
  } catch (cause) {
    // Ack divergente não é falha do item: ele continua pendente para a
    // próxima tentativa imediata, sem backoff.
    if (!(cause instanceof Error && cause.message.includes('acknowledgement'))) {
      await markSyncFailure(orderedPending, cause, cause instanceof TenantSessionExpiredError ? 401 : undefined)
    }
    throw cause
  }
  if (!status) return
  if (status === 401) {
    const cause = new TenantSessionExpiredError()
    await markSyncFailure(orderedPending, cause, 401)
    noteTenantSessionExpired()
    throw cause
  }
  // Erro determinístico num lote: o servidor fez rollback de tudo, mas só um
  // item (ou grupo de checkout) é o culpado. Reenviar por unidade drena os
  // bons e marca só o problemático, em vez de travar a fila inteira atrás
  // dele a cada ciclo. 5xx continua retry do lote (falha transitória).
  if (orderedPending.length > 1 && isDeterministicSyncStatus(status)) {
    let firstFailure: Error | undefined
    for (const unit of syncPushUnits(orderedPending)) {
      let unitStatus: number
      try {
        unitStatus = await sendBatch(unit)
      } catch (cause) {
        if (!(cause instanceof Error && cause.message.includes('acknowledgement'))) {
          await markSyncFailure(unit, cause, cause instanceof TenantSessionExpiredError ? 401 : undefined)
        }
        throw cause
      }
      if (unitStatus === 401) {
        const cause = new TenantSessionExpiredError()
        await markSyncFailure(unit, cause, 401)
        noteTenantSessionExpired()
        throw cause
      }
      if (unitStatus) {
        const cause = new Error(`Sync push failed: ${unitStatus}`)
        await markSyncFailure(unit, cause, unitStatus)
        firstFailure ??= cause
      }
    }
    if (firstFailure) throw firstFailure
    return
  }
  const cause = new Error(`Sync push failed: ${status}`)
  await markSyncFailure(orderedPending, cause, status)
  throw cause
}

async function applyRemoteChange(change: SyncQueueItem & { createdAt: string; payload: unknown }) {
  const payload = typeof change.payload === 'string' ? JSON.parse(change.payload) as Record<string, unknown> : change.payload as Record<string, unknown>
  const queue = await db.syncQueue.toArray()
  if (!shouldApplyRemoteChange(queue, change.entityType, change.entityId)) {
    const pending = queue.find((item) => !item.syncedAt && item.entityType === change.entityType && item.entityId === change.entityId)
    if (pending) {
      await db.syncConflicts.put({
        id: crypto.randomUUID(),
        entityType: change.entityType,
        entityId: change.entityId,
        localPayload: pending.payload,
        remotePayload: typeof change.payload === 'string' ? change.payload : JSON.stringify(change.payload),
        createdAt: new Date().toISOString(),
      })
      await db.syncQueue.update(pending.id, { status: 'CONFLICT', lastError: 'Conflito detectado com uma alteração remota. Operação mantida localmente.', httpStatus: 409 })
    }
    return
  }
  if (change.entityType === 'Establishment') {
    if (change.operation !== 'DELETE') await db.settings.put(payload as never)
  }
  if (change.entityType === 'AdminUser') {
    if (change.operation === 'DELETE') await db.users.delete(change.entityId)
    else await db.users.put(payload as never)
  }
  if (change.entityType === 'VenueTable') { if (change.operation === 'DELETE') await db.venueTables.delete(change.entityId); else await db.venueTables.put(payload as never) }
  if (change.entityType === 'Product') { if (change.operation === 'DELETE') await db.products.delete(change.entityId); else await db.products.put(payload as never) }
  if (change.entityType === 'Order') {
    if (change.operation === 'DELETE') {
      const order = await db.orders.get(change.entityId)
      if (order) await db.orders.update(change.entityId, { status: 'CANCELED', productionStatus: 'CANCELED', attendantName: 'Cliente anonimizado', items: [] })
    } else await db.orders.put(payload as never)
  }
  if (change.entityType === 'Payment') { if (change.operation !== 'DELETE') await db.payments.put(payload as never) }
  if (change.entityType === 'Review') { if (change.operation === 'DELETE') await db.reviews.delete(change.entityId); else await db.reviews.put(payload as never) }
  if (change.entityType === 'RetentionPolicy') { if (change.operation !== 'DELETE') await db.retentionPolicies.put(payload as never) }
  if (change.entityType === 'FinancialLedger') { if (change.operation !== 'DELETE') await db.financialLedger.put(payload as never) }
}

async function pullRemote() {
  const tenantId = localStorage.getItem(tenantIdKey)
  if (!apiUrl || !tenantId) return
  const lastPullKey = `brubar-last-pull-${tenantId}`
  let cursor = parseSyncCursor(localStorage.getItem(lastPullKey))
  while (true) {
    const query = new URLSearchParams()
    if (cursor) {
      query.set('since', cursor.createdAt)
      query.set('sinceId', cursor.id)
    }
    const queryString = query.toString()
    const fallbackToken = sessionStorage.getItem(accessTokenKey)
    const headers = fallbackToken ? { authorization: `Bearer ${fallbackToken}` } : undefined
    const response = await fetch(`${apiUrl}/api/sync/pull${queryString ? `?${queryString}` : ''}`, { headers, credentials: 'include' })
    if (response.status === 401) {
      noteTenantSessionExpired()
      throw new TenantSessionExpiredError()
    }
    if (!response.ok) throw new Error(`Sync pull failed: ${response.status}`)
    const data = await response.json() as { changes: Array<SyncQueueItem & { createdAt: string }> }
    for (const change of data.changes) await applyRemoteChange(change)
    if (!data.changes.length) break
    const lastChange = data.changes[data.changes.length - 1]
    cursor = { createdAt: lastChange.createdAt, id: lastChange.id }
    localStorage.setItem(lastPullKey, serializeSyncCursor(cursor))
    if (data.changes.length < 500) break
  }
}

async function synchronizeOnce() {
  if (!apiUrl || !navigator.onLine || !hasTenantSession()) return
  await pushPending()
  await pullRemote()
}

let syncInFlight: Promise<void> | undefined
let syncRequestedAgain = false

export function synchronize() {
  if (syncInFlight) {
    syncRequestedAgain = true
    return syncInFlight
  }
  const current = (async () => {
    do {
      syncRequestedAgain = false
      await synchronizeOnce()
    } while (syncRequestedAgain)
  })().finally(() => {
    if (syncInFlight === current) syncInFlight = undefined
  })
  syncInFlight = current
  return current
}
