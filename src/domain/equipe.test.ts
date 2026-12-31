import { describe, expect, it } from 'vitest'
import {
  SYSTEM_ROLES, assertCan, assertCanGrant, can, canDeactivate, canEditEmployee,
  canGrant, equipeAvailable, sanitizePermissions, type Actor,
} from './equipe'

const role = (id: string) => SYSTEM_ROLES.find((r) => r.id === id)!
const actor = (id: string, employeeId = id): Actor => ({ employeeId, role: role(id), active: true })

describe('Brubar Equipe RBAC — segurança', () => {
  it('negação por padrão: sem ator, inativo ou permissão inventada', () => {
    expect(can(null, 'tables.view')).toBe(false)
    expect(can({ ...actor('waiter'), active: false }, 'tables.view')).toBe(false)
    expect(can(actor('owner'), 'admin.godmode')).toBe(false)
    expect(() => assertCan(actor('waiter'), 'revenue.view')).toThrow()
  })

  it('garçom vê valor da comanda, nunca faturamento geral', () => {
    const waiter = actor('waiter')
    expect(can(waiter, 'comanda.values.view')).toBe(true)
    expect(can(waiter, 'revenue.view')).toBe(false)
    expect(can(waiter, 'reports.financial.view')).toBe(false)
    expect(can(waiter, 'payments.register')).toBe(false)
  })

  it('caixa registra pagamento e fecha caixa, sem alterar preço', () => {
    const cashier = actor('cashier')
    expect(can(cashier, 'payments.register')).toBe(true)
    expect(can(cashier, 'cash.open_close')).toBe(true)
    expect(can(cashier, 'prices.change')).toBe(false)
    expect(can(cashier, 'refunds.approve')).toBe(false)
    expect(can(cashier, 'revenue.view')).toBe(false)
  })

  it('gerente não concede permissão acima da própria', () => {
    const manager = actor('manager')
    expect(canGrant(manager, ['tables.view'])).toBe(true)
    expect(canGrant(manager, ['prices.change'])).toBe(false)
    expect(canGrant(manager, ['roles.manage'])).toBe(false)
    expect(() => assertCanGrant(manager, ['revenue.view', 'prices.change'])).toThrow()
    expect(canGrant(actor('owner'), ['prices.change'])).toBe(true)
  })

  it('escalonamento via entrada manipulada é filtrado', () => {
    expect(sanitizePermissions(['tables.view', 'admin.godmode', 42, null])).toEqual(['tables.view'])
    expect(sanitizePermissions('revenue.view')).toEqual([])
    expect(canGrant(actor('waiter'), ['revenue.view'])).toBe(false)
  })

  it('funcionário não edita a si mesmo', () => {
    const manager = actor('manager', 'emp-1')
    expect(canEditEmployee(manager, 'emp-1')).toBe(false)
    expect(canEditEmployee(manager, 'emp-2')).toBe(true)
    expect(canEditEmployee(actor('waiter', 'emp-3'), 'emp-2')).toBe(false)
  })

  it('último proprietário protegido', () => {
    const owner = actor('owner', 'own-1')
    const manager = actor('manager', 'mgr-1')
    expect(canDeactivate(manager, owner, [owner, manager])).toBe(false)
    expect(canDeactivate(owner, owner, [owner, manager])).toBe(false)
    const owner2 = actor('owner', 'own-2')
    expect(canDeactivate(owner, owner2, [owner, owner2])).toBe(true)
  })

  it('Equipe exclusivo Premium', () => {
    expect(equipeAvailable('Premium')).toBe(true)
    expect(equipeAvailable('Pro')).toBe(false)
    expect(equipeAvailable('Essencial')).toBe(false)
    expect(equipeAvailable('Premium', 'DISABLED')).toBe(false)
    expect(equipeAvailable('Pro', 'AVAILABLE')).toBe(false)
  })
})
