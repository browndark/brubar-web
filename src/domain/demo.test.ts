import { describe, expect, it } from 'vitest'
import { addDemoOrder, createDemoSeed, DEMO_ORDER_LIMIT, demoOrderTotal, parseDemoState } from './demo'

describe('isolated demo data', () => {
  it('creates fictitious orders in multiple stages and calculates simulated totals', () => {
    const state = createDemoSeed(new Date('2026-12-12T12:00:00Z'))
    expect(new Set(state.orders.map((order) => order.status)).size).toBe(4)
    expect(demoOrderTotal(state.orders[0])).toBe(11000)
    expect(parseDemoState(JSON.stringify(state))).toEqual(state)
  })

  it('rejects invalid storage and limits order count and quantities', () => {
    expect(parseDemoState('{')).toBeUndefined()
    const state = createDemoSeed()
    expect(() => addDemoOrder(state, 1, [{ productId: 'burger', quantity: 11 }])).toThrow()
    expect(() => addDemoOrder({ ...state, orders: Array(DEMO_ORDER_LIMIT).fill(state.orders[0]) }, 1, [{ productId: 'burger', quantity: 1 }])).toThrow(/Limite/)
  })
})