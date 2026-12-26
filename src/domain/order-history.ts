export const ORDER_HISTORY_RETENTION_DAYS = 90
export const ORDER_HISTORY_RETENTION_MS = ORDER_HISTORY_RETENTION_DAYS * 24 * 60 * 60 * 1000
export const FINANCIAL_RETENTION_DAYS = 2555
export const DEFAULT_HISTORY_RETENTION_POLICY = { operationalDays: 90, archiveDays: 2555, financialDays: 2555 }

export type HistoryRetentionPolicy = typeof DEFAULT_HISTORY_RETENTION_POLICY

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

export function normalizeRetentionPolicy(policy?: Partial<HistoryRetentionPolicy>): HistoryRetentionPolicy {
  const operationalDays = Math.min(365, Math.max(30, Math.round(policy?.operationalDays ?? 90)))
  const archiveDays = Math.min(2555, Math.max(operationalDays, Math.round(policy?.archiveDays ?? 2555)))
  const financialDays = Math.min(2555, Math.max(archiveDays, Math.round(policy?.financialDays ?? 2555)))
  return { operationalDays, archiveDays, financialDays }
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

export function buildPeriodHistorySummary(orders: HistoryOrder[], from: string, to: string) {
  const inPeriod = orders.filter((order) => {
    if (!isHistoricalOrder(order)) return false
    const key = localDateKey(historyDate(order))
    return (!from || key >= from) && (!to || key <= to)
  })
  const salesOrders = inPeriod.filter(isSaleHistoryOrder)
  const canceledOrders = inPeriod.filter((order) => order.status === 'CANCELED' || order.productionStatus === 'CANCELED')
  const totalSalesCents = salesOrders.reduce((total, order) => total + (order.totalCents ?? 0), 0)
  return { orders: inPeriod, salesOrders, canceledOrders, totalSalesCents, averageTicketCents: salesOrders.length ? Math.round(totalSalesCents / salesOrders.length) : 0 }
}

export function buildMonthlyHistoryComparison(orders: HistoryOrder[], year: number) {
  const months = Array.from({ length: 12 }, (_, index) => {
    const month = `${year}-${String(index + 1).padStart(2, '0')}`
    const summary = buildPeriodHistorySummary(orders, `${month}-01`, `${month}-31`)
    return { month, totalSalesCents: summary.totalSalesCents, salesCount: summary.salesOrders.length }
  })
  const previousYear = year - 1
  const current = buildPeriodHistorySummary(orders, `${year}-01-01`, `${year}-12-31`).totalSalesCents
  const previous = buildPeriodHistorySummary(orders, `${previousYear}-01-01`, `${previousYear}-12-31`).totalSalesCents
  const variationPercent = previous > 0 ? Math.round(((current - previous) / previous) * 10000) / 100 : null
  return { months, currentYearCents: current, previousYearCents: previous, variationPercent }
}

export function paginateHistory<T>(items: T[], page: number, pageSize: number) {
  const safePageSize = Math.min(100, Math.max(1, Math.round(pageSize)))
  const total = items.length
  const totalPages = Math.max(1, Math.ceil(total / safePageSize))
  const safePage = Math.min(totalPages, Math.max(1, Math.round(page)))
  const start = (safePage - 1) * safePageSize
  return { items: items.slice(start, start + safePageSize), page: safePage, pageSize: safePageSize, total, totalPages }
}

export function csvEscape(value: string | number | null | undefined) {
  const text = value === null || value === undefined ? '' : String(value)
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text
}

export function buildHistoryCsv(
  orders: HistoryOrder[],
  paymentByOrder?: Map<string, { method: string }>,
  reviewByOrder?: Map<string, { rating: number; comment?: string; createdAt: string }>,
  tables?: Array<{ id: string; name: string }>,
) {
  const headers = ['Data/Hora', 'Mesa/Cliente', 'Itens', 'Status', 'Pagamento', 'Total (centavos)', 'Total (BRL)', 'Avaliação (nota)', 'Avaliação (comentário)', 'Avaliação (data/hora)']
  const rows = orders.map((order) => {
    const date = historyDate(order)
    const payment = paymentByOrder?.get(order.id)
    const review = reviewByOrder?.get(order.id)
    const tableId = order.tableId.startsWith('qr:') ? order.tableId.split(':').slice(2).join(':') : order.tableId
    const tableName = tables?.find((table) => table.id === tableId)?.name
    const status = order.status === 'CANCELED' || order.productionStatus === 'CANCELED' ? 'Cancelado' : order.status === 'PAID' ? 'Pago' : order.productionStatus
    const totalCents = order.totalCents ?? 0
    return [new Date(date).toLocaleString('pt-BR'), tableName ? `${tableName} · ${order.attendantName}` : order.attendantName, order.items.reduce((sum, item) => sum + item.quantity, 0), status, payment?.method ?? order.paymentMethod ?? '', totalCents, (totalCents / 100).toFixed(2).replace('.', ','), review?.rating ?? '', review?.comment ?? '', review ? new Date(review.createdAt).toLocaleString('pt-BR') : '']
  })
  return [headers, ...rows].map((row) => row.map(csvEscape).join(';')).join('\r\n')
}

export function createFinancialLedgerSnapshot(order: HistoryOrder) {
  return {
    orderId: order.id,
    closedAt: historyDate(order),
    status: order.status,
    paymentMethod: order.paymentMethod ?? null,
    subtotalCents: order.items.reduce((total, item) => total + item.quantity * item.priceCents, 0),
    discountCents: 0,
    serviceChargeCents: Math.max(0, (order.totalCents ?? 0) - order.items.reduce((total, item) => total + item.quantity * item.priceCents, 0)),
    totalCents: order.totalCents ?? 0,
    itemCount: order.items.reduce((sum, item) => sum + item.quantity, 0),
  }
}
