import { describe, expect, it } from 'vitest'
import type { Order } from '../db'
import { buildDailyHistorySummary, buildHistoryCsv, buildMonthlyHistoryComparison, buildPeriodHistorySummary, createFinancialLedgerSnapshot, isHistoricalOrder, isOrderHistoryExpired, localDateKey, normalizeRetentionPolicy, paginateHistory } from './order-history'

const now = Date.parse('2026-12-10T12:00:00.000Z')

function order(overrides: Partial<Order>): Order {
  return {
    id: 'order-1',
    tableId: 'table-1',
    attendantName: 'Cliente',
    items: [],
    openedAt: new Date(now - 60_000).toISOString(),
    closedAt: new Date(now - 60_000).toISOString(),
    discountCents: 0,
    serviceChargeRate: 0,
    status: 'PAID',
    productionStatus: 'COMPLETED',
    totalCents: 2500,
    ...overrides,
  }
}

describe('order history retention and summaries', () => {
  it('expires completed and canceled history at 90 days but keeps active orders', () => {
    const expiredAt = new Date(now - 90 * 24 * 60 * 60 * 1000).toISOString()
    expect(isOrderHistoryExpired(order({ closedAt: expiredAt }), now)).toBe(true)
    expect(isOrderHistoryExpired(order({ status: 'CANCELED', productionStatus: 'CANCELED', closedAt: expiredAt }), now)).toBe(true)
    expect(isOrderHistoryExpired(order({ status: 'OPEN', productionStatus: 'PREPARING', closedAt: expiredAt }), now)).toBe(false)
  })

  it('summarizes paid and completed QR orders separately from cancellations', () => {
    const date = '2026-12-10'
    const summary = buildDailyHistorySummary([
      order({ id: 'paid-1', openedAt: `${date}T10:00:00.000Z`, closedAt: `${date}T10:30:00.000Z`, totalCents: 2500 }),
      order({ id: 'qr-1', tableId: 'qr:shop', status: 'OPEN', productionStatus: 'COMPLETED', openedAt: `${date}T11:00:00.000Z`, closedAt: `${date}T11:30:00.000Z`, totalCents: 3500 }),
      order({ id: 'cancel-1', status: 'CANCELED', productionStatus: 'CANCELED', openedAt: `${date}T12:00:00.000Z`, closedAt: `${date}T12:05:00.000Z` }),
      order({ id: 'other-day', closedAt: '2026-12-09T10:00:00.000Z' }),
    ], date)

    expect(summary.orders).toHaveLength(3)
    expect(summary.salesOrders.map(({ id }) => id)).toEqual(['paid-1', 'qr-1'])
    expect(summary.canceledOrders.map(({ id }) => id)).toEqual(['cancel-1'])
    expect(summary.totalSalesCents).toBe(6000)
    expect(summary.averageTicketCents).toBe(3000)
  })

  it('uses the local calendar day for history filters', () => {
    expect(localDateKey('2026-12-10T03:30:00.000Z')).toBe('2026-12-10')
  })

  it('does not classify open orders as history', () => {
    expect(isHistoricalOrder(order({ status: 'OPEN', productionStatus: 'PREPARING' }))).toBe(false)
  })

  it('normalizes a configurable retention policy without losing financial retention', () => {
    expect(normalizeRetentionPolicy({ operationalDays: 7, archiveDays: 30, financialDays: 2555 })).toEqual({ operationalDays: 30, archiveDays: 30, financialDays: 2555 })
  })

  it('builds monthly and annual comparisons', () => {
    const comparison = buildMonthlyHistoryComparison([
      order({ id: 'm1', closedAt: '2026-01-10T12:00:00.000Z', totalCents: 1000 }),
      order({ id: 'm2', closedAt: '2026-02-10T12:00:00.000Z', totalCents: 3000 }),
      order({ id: 'p1', closedAt: '2025-02-10T12:00:00.000Z', totalCents: 1500 }),
    ], 2026)
    expect(comparison.months[0].totalSalesCents).toBe(1000)
    expect(comparison.months[1].totalSalesCents).toBe(3000)
    expect(comparison.currentYearCents).toBe(4000)
    expect(comparison.previousYearCents).toBe(1500)
    expect(comparison.variationPercent).toBeGreaterThan(0)
  })

  it('filters periods, paginates and creates CSV safely', () => {
    const period = buildPeriodHistorySummary([
      order({ id: 'a', closedAt: '2026-12-01T12:00:00.000Z', totalCents: 1000 }),
      order({ id: 'b', closedAt: '2026-12-10T12:00:00.000Z', totalCents: 2000 }),
    ], '2026-12-01', '2026-12-05')
    expect(period.salesOrders.map(({ id }) => id)).toEqual(['a'])
    const page = paginateHistory([1, 2, 3, 4, 5], 2, 2)
    expect(page.items).toEqual([3, 4])
    expect(page.totalPages).toBe(3)
    expect(buildHistoryCsv([order({ id: 'csv', attendantName: 'João, Silva', closedAt: '2026-12-10T12:00:00.000Z', totalCents: 1000 })])).toContain('"')
  })

  it('creates an immutable financial snapshot from a terminal order', () => {
    const snapshot = createFinancialLedgerSnapshot(order({ id: 'ledger', items: [{ id: 'p', section: 'FOOD', category: 'Geral', name: 'X', description: '', priceCents: 2500, favorite: false, active: true, createdAt: new Date(now).toISOString(), updatedAt: new Date(now).toISOString(), quantity: 1 }], totalCents: 2750 }))
    expect(snapshot.orderId).toBe('ledger')
    expect(snapshot.totalCents).toBe(2750)
    expect(snapshot.itemCount).toBe(1)
  })

  it('keeps archived completed and canceled orders in the daily history', () => {
    const date = '2026-12-10'
    const summary = buildDailyHistorySummary([
      order({ id: 'archived-completed', tableId: 'qr:shop', status: 'OPEN', productionStatus: 'COMPLETED', closedAt: `${date}T14:00:00.000Z`, kanbanHiddenAt: `${date}T14:05:00.000Z` } as Partial<Order>),
      order({ id: 'archived-canceled', status: 'CANCELED', productionStatus: 'CANCELED', closedAt: `${date}T15:00:00.000Z`, kanbanHiddenAt: `${date}T15:05:00.000Z` } as Partial<Order>),
    ], date)
    expect(summary.orders.map(({ id }) => id)).toEqual(['archived-completed', 'archived-canceled'])
  })
})
