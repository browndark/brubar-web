export type ReportOrder = {
  status: string
  tableId: string
  productionStatus: string
  openedAt: string
  closedAt?: string
  totalCents?: number
  discountCents?: number
  paymentMethod?: string
  serverName?: string
  items: Array<{ name: string; category?: string; quantity: number; priceCents: number }>
}

export type ReportReview = { rating: number; comment?: string; createdAt: string }

function orderTotal(order: ReportOrder) {
  if (typeof order.totalCents === 'number') return order.totalCents
  return order.items.reduce((sum, item) => sum + item.priceCents * item.quantity, 0)
}

function isSale(order: ReportOrder) {
  return order.status === 'PAID'
    || (order.tableId.startsWith('qr:') && order.productionStatus === 'COMPLETED')
}

function saleDate(order: ReportOrder) {
  const raw = order.closedAt ?? order.openedAt
  const date = new Date(raw)
  return Number.isFinite(date.getTime()) ? date : null
}

export type AdvancedReport = {
  revenueCents: number
  previousRevenueCents: number
  revenueChangePercent: number | null
  salesCount: number
  averageTicketCents: number
  canceledCount: number
  topProducts: Array<{ name: string; quantity: number; revenueCents: number }>
  revenueByCategory: Array<{ category: string; revenueCents: number }>
  salesByHour: Array<{ hour: number; salesCount: number; revenueCents: number }>
  peakHour: number | null
  salesByWeekday: Array<{ weekday: number; salesCount: number; revenueCents: number }>
  bestWeekday: number | null
  revenueByServer: Array<{ serverName: string; salesCount: number; revenueCents: number }>
  paymentMethods: Array<{ method: string; salesCount: number; revenueCents: number; sharePercent: number }>
  averageRating: number | null
  ratingsCount: number
  recentComments: Array<{ rating: number; comment: string; createdAt: string }>
}

/**
 * Aggregates paid sales inside [from, to) and compares revenue with the
 * immediately preceding window of the same length.
 */
export function buildAdvancedReport(
  orders: ReportOrder[],
  reviews: ReportReview[],
  from: Date,
  to: Date,
): AdvancedReport {
  const windowMs = Math.max(0, to.getTime() - from.getTime())
  const previousFrom = new Date(from.getTime() - windowMs)
  const sales: Array<{ order: ReportOrder; date: Date; total: number }> = []
  let previousRevenueCents = 0
  let canceledCount = 0

  for (const order of orders) {
    const date = saleDate(order)
    if (!date) continue
    if (order.status === 'CANCELED' && date >= from && date < to) canceledCount += 1
    if (!isSale(order)) continue
    const total = orderTotal(order)
    if (date >= from && date < to) sales.push({ order, date, total })
    else if (date >= previousFrom && date < from) previousRevenueCents += total
  }

  const revenueCents = sales.reduce((sum, sale) => sum + sale.total, 0)
  const productMap = new Map<string, { name: string; quantity: number; revenueCents: number }>()
  const categoryMap = new Map<string, number>()
  const hourMap = new Map<number, { salesCount: number; revenueCents: number }>()
  const weekdayMap = new Map<number, { salesCount: number; revenueCents: number }>()
  const serverMap = new Map<string, { salesCount: number; revenueCents: number }>()
  const paymentMap = new Map<string, { salesCount: number; revenueCents: number }>()

  for (const { order, date, total } of sales) {
    for (const item of order.items) {
      const itemRevenue = item.priceCents * item.quantity
      const product = productMap.get(item.name) ?? { name: item.name, quantity: 0, revenueCents: 0 }
      product.quantity += item.quantity
      product.revenueCents += itemRevenue
      productMap.set(item.name, product)
      const category = item.category?.trim() || 'Sem categoria'
      categoryMap.set(category, (categoryMap.get(category) ?? 0) + itemRevenue)
    }
    const hour = hourMap.get(date.getHours()) ?? { salesCount: 0, revenueCents: 0 }
    hour.salesCount += 1
    hour.revenueCents += total
    hourMap.set(date.getHours(), hour)
    const weekday = weekdayMap.get(date.getDay()) ?? { salesCount: 0, revenueCents: 0 }
    weekday.salesCount += 1
    weekday.revenueCents += total
    weekdayMap.set(date.getDay(), weekday)
    const serverName = order.serverName?.trim()
    if (serverName) {
      const server = serverMap.get(serverName) ?? { salesCount: 0, revenueCents: 0 }
      server.salesCount += 1
      server.revenueCents += total
      serverMap.set(serverName, server)
    }
    const method = order.paymentMethod?.trim() || 'OTHER'
    const payment = paymentMap.get(method) ?? { salesCount: 0, revenueCents: 0 }
    payment.salesCount += 1
    payment.revenueCents += total
    paymentMap.set(method, payment)
  }

  const salesByHour = [...hourMap.entries()]
    .map(([hour, value]) => ({ hour, ...value }))
    .sort((a, b) => a.hour - b.hour)
  const salesByWeekday = [...weekdayMap.entries()]
    .map(([weekday, value]) => ({ weekday, ...value }))
    .sort((a, b) => a.weekday - b.weekday)
  const periodReviews = reviews.filter((review) => {
    const date = new Date(review.createdAt)
    return Number.isFinite(date.getTime()) && date >= from && date < to && review.rating >= 1 && review.rating <= 5
  })

  return {
    revenueCents,
    previousRevenueCents,
    revenueChangePercent: previousRevenueCents > 0
      ? Math.round(((revenueCents - previousRevenueCents) / previousRevenueCents) * 1000) / 10
      : null,
    salesCount: sales.length,
    averageTicketCents: sales.length ? Math.round(revenueCents / sales.length) : 0,
    canceledCount,
    topProducts: [...productMap.values()]
      .sort((a, b) => b.quantity - a.quantity || b.revenueCents - a.revenueCents)
      .slice(0, 10),
    revenueByCategory: [...categoryMap.entries()]
      .map(([category, value]) => ({ category, revenueCents: value }))
      .sort((a, b) => b.revenueCents - a.revenueCents),
    salesByHour,
    peakHour: salesByHour.length
      ? [...salesByHour].sort((a, b) => b.salesCount - a.salesCount || b.revenueCents - a.revenueCents)[0].hour
      : null,
    salesByWeekday,
    bestWeekday: salesByWeekday.length
      ? [...salesByWeekday].sort((a, b) => b.revenueCents - a.revenueCents)[0].weekday
      : null,
    revenueByServer: [...serverMap.entries()]
      .map(([serverName, value]) => ({ serverName, ...value }))
      .sort((a, b) => b.revenueCents - a.revenueCents),
    paymentMethods: [...paymentMap.entries()]
      .map(([method, value]) => ({
        method,
        ...value,
        sharePercent: revenueCents > 0 ? Math.round((value.revenueCents / revenueCents) * 1000) / 10 : 0,
      }))
      .sort((a, b) => b.revenueCents - a.revenueCents),
    averageRating: periodReviews.length
      ? Math.round((periodReviews.reduce((sum, review) => sum + review.rating, 0) / periodReviews.length) * 10) / 10
      : null,
    ratingsCount: periodReviews.length,
    recentComments: periodReviews
      .filter((review) => review.comment?.trim())
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      .slice(0, 5)
      .map((review) => ({ rating: review.rating, comment: review.comment!.trim(), createdAt: review.createdAt })),
  }
}
