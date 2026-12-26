import Dexie, { type Table } from 'dexie'

export type TableStatus = 'FREE' | 'OCCUPIED' | 'WAITING_PAYMENT' | 'CLOSED'
export type VenueTable = { id: string; name: string; sector: string; status: TableStatus; attendantName?: string; openedAt?: string; totalCents: number }
export type Product = { id: string; section: 'FOOD' | 'DRINK'; category: string; name: string; description: string; priceCents: number; favorite: boolean; active: boolean; createdAt: string; updatedAt: string; imageUpdatedAt?: string }
export type ProductionStatus = 'RECEIVED' | 'PREPARING' | 'READY' | 'COMPLETED' | 'CANCELED'
export type Order = { id: string; publicRequestId?: string; tableId: string; attendantName: string; serverName?: string; items: Array<Product & { quantity: number; notes?: string }>; openedAt: string; updatedAt?: string; discountCents: number; serviceChargeRate: number; status: 'OPEN' | 'PAID' | 'CANCELED'; productionStatus: ProductionStatus; totalCents?: number; closedAt?: string; paymentMethod?: string; kanbanHiddenAt?: string }
export type PaymentMethod = 'PIX' | 'CASH' | 'DEBIT' | 'CREDIT' | 'OTHER'
export type Payment = { id: string; orderId: string; method: PaymentMethod; amountCents: number; receivedCents?: number; changeCents?: number; createdAt: string }
export type Review = { id: string; orderId: string; attendantName: string; rating: number; comment?: string; createdAt: string }
export type SyncQueueStatus = 'PENDING' | 'FAILED' | 'CONFLICT' | 'BLOCKED'
export type SyncQueueItem = { id: string; groupId?: string; entityType: string; entityId: string; operation: 'CREATE' | 'UPDATE' | 'DELETE'; payload: string; attempts: number; createdAt: string; syncedAt?: string; nextRetryAt?: string; lastError?: string; status?: SyncQueueStatus; httpStatus?: number }
export type SyncConflict = { id: string; entityType: string; entityId: string; localPayload: string; remotePayload: string; createdAt: string; resolvedAt?: string }
export type Employee = { id: string; name: string; role?: string; active: boolean }
export type AppearanceSettings = { theme: 'light' | 'dark'; contrast: 'standard' | 'high'; brightness: number; pixKey?: string; pixReceiverName?: string; pixCity?: string; employees?: Employee[]; menuCategories?: string[]; customerCoupons?: Array<{ id: string; code: string; kind: 'PERCENT' | 'FIXED'; value: number; active: boolean; expiresAt?: string; maxUses?: number; usedCount: number; minSubtotalCents?: number }>; loyaltyAccounts?: Array<{ phone: string; name?: string; points: number; earnedOrderIds: string[] }>; inventoryItems?: Array<{ id: string; name: string; unit: string; quantity: number; minQuantity: number; costCents?: number }>; productRecipes?: Array<{ productId: string; lines: Array<{ inventoryItemId: string; quantity: number }> }>; inventoryProcessedOrderIds?: string[]; logoUpdatedAt?: string }
export type RetentionPolicy = { establishmentId: string; operationalDays: number; archiveDays: number; financialDays: number; updatedAt: string }
export type FinancialLedger = { id: string; orderId: string; establishmentId: string; closedAt: string; status: string; paymentMethod: string | null; subtotalCents: number; discountCents: number; serviceChargeCents: number; totalCents: number; itemCount: number; archivedAt: string }
export type Establishment = { id: string; name: string; phone: string; address?: string; serviceChargeRate: number; currency: 'BRL'; appearance?: AppearanceSettings; retentionPolicy?: RetentionPolicy; createdAt: string }
export type SystemLogLevel = 'INFO' | 'WARN' | 'ERROR'
export type SystemLog = { id: string; createdAt: string; level: SystemLogLevel; category: string; message: string; details?: string }
export type AdminUser = { id: string; establishmentId: string; name: string; email: string; passwordHash: string; role: 'ADMIN'; createdAt: string }

class BrubarDatabase extends Dexie {
  venueTables!: Table<VenueTable, string>
  products!: Table<Product, string>
  orders!: Table<Order, string>
  syncQueue!: Table<SyncQueueItem, string>
  settings!: Table<Establishment, string>
  users!: Table<AdminUser, string>
  payments!: Table<Payment, string>
  reviews!: Table<Review, string>
  retentionPolicies!: Table<RetentionPolicy, string>
  financialLedger!: Table<FinancialLedger, string>
  syncConflicts!: Table<SyncConflict, string>
  systemLogs!: Table<SystemLog, string>

  constructor(databaseName = 'brubar-local') {
    super(databaseName)
    this.version(1).stores({ tables: 'id, status, sector', products: 'id, category, favorite', orders: 'id, tableId, openedAt', syncQueue: 'id, entityType, entityId, createdAt, syncedAt' })
    this.version(2).stores({ venueTables: 'id, status, sector', products: 'id, section, category, active, favorite', orders: 'id, tableId, openedAt, status, productionStatus', syncQueue: 'id, entityType, entityId, createdAt, syncedAt', settings: 'id', users: 'id, establishmentId, email' })
    this.version(3).stores({ venueTables: 'id, status, sector', products: 'id, section, category, active, favorite', orders: 'id, tableId, openedAt, status, productionStatus', syncQueue: 'id, entityType, entityId, createdAt, syncedAt', settings: 'id', users: 'id, establishmentId, email' })
    this.version(4).stores({ venueTables: 'id, status, sector', products: 'id, section, category, active, favorite', orders: 'id, tableId, openedAt, status, productionStatus', payments: 'id, orderId, method, createdAt', reviews: 'id, orderId, attendantName, rating, createdAt', syncQueue: 'id, entityType, entityId, createdAt, syncedAt', settings: 'id', users: 'id, establishmentId, email' })
    this.version(5).stores({ venueTables: 'id, status, sector', products: 'id, section, category, active, favorite', orders: 'id, tableId, openedAt, status, productionStatus', payments: 'id, orderId, method, createdAt', reviews: 'id, orderId, attendantName, rating, createdAt', syncQueue: 'id, entityType, entityId, createdAt, syncedAt, nextRetryAt', settings: 'id', users: 'id, establishmentId, email' })
    this.version(6).stores({ venueTables: 'id, status, sector', products: 'id, section, category, active, favorite', orders: 'id, tableId, openedAt, status, productionStatus', payments: 'id, orderId, method, createdAt', reviews: 'id, orderId, attendantName, rating, createdAt', syncQueue: 'id, entityType, entityId, createdAt, syncedAt, nextRetryAt', settings: 'id', users: 'id, establishmentId, email', retentionPolicies: 'establishmentId, updatedAt', financialLedger: 'id, orderId, establishmentId, closedAt, paymentMethod' })
    this.version(7).stores({ venueTables: 'id, status, sector', products: 'id, section, category, active, favorite', orders: 'id, tableId, openedAt, status, productionStatus', payments: 'id, orderId, method, createdAt', reviews: 'id, orderId, attendantName, rating, createdAt', syncQueue: 'id, entityType, entityId, createdAt, syncedAt, nextRetryAt, status', settings: 'id', users: 'id, establishmentId, email', retentionPolicies: 'establishmentId, updatedAt', financialLedger: 'id, orderId, establishmentId, closedAt, paymentMethod', syncConflicts: 'id, entityType, entityId, createdAt, resolvedAt' })
    this.version(8).stores({ venueTables: 'id, status, sector', products: 'id, section, category, active, favorite', orders: 'id, tableId, openedAt, status, productionStatus', payments: 'id, orderId, method, createdAt', reviews: 'id, orderId, attendantName, rating, createdAt', syncQueue: 'id, entityType, entityId, createdAt, syncedAt, nextRetryAt, status', settings: 'id', users: 'id, establishmentId, email', retentionPolicies: 'establishmentId, updatedAt', financialLedger: 'id, orderId, establishmentId, closedAt, paymentMethod', syncConflicts: 'id, entityType, entityId, createdAt, resolvedAt', systemLogs: 'id, createdAt, level, category' })
  }
}

export function getLocalDatabaseName(tenantId?: string) {
  return tenantId ? `brubar-local-${tenantId}` : 'brubar-local-logged-out'
}

const localTenantIdKey = 'brubar-tenant-id'
const localTenantId = typeof localStorage !== 'undefined' ? localStorage.getItem(localTenantIdKey) : null
export let db = new BrubarDatabase(localTenantId ? getLocalDatabaseName(localTenantId) : getLocalDatabaseName())

export async function activateTenantLocalDatabase(tenantId: string, preserveLegacyData = true) {
  const activeTenantId = localStorage.getItem(localTenantIdKey)
  if (activeTenantId === tenantId) return false
  if (!activeTenantId && preserveLegacyData) {
    const target = new BrubarDatabase(`brubar-local-${tenantId}`)
    await target.open()
    const [venueTables, products, orders, syncQueue, settings, users, payments, reviews, retentionPolicies, financialLedger, syncConflicts] = await Promise.all([
      db.venueTables.toArray(),
      db.products.toArray(),
      db.orders.toArray(),
      db.syncQueue.toArray(),
      db.settings.toArray(),
      db.users.toArray(),
      db.payments.toArray(),
      db.reviews.toArray(),
      db.retentionPolicies.toArray(),
      db.financialLedger.toArray(),
      db.syncConflicts.toArray(),
    ])
    await target.transaction('rw', [target.venueTables, target.products, target.orders, target.syncQueue, target.settings, target.users, target.payments, target.reviews, target.retentionPolicies, target.financialLedger, target.syncConflicts], async () => {
      await target.venueTables.bulkPut(venueTables)
      await target.products.bulkPut(products)
      await target.orders.bulkPut(orders)
      await target.syncQueue.bulkPut(syncQueue)
      await target.settings.bulkPut(settings)
      await target.users.bulkPut(users)
      await target.payments.bulkPut(payments)
      await target.reviews.bulkPut(reviews)
      await target.retentionPolicies.bulkPut(retentionPolicies)
      await target.financialLedger.bulkPut(financialLedger)
      await target.syncConflicts.bulkPut(syncConflicts)
    })
    target.close()
  }
  localStorage.setItem(localTenantIdKey, tenantId)
  const previousDb = db
  db = new BrubarDatabase(getLocalDatabaseName(tenantId))
  await db.open()
  previousDb.close()
  return true
}

export async function deactivateTenantLocalDatabase() {
  const previousDb = db
  localStorage.removeItem(localTenantIdKey)
  db = new BrubarDatabase(getLocalDatabaseName())
  await db.open()
  previousDb.close()
}

export async function enqueueSync(entityType: string, entityId: string, operation: SyncQueueItem['operation'], payload: unknown, groupId?: string) {
  await db.transaction('rw', db.syncQueue, async () => {
    const last = await db.syncQueue.orderBy('createdAt').last()
    const timestamp = Math.max(Date.now(), (Date.parse(last?.createdAt ?? '') || 0) + 1)
    await db.syncQueue.add({ id: crypto.randomUUID(), groupId, entityType, entityId, operation, payload: JSON.stringify(payload), attempts: 0, createdAt: new Date(timestamp).toISOString() })
  })
}
