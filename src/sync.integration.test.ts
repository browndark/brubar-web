import 'fake-indexeddb/auto'
import { beforeAll, afterAll, describe, expect, it, vi } from 'vitest'

function memoryStorage() {
  const values = new Map<string, string>()
  return {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => { values.set(key, String(value)) },
    removeItem: (key: string) => { values.delete(key) },
    clear: () => { values.clear() },
  }
}

let database: typeof import('./db')
let sync: typeof import('./sync')
const connectivity = { onLine: false }

beforeAll(async () => {
  vi.stubGlobal('localStorage', memoryStorage())
  vi.stubGlobal('sessionStorage', memoryStorage())
  vi.stubGlobal('navigator', connectivity)
  vi.stubGlobal('window', new EventTarget())
  database = await import('./db')
  sync = await import('./sync')
})

afterAll(() => {
  database.db.close()
  vi.unstubAllGlobals()
})

describe('authentication and offline integration', () => {
  it('accepts the server setup token for first-time MFA enrollment', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(Response.json({ mfaSetupRequired: true, mfaSetupToken: 'setup-challenge', mfaSecret: 'TESTSECRET' })))
    await expect(sync.authenticateTenant('user@example.test', 'valid')).resolves.toMatchObject({ mfaRequired: true, mfaSetupRequired: true, mfaToken: 'setup-challenge' })
    expect(sync.hasTenantSession()).toBe(false)
  })

  it('does not open a tenant session on invalid credentials or before MFA', async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(Response.json({ error: 'Invalid credentials' }, { status: 401 }))
      .mockResolvedValueOnce(Response.json({ mfaRequired: true, mfaToken: 'challenge' }))
      .mockResolvedValueOnce(Response.json({ error: 'Invalid code' }, { status: 401 }))
    vi.stubGlobal('fetch', fetchMock)
    await expect(sync.authenticateTenant('user@example.test', 'wrong')).rejects.toThrow('Invalid credentials')
    await expect(sync.authenticateTenant('user@example.test', 'valid')).resolves.toMatchObject({ mfaRequired: true, mfaToken: 'challenge' })
    await expect(sync.confirmTenantMfa('challenge', '000000', false)).rejects.toThrow('Invalid code')
    expect(sync.hasTenantSession()).toBe(false)
    expect(fetchMock.mock.calls[2][0]).toContain('/api/auth/mfa/verify')
  })

  it('retains offline changes after a failed push and removes them only after acknowledgement', async () => {
    await database.activateTenantLocalDatabase('qa-tenant-a', false)
    sync.setTenantSessionCsrf('test-csrf')
    await database.enqueueSync('Product', 'product-a', 'CREATE', { id: 'product-a', name: 'Cafe' })
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)
    connectivity.onLine = false
    await sync.synchronize()
    expect(fetchMock).not.toHaveBeenCalled()
    expect(await sync.getPendingSyncCount()).toBe(1)

    connectivity.onLine = true
    fetchMock.mockResolvedValueOnce(Response.json({ error: 'unavailable' }, { status: 503 }))
    await expect(sync.synchronize()).rejects.toThrow('503')
    const pending = await database.db.syncQueue.toArray()
    expect(pending).toHaveLength(1)
    expect(pending[0]).toMatchObject({ status: 'FAILED', attempts: 1, httpStatus: 503 })
    await database.db.syncQueue.update(pending[0].id, { nextRetryAt: undefined })

    fetchMock.mockResolvedValueOnce(Response.json({ accepted: 1, acceptedIds: ['wrong'] }))
    await expect(sync.synchronize()).rejects.toThrow('acknowledgement')
    expect(await sync.getPendingSyncCount()).toBe(1)
    fetchMock.mockClear()
    fetchMock.mockResolvedValueOnce(Response.json({ accepted: 1, acceptedIds: [pending[0].id] }))
      .mockResolvedValueOnce(Response.json({ changes: [] }))
    await sync.synchronize()
    expect(await sync.getPendingSyncCount()).toBe(0)
    expect(fetchMock.mock.calls[0][0]).toContain('/api/sync/push')
    expect(fetchMock.mock.calls[1][0]).toContain('/api/sync/pull')
  })

  it('keeps tenant IndexedDB data separate when switching accounts', async () => {
    const product = { id: 'product-a', section: 'DRINK' as const, category: 'Cafe', name: 'Cafe', description: '', priceCents: 500, favorite: false, active: true, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() }
    await database.db.products.put(product)
    await database.activateTenantLocalDatabase('qa-tenant-b', false)
    expect(await database.db.products.get(product.id)).toBeUndefined()
    await database.activateTenantLocalDatabase('qa-tenant-a', false)
    expect(await database.db.products.get(product.id)).toEqual(product)
  })

  it('creates a tenant session only after a successful MFA response', async () => {
    const user = { id: 'mfa-user', establishmentId: 'establishment', name: 'Usuario', email: 'user@example.test', role: 'ADMIN', createdAt: '2026-01-01T00:00:00.000Z' }
    const fetchMock = vi.fn().mockResolvedValue(Response.json({ tenantId: 'qa-tenant-mfa', publicSlug: 'qa-mfa', subscriptionActive: true, user, csrfToken: 'csrf-test' }))
    vi.stubGlobal('fetch', fetchMock)
    await expect(sync.confirmTenantMfa('challenge', '123456', false)).resolves.toMatchObject({ user, subscriptionActive: true })
    expect(fetchMock.mock.calls[0][1].body).toBe(JSON.stringify({ mfaToken: 'challenge', code: '123456' }))
    expect(localStorage.getItem('brubar-tenant-id')).toBe('qa-tenant-mfa')
    expect(database.db.name).toBe('brubar-local-qa-tenant-mfa')
  })

  it('401 no push preserva a fila bloqueada, limpa o token vencido e pede novo login', async () => {
    await database.activateTenantLocalDatabase('qa-tenant-401', false)
    localStorage.setItem('brubar-tenant-id', 'qa-tenant-401')
    sessionStorage.setItem('brubar-access-token', 'stale-token')
    sync.setTenantSessionCsrf('test-csrf')
    connectivity.onLine = true
    await database.enqueueSync('Product', 'product-401', 'CREATE', { id: 'product-401', name: 'Cafe' })
    let expiredEvents = 0
    const onExpired = () => { expiredEvents += 1 }
    window.addEventListener('brubar-tenant-session-expired', onExpired)
    try {
      vi.stubGlobal('fetch', vi.fn().mockResolvedValue(Response.json({ error: 'Sua sessão expirou. Entre novamente.' }, { status: 401 })))
      await expect(sync.synchronize()).rejects.toThrow('sessão expirou')
    } finally {
      window.removeEventListener('brubar-tenant-session-expired', onExpired)
    }
    expect(expiredEvents).toBe(1)
    expect(sessionStorage.getItem('brubar-access-token')).toBeNull()
    const pending = await database.db.syncQueue.toArray()
    expect(pending).toHaveLength(1)
    expect(pending[0]).toMatchObject({ status: 'BLOCKED', httpStatus: 401 })
    // Dados locais não são apagados: o produto continua no aparelho.
    expect(await sync.getPendingSyncCount()).toBe(1)
  })

  it('novo login libera a fila bloqueada por 401 sem esperar o backoff', async () => {
    const [blocked] = await database.db.syncQueue.toArray()
    await database.db.syncQueue.update(blocked.id, { nextRetryAt: new Date(Date.now() + 10 * 60 * 1000).toISOString() })
    const user = { id: 'user-401', establishmentId: 'establishment', name: 'Usuario', email: 'user@example.test', role: 'ADMIN', createdAt: '2026-01-01T00:00:00.000Z' }
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(Response.json({ tenantId: 'qa-tenant-401', publicSlug: 'qa-401', subscriptionActive: true, user, csrfToken: 'csrf-new', token: 'new-token' }))
      .mockResolvedValueOnce(Response.json({ accepted: 1, acceptedIds: [blocked.id] }))
      .mockResolvedValueOnce(Response.json({ changes: [] }))
    vi.stubGlobal('fetch', fetchMock)
    await sync.authenticateTenant('user@example.test', 'valid')
    const [released] = await database.db.syncQueue.toArray()
    expect(released).toMatchObject({ status: 'PENDING' })
    expect(released.nextRetryAt).toBeUndefined()
    await sync.synchronize()
    expect(await sync.getPendingSyncCount()).toBe(0)
  })

  it('Failed to fetch ao buscar o CSRF também registra tentativa e backoff na fila', async () => {
    await database.activateTenantLocalDatabase('qa-tenant-offline', false)
    localStorage.setItem('brubar-tenant-id', 'qa-tenant-offline')
    sessionStorage.removeItem('brubar-access-token')
    sync.setTenantSessionCsrf('')
    connectivity.onLine = true
    await database.enqueueSync('Product', 'product-offline', 'CREATE', { id: 'product-offline', name: 'Cafe' })
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('Failed to fetch')))
    await expect(sync.synchronize()).rejects.toThrow('Failed to fetch')
    const pending = await database.db.syncQueue.toArray()
    expect(pending).toHaveLength(1)
    expect(pending[0].status).toBe('FAILED')
    expect(pending[0].attempts).toBe(1)
    expect(pending[0].lastError).toContain('Failed to fetch')
    expect(Date.parse(pending[0].nextRetryAt ?? '')).toBeGreaterThan(Date.now())
  })
})
it('keeps checkout together at the batch limit and during retry backoff', async () => {
  const { nextSyncBatch } = await import('./sync-utils')
  const items = Array.from({ length: 501 }, (_, i) => ({
    id: String(i), createdAt: new Date(i).toISOString(), groupId: i >= 498 ? 'sale' : undefined,
  }))
  expect(nextSyncBatch(items, 0)).toHaveLength(498)
  expect(nextSyncBatch(items.slice(498), 0)).toHaveLength(3)
  expect(nextSyncBatch([items[498], { ...items[499], nextRetryAt: new Date(1000).toISOString() }, items[500]], 0)).toHaveLength(0)
})

describe('deterministic push failure isolation', () => {
  it('drains good items and marks only the conflicting one', async () => {
    await database.db.syncQueue.clear()
    await database.enqueueSync('Product', 'product-good', 'CREATE', { id: 'product-good' })
    await database.enqueueSync('Order', 'order-bad', 'UPDATE', { id: 'order-bad' })
    const queued = await database.db.syncQueue.orderBy('createdAt').toArray()
    const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
      if (url.includes('/api/auth/session')) return Response.json({ csrfToken: 'test-csrf' })
      if (url.includes('/api/sync/pull')) return Response.json({ changes: [] })
      const changes = JSON.parse(String(init?.body)).changes as Array<{ id: string; entityId: string }>
      if (changes.length > 1 || changes[0].entityId === 'order-bad') {
        return Response.json({ error: 'conflict' }, { status: 409 })
      }
      return Response.json({ accepted: changes.length, acceptedIds: changes.map((change) => change.id) })
    })
    vi.stubGlobal('fetch', fetchMock)
    connectivity.onLine = true
    await expect(sync.synchronize()).rejects.toThrow('409')
    const remaining = await database.db.syncQueue.toArray()
    expect(remaining).toHaveLength(1)
    expect(remaining[0]).toMatchObject({ id: queued[1].id, status: 'CONFLICT', httpStatus: 409 })
    await database.db.syncQueue.clear()
  })
})
