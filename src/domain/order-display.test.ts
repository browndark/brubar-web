import { describe, expect, it } from 'vitest'
import { isKitchenVisible, isOrderOpenForCheckout } from './order-display'
import type { Order } from '../db'

const now = Date.parse('2026-12-09T12:00:00.000Z')
function order(overrides: Partial<Order>): Order {
  return {
    id: 'order-1',
    tableId: 'table-1',
    attendantName: 'Cliente',
    items: [],
    openedAt: new Date(now - 11 * 60_000).toISOString(),
    discountCents: 0,
    serviceChargeRate: 0,
    status: 'OPEN',
    productionStatus: 'COMPLETED',
    closedAt: new Date(now - 11 * 60_000).toISOString(),
    ...overrides,
  }
}

describe('kitchen terminal order visibility', () => {
  it('keeps terminal orders for one hour, then hides them', () => {
    expect(isKitchenVisible(order({ productionStatus: 'COMPLETED', closedAt: new Date(now - 59 * 60_000).toISOString() }), now)).toBe(true)
    expect(isKitchenVisible(order({ productionStatus: 'COMPLETED', closedAt: new Date(now - 60 * 60_000).toISOString() }), now)).toBe(false)
    expect(isKitchenVisible(order({ productionStatus: 'CANCELED', closedAt: new Date(now - 60 * 60_000).toISOString() }), now)).toBe(false)
  })

  it('allows terminal orders to be archived manually', () => {
    expect(isKitchenVisible(order({ productionStatus: 'COMPLETED', kanbanHiddenAt: new Date(now).toISOString() }), now)).toBe(false)
  })

  it('keeps active orders visible and never treats paid orders as kitchen work', () => {
    expect(isKitchenVisible(order({ productionStatus: 'PREPARING' }), now)).toBe(true)
    expect(isKitchenVisible(order({ status: 'PAID' }), now)).toBe(false)
  })
})

describe('open order checkout availability', () => {
  it('keeps completed unpaid orders checkoutable after kitchen retention or manual archive', () => {
    const completed = order({
      status: 'OPEN',
      productionStatus: 'COMPLETED',
      closedAt: new Date(now - 60 * 60_000).toISOString(),
      kanbanHiddenAt: new Date(now - 60 * 60_000).toISOString(),
    })

    expect(isKitchenVisible(completed, now)).toBe(false)
    expect(isOrderOpenForCheckout(completed)).toBe(true)
  })

  it('does not offer checkout for paid or canceled orders', () => {
    expect(isOrderOpenForCheckout(order({ status: 'PAID' }))).toBe(false)
    expect(isOrderOpenForCheckout(order({ status: 'CANCELED', productionStatus: 'CANCELED' }))).toBe(false)
  })
})
