import { describe, expect, it } from 'vitest'
import { addStock, applySaleToInventory, recipeCostCents } from './inventory'

const items = [
  { id: 'pao', name: 'Pão', unit: 'un', quantity: 10, minQuantity: 3, costCents: 150 },
  { id: 'blend', name: 'Blend', unit: 'kg', quantity: 2, minQuantity: 0.5, costCents: 4000 },
]
const recipes = [{ productId: 'x-bacon', lines: [{ inventoryItemId: 'pao', quantity: 1 }, { inventoryItemId: 'blend', quantity: 0.18 }] }]

describe('inventory', () => {
  it('deducts recipe quantities on sale and flags low stock', () => {
    const result = applySaleToInventory(items, recipes, [{ id: 'x-bacon', quantity: 8 }], [], 'order-1')
    expect(result.items[0].quantity).toBe(2)
    expect(result.items[1].quantity).toBeCloseTo(0.56)
    expect(result.lowStock.map((item) => item.id)).toEqual(['pao'])
  })

  it('is idempotent per order and ignores products without recipe', () => {
    const first = applySaleToInventory(items, recipes, [{ id: 'suco', quantity: 5 }], [], 'order-1')
    expect(first.items).toEqual(items)
    const again = applySaleToInventory(first.items, recipes, [{ id: 'x-bacon', quantity: 1 }], first.processedOrderIds, 'order-1')
    expect(again.items).toEqual(items)
  })

  it('adds stock and computes recipe cost', () => {
    expect(addStock(items, 'pao', 20)[0].quantity).toBe(30)
    expect(recipeCostCents(items, recipes[0])).toBe(870)
    expect(recipeCostCents(items, undefined)).toBeNull()
  })
})
