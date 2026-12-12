import { describe, expect, it } from 'vitest'
import type { Order } from '../db'
import { buildDailyHistorySummary, isHistoricalOrder, isOrderHistoryExpired, localDateKey } from './order-history'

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
  it('expires completed and canceled history at 20 days but keeps active orders', () => {
    const expiredAt = new Date(now - 20 * 24 * 60 * 60 * 1000).toISOString()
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

  it('keeps archived completed and canceled orders in the daily history', () => {
    const date = '2026-12-10'
    const summary = buildDailyHistorySummary([
      order({ id: 'archived-completed', tableId: 'qr:shop', status: 'OPEN', productionStatus: 'COMPLETED', closedAt: `${date}T14:00:00.000Z`, kanbanHiddenAt: `${date}T14:05:00.000Z` } as Partial<Order>),
      order({ id: 'archived-canceled', status: 'CANCELED', productionStatus: 'CANCELED', closedAt: `${date}T15:00:00.000Z`, kanbanHiddenAt: `${date}T15:05:00.000Z` } as Partial<Order>),
    ], date)
    expect(summary.orders.map(({ id }) => id)).toEqual(['archived-completed', 'archived-canceled'])
  })
})
