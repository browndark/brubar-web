import { describe, expect, it } from 'vitest'
import { groupMenuProducts } from './menu-grouping'

const product = (category: string, name: string) => ({ category, name })

describe('groupMenuProducts', () => {
  it('groups by the owner categories in the owner order', () => {
    const groups = groupMenuProducts(
      [product('Bebidas', 'Suco'), product('Petiscos', 'Batata frita'), product('Frios', 'Tábua de frios')],
      ['Petiscos', 'Frios', 'Bebidas'],
    )
    expect(groups.map((group) => group.category)).toEqual(['Petiscos', 'Frios', 'Bebidas'])
    expect(groups[0].products.map((item) => item.name)).toEqual(['Batata frita'])
  })

  it('keeps empty owner categories and appends unknown ones at the end', () => {
    const groups = groupMenuProducts([product('Sobremesas', 'Pudim')], ['Petiscos', 'Bebidas'])
    expect(groups.map((group) => [group.category, group.products.length])).toEqual([
      ['Petiscos', 0],
      ['Bebidas', 0],
      ['Sobremesas', 1],
    ])
  })

  it('merges spelling variants and falls back to Geral', () => {
    const groups = groupMenuProducts([product('Petiscos', 'A'), product(' petiscos ', 'B'), product('', 'C')])
    expect(groups.map((group) => [group.category, group.products.length])).toEqual([
      ['Petiscos', 2],
      ['Geral', 1],
    ])
  })
})
