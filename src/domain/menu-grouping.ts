export type MenuCategoryGroup<T> = { category: string; products: T[] }

/**
 * Agrupa os produtos pelas categorias criadas pelo dono do estabelecimento,
 * na ordem que ele definiu. Categorias de produtos fora da lista entram no
 * fim, na ordem em que aparecem. Grafias equivalentes ("Petiscos" e
 * " petiscos ") caem na mesma categoria.
 */
export function groupMenuProducts<T extends { category: string }>(products: T[], categoryOrder: string[] = []): MenuCategoryGroup<T>[] {
  const groups = new Map<string, MenuCategoryGroup<T>>()
  const ensure = (rawCategory: string) => {
    const category = rawCategory.trim() || 'Geral'
    const key = category.toLocaleLowerCase('pt-BR')
    let group = groups.get(key)
    if (!group) {
      group = { category, products: [] }
      groups.set(key, group)
    }
    return group
  }
  for (const category of categoryOrder) ensure(category)
  for (const product of products) ensure(product.category).products.push(product)
  return [...groups.values()]
}
