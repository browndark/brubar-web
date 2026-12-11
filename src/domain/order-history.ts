export const ORDER_HISTORY_RETENTION_DAYS = 20
export const ORDER_HISTORY_RETENTION_MS = ORDER_HISTORY_RETENTION_DAYS * 24 * 60 * 60 * 1000

export type HistoricalOrderRecord = {
  status: string
  productionStatus: string
  tableId: string
  openedAt: string | Date
  closedAt?: string | Date | null
}

export type HistoryOrder = HistoricalOrderRecord & {
  id: string
  attendantName: string
  items: Array<{ quantity: number; priceCents: number }>
  totalCents?: number
  paymentMethod?: string
  productionStatus: 'RECEIVED' | 'PREPARING' | 'READY' | 'COMPLETED' | 'CANCELED'
}

export function isHistoricalOrder(order: HistoricalOrderRecord) {
  return order.status === 'PAID'
    || order.status === 'CANCELED'
    || order.productionStatus === 'COMPLETED'
    || order.productionStatus === 'CANCELED'
}

export function isSaleHistoryOrder(order: HistoricalOrderRecord) {
  return order.status === 'PAID'
    || (order.tableId.startsWith('qr:') && order.productionStatus === 'COMPLETED')
}

export function historyDate(order: HistoricalOrderRecord) {
  return order.closedAt ?? order.openedAt
}

export function localDateKey(value: string | Date) {
  const date = value instanceof Date ? value : new Date(value)
  if (!Number.isFinite(date.getTime())) return ''
  const month = String(date.getMonth() + 1).padStart(2, '0')
  const day = String(date.getDate()).padStart(2, '0')
  return `${date.getFullYear()}-${month}-${day}`
}

export function isOrderHistoryExpired(order: HistoricalOrderRecord, now = Date.now()) {
  if (!isHistoricalOrder(order)) return false
  const historyTimestamp = historyDate(order)
  const timestamp = historyTimestamp instanceof Date ? historyTimestamp.getTime() : Date.parse(historyTimestamp)
  return Number.isFinite(timestamp) && now - timestamp >= ORDER_HISTORY_RETENTION_MS
}

export function buildDailyHistorySummary(orders: HistoryOrder[], date: string) {
  const dailyOrders = orders.filter((order) => isHistoricalOrder(order) && localDateKey(historyDate(order)) === date)
  const salesOrders = dailyOrders.filter(isSaleHistoryOrder)
  const canceledOrders = dailyOrders.filter((order) => order.status === 'CANCELED' || order.productionStatus === 'CANCELED')
  const totalSalesCents = salesOrders.reduce((total, order) => total + (order.totalCents ?? 0), 0)
  return {
    orders: dailyOrders,
    salesOrders,
    canceledOrders,
    totalSalesCents,
    averageTicketCents: salesOrders.length ? Math.round(totalSalesCents / salesOrders.length) : 0,
  }
}
