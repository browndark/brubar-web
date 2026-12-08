import { activateTenantLocalDatabase, db, type SyncQueueItem } from './db'
import { orderSyncChanges, parseSyncCursor, serializeSyncCursor } from './sync-utils'

const apiUrl = ((import.meta.env.VITE_API_URL as string | undefined) || (import.meta.env.DEV ? 'http://localhost:8787' : '')).replace(/\/$/, '')
const accessTokenKey = 'brubar-access-token'
const tenantIdKey = 'brubar-tenant-id'

export function isSyncConfigured() { return Boolean(apiUrl) }
export function hasTenantSession() { return Boolean(localStorage.getItem(accessTokenKey) && localStorage.getItem(tenantIdKey)) }

export async function authenticateTenant(email: string, password: string) {
  if (!apiUrl) throw new Error('A API online não está configurada.')
  const response = await fetch(`${apiUrl}/api/auth/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email, password }),
  })
  const data = await response.json() as { error?: string; token?: string; tenantId?: string; user?: { id: string; establishmentId: string; name: string; email: string; role: 'ADMIN'; createdAt: string } }
  if (!response.ok || !data.token || !data.tenantId || !data.user) throw new Error(data.error ?? `Login failed: ${response.status}`)
  const databaseSwitched = await activateTenantLocalDatabase(data.tenantId)
  localStorage.setItem(accessTokenKey, data.token)
  localStorage.setItem(tenantIdKey, data.tenantId)
  return { user: data.user, databaseSwitched }
}

async function pushPending() {
  const token = localStorage.getItem(accessTokenKey)
  if (!apiUrl || !token) return
  const pending = await db.syncQueue.orderBy('createdAt').filter((item) => !item.syncedAt).limit(500).toArray()
  if (!pending.length) return
  const orderedPending = orderSyncChanges(pending)
  const response = await fetch(`${apiUrl}/api/sync/push`, { method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: JSON.stringify({ changes: orderedPending }) })
  if (!response.ok) throw new Error(`Sync push failed: ${response.status}`)
  const result = await response.json() as { accepted?: number }
  if (result.accepted !== orderedPending.length) throw new Error('Sync push acknowledgement did not match the submitted changes.')
  await db.transaction('rw', db.syncQueue, async () => { await db.syncQueue.bulkDelete(orderedPending.map((item) => item.id)) })
}

async function applyRemoteChange(change: SyncQueueItem & { createdAt: string; payload: unknown }) {
  const payload = typeof change.payload === 'string' ? JSON.parse(change.payload) as Record<string, unknown> : change.payload as Record<string, unknown>
  if (change.entityType === 'Establishment') {
    if (change.operation !== 'DELETE') await db.settings.put(payload as never)
  }
  if (change.entityType === 'AdminUser') {
    if (change.operation === 'DELETE') await db.users.delete(change.entityId)
    else await db.users.put(payload as never)
  }
  if (change.entityType === 'VenueTable') { if (change.operation === 'DELETE') await db.venueTables.delete(change.entityId); else await db.venueTables.put(payload as never) }
  if (change.entityType === 'Product') { if (change.operation === 'DELETE') await db.products.delete(change.entityId); else await db.products.put(payload as never) }
  if (change.entityType === 'Order') { if (change.operation === 'DELETE') await db.orders.delete(change.entityId); else await db.orders.put(payload as never) }
  if (change.entityType === 'Payment') { if (change.operation === 'DELETE') await db.payments.delete(change.entityId); else await db.payments.put(payload as never) }
  if (change.entityType === 'Review') { if (change.operation === 'DELETE') await db.reviews.delete(change.entityId); else await db.reviews.put(payload as never) }
}

async function pullRemote() {
  const token = localStorage.getItem(accessTokenKey)
  const tenantId = localStorage.getItem(tenantIdKey)
  if (!apiUrl || !token || !tenantId) return
  const lastPullKey = `brubar-last-pull-${tenantId}`
  let cursor = parseSyncCursor(localStorage.getItem(lastPullKey))
  while (true) {
    const query = new URLSearchParams()
    if (cursor) {
      query.set('since', cursor.createdAt)
      query.set('sinceId', cursor.id)
    }
    const queryString = query.toString()
    const response = await fetch(`${apiUrl}/api/sync/pull${queryString ? `?${queryString}` : ''}`, { headers: { authorization: `Bearer ${token}` } })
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

export function synchronize() {
  if (syncInFlight) return syncInFlight
  const current = synchronizeOnce().finally(() => {
    if (syncInFlight === current) syncInFlight = undefined
  })
  syncInFlight = current
  return current
}
