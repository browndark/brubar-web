export type InventoryItem = {
  id: string
  name: string
  unit: string
  quantity: number
  minQuantity: number
  costCents?: number
}

export type RecipeLine = { inventoryItemId: string; quantity: number }
export type ProductRecipe = { productId: string; lines: RecipeLine[] }

export function applySaleToInventory(
  items: InventoryItem[],
  recipes: ProductRecipe[],
  sold: Array<{ id: string; quantity: number }>,
  processedOrderIds: string[],
  orderId: string,
): { items: InventoryItem[]; processedOrderIds: string[]; lowStock: InventoryItem[] } {
  if (processedOrderIds.includes(orderId)) {
    return { items, processedOrderIds, lowStock: items.filter((item) => item.quantity <= item.minQuantity) }
  }
  const usage = new Map<string, number>()
  for (const product of sold) {
    const recipe = recipes.find((item) => item.productId === product.id)
    if (!recipe) continue
    for (const line of recipe.lines) {
      usage.set(line.inventoryItemId, (usage.get(line.inventoryItemId) ?? 0) + line.quantity * product.quantity)
    }
  }
  const next = items.map((item) => usage.has(item.id)
    ? { ...item, quantity: Math.round((item.quantity - (usage.get(item.id) ?? 0)) * 1000) / 1000 }
    : item)
  return {
    items: next,
    processedOrderIds: [...processedOrderIds, orderId],
    lowStock: next.filter((item) => item.quantity <= item.minQuantity),
  }
}

export function addStock(items: InventoryItem[], itemId: string, quantity: number) {
  return items.map((item) => item.id === itemId
    ? { ...item, quantity: Math.round((item.quantity + quantity) * 1000) / 1000 }
    : item)
}

export function recipeCostCents(items: InventoryItem[], recipe: ProductRecipe | undefined) {
  if (!recipe) return null
  let total = 0
  for (const line of recipe.lines) {
    const item = items.find((entry) => entry.id === line.inventoryItemId)
    if (!item || item.costCents === undefined) return null
    total += item.costCents * line.quantity
  }
  return Math.round(total)
}
