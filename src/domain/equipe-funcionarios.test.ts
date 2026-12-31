import { describe, expect, it } from 'vitest'
import { SYSTEM_ROLES, can, type Actor } from './equipe'
import {
  actorFromEmployee, assignEmployeeRole, createCustomRole, createEmployee,
  createTeamState, deactivateEmployee, deleteCustomRole, isSessionValid,
  reactivateEmployee, revokeEmployeeSessions, updateCustomRole,
  updateEmployee, validateSchedule, type TeamState, type WorkSchedule,
} from './equipe-funcionarios'

const NOW = '2026-12-29T22:00:00.000Z'
const schedule: WorkSchedule = {
  dailyHours: 6, weeklyHours: 36, shiftStart: '17:00', shiftEnd: '23:00',
  breakMinutes: 30, daysOfWeek: [1, 2, 3, 4, 5, 6],
}
const role = (id: string) => SYSTEM_ROLES.find((r) => r.id === id)!
const owner: Actor = { employeeId: 'own-1', role: role('owner'), active: true }
const manager: Actor = { employeeId: 'mgr-1', role: role('manager'), active: true }
const waiter: Actor = { employeeId: 'wai-1', role: role('waiter'), active: true }


// Ativação de fixture: em produção quem ativa é o aceite do convite
// (senha definida); reactivateEmployee só vale para desativado.
const activate = (state: TeamState, id: string): TeamState => ({
  ...state,
  employees: state.employees.map((e) => (e.id === id ? { ...e, status: 'active' as const } : e)),
})

function teamWithOwner(): TeamState {
  let state = createTeamState('est-1')
  state = createEmployee(owner, state, { id: 'own-1', name: 'Bruno', email: 'bruno@bar.com', roleId: 'owner', schedule }, NOW).state
  state = activate(state, 'own-1')
  return state
}

describe('Brubar Equipe Fase 2 — funcionários e cargos', () => {
  it('cria funcionário convidado, sem poder agir até ativar', () => {
    const { state, audit } = createEmployee(owner, teamWithOwner(), {
      id: 'emp-1', name: 'Lucas Garçom', email: ' Lucas@Bar.com ', roleId: 'waiter', schedule,
    }, NOW)
    const employee = state.employees.find((e) => e.id === 'emp-1')!
    expect(employee.status).toBe('invited')
    expect(employee.email).toBe('lucas@bar.com')
    expect(actorFromEmployee(state, 'emp-1')).toBeNull()
    expect(audit.action).toBe('employee.created')
    expect(() => reactivateEmployee(owner, state, 'emp-1', NOW)).toThrow(/desativado/)
    const active = activate(state, 'emp-1')
    expect(can(actorFromEmployee(active, 'emp-1'), 'tables.view')).toBe(true)
    expect(can(actorFromEmployee(active, 'emp-1'), 'revenue.view')).toBe(false)
  })

  it('e-mail duplicado, outro estabelecimento e cargo inexistente são barrados', () => {
    const state = teamWithOwner()
    expect(() => createEmployee(owner, state, { id: 'x', name: 'Outro', email: 'bruno@bar.com', roleId: 'waiter', schedule }, NOW)).toThrow()
    expect(() => createEmployee(owner, state, { id: 'x', name: 'Outro', email: 'o@bar.com', roleId: 'waiter', schedule, establishmentId: 'est-2' }, NOW)).toThrow()
    expect(() => createEmployee(owner, state, { id: 'x', name: 'Outro', email: 'o@bar.com', roleId: 'inventado', schedule }, NOW)).toThrow()
  })

  it('garçom não gerencia funcionários e gerente não cria proprietário', () => {
    const state = teamWithOwner()
    expect(() => createEmployee(waiter, state, { id: 'x', name: 'Novo', email: 'n@bar.com', roleId: 'waiter', schedule }, NOW)).toThrow()
    expect(() => createEmployee(manager, state, { id: 'x', name: 'Novo Dono', email: 'n@bar.com', roleId: 'owner', schedule }, NOW)).toThrow()
    expect(createEmployee(manager, state, { id: 'x', name: 'Novo', email: 'n@bar.com', roleId: 'waiter', schedule }, NOW).state.employees).toHaveLength(2)
  })

  it('cargo personalizado sanitiza permissões e respeita delegação', () => {
    const state = teamWithOwner()
    const { state: next } = createCustomRole(owner, state, {
      id: 'garcom-senior', name: 'Garçom Sênior',
      permissions: ['tables.view', 'orders.create', 'discounts.apply', 'admin.godmode', 42],
    }, NOW)
    expect(next.roles.find((r) => r.id === 'garcom-senior')!.permissions)
      .toEqual(['tables.view', 'orders.create', 'discounts.apply'])
    // Gerente não tem roles.manage/permissions.configure: não cria cargo.
    expect(() => createCustomRole(manager, state, { id: 'y', name: 'X', permissions: ['tables.view'] }, NOW)).toThrow()
  })

  it('cargo de sistema é imutável e próprio cargo não se edita', () => {
    let state = teamWithOwner()
    expect(() => updateCustomRole(owner, state, 'waiter', { permissions: ['revenue.view'] }, NOW)).toThrow()
    state = createCustomRole(owner, state, { id: 'custom', name: 'Custom', permissions: ['tables.view'] }, NOW).state
    state = createEmployee(owner, state, { id: 'adm-1', name: 'Admin', email: 'a@bar.com', roleId: 'custom', schedule }, NOW).state
    const selfAdmin: Actor = {
      employeeId: 'adm-1', active: true,
      role: { id: 'custom', name: 'Custom', permissions: ['roles.manage', 'permissions.configure', 'revenue.view'] },
    }
    expect(() => updateCustomRole(selfAdmin, state, 'custom', { permissions: ['revenue.view'] }, NOW)).toThrow()
  })

  it('mudar permissão do cargo revoga sessões de quem o ocupa', () => {
    let state = teamWithOwner()
    state = createCustomRole(owner, state, { id: 'custom', name: 'Custom', permissions: ['tables.view'] }, NOW).state
    state = createEmployee(owner, state, { id: 'emp-1', name: 'Lucas', email: 'l@bar.com', roleId: 'custom', schedule }, NOW).state
    state = activate(state, 'emp-1')
    const before = state.employees.find((e) => e.id === 'emp-1')!
    expect(isSessionValid(before, before.sessionVersion)).toBe(true)
    const next = updateCustomRole(owner, state, 'custom', { permissions: ['tables.view', 'orders.create'] }, NOW).state
    const after = next.employees.find((e) => e.id === 'emp-1')!
    expect(after.sessionVersion).toBe(before.sessionVersion + 1)
    expect(isSessionValid(after, before.sessionVersion)).toBe(false)
  })

  it('atribuir cargo revoga sessão; auto-edição e rebaixar último dono barrados', () => {
    let state = teamWithOwner()
    state = createEmployee(owner, state, { id: 'emp-1', name: 'Lucas', email: 'l@bar.com', roleId: 'waiter', schedule }, NOW).state
    state = activate(state, 'emp-1')
    const before = state.employees.find((e) => e.id === 'emp-1')!.sessionVersion
    const next = assignEmployeeRole(owner, state, 'emp-1', 'cashier', NOW).state
    expect(next.employees.find((e) => e.id === 'emp-1')!.sessionVersion).toBe(before + 1)
    expect(() => updateEmployee(owner, state, 'own-1', { roleId: 'manager' }, NOW)).toThrow()
    const owner2: Actor = { employeeId: 'own-2', role: role('owner'), active: true }
    expect(() => updateEmployee(owner2, state, 'own-1', { roleId: 'manager' }, NOW)).toThrow()
  })

  it('desativar revoga acesso e sessão; reativar não ressuscita sessão antiga', () => {
    let state = teamWithOwner()
    state = createEmployee(owner, state, { id: 'emp-1', name: 'Lucas', email: 'l@bar.com', roleId: 'waiter', schedule }, NOW).state
    state = activate(state, 'emp-1')
    const version = state.employees.find((e) => e.id === 'emp-1')!.sessionVersion
    state = deactivateEmployee(owner, state, 'emp-1', NOW).state
    expect(actorFromEmployee(state, 'emp-1')).toBeNull()
    expect(isSessionValid(state.employees.find((e) => e.id === 'emp-1')!, version)).toBe(false)
    state = reactivateEmployee(owner, state, 'emp-1', NOW).state
    const employee = state.employees.find((e) => e.id === 'emp-1')!
    expect(isSessionValid(employee, version)).toBe(false)
    expect(isSessionValid(employee, employee.sessionVersion)).toBe(true)
    expect(() => deactivateEmployee(owner, state, 'own-1', NOW)).toThrow()
  })

  it('revogar sessões: próprio pode, colega sem permissão não', () => {
    let state = teamWithOwner()
    state = createEmployee(owner, state, { id: 'emp-1', name: 'Lucas', email: 'l@bar.com', roleId: 'waiter', schedule }, NOW).state
    const self: Actor = { employeeId: 'emp-1', role: role('waiter'), active: true }
    expect(revokeEmployeeSessions(self, state, 'emp-1', NOW).audit.action).toBe('employee.sessions_revoked')
    expect(() => revokeEmployeeSessions(waiter, state, 'emp-1', NOW)).toThrow()
  })

  it('cargo em uso não exclui; livre exclui', () => {
    let state = teamWithOwner()
    state = createCustomRole(owner, state, { id: 'custom', name: 'Custom', permissions: ['tables.view'] }, NOW).state
    state = createEmployee(owner, state, { id: 'emp-1', name: 'Lucas', email: 'l@bar.com', roleId: 'custom', schedule }, NOW).state
    expect(() => deleteCustomRole(owner, state, 'custom', NOW)).toThrow()
    state = deactivateEmployee(owner, state, 'emp-1', NOW).state
    expect(deleteCustomRole(owner, state, 'custom', NOW).state.roles.some((r) => r.id === 'custom')).toBe(false)
  })

  it('carga horária e turno validados, virada de noite aceita', () => {
    expect(validateSchedule({ ...schedule, shiftStart: '22:00', shiftEnd: '04:00' }).shiftEnd).toBe('04:00')
    expect(() => validateSchedule({ ...schedule, dailyHours: 20 })).toThrow()
    expect(() => validateSchedule({ ...schedule, weeklyHours: 60, dailyHours: 6 })).toThrow()
    expect(() => validateSchedule({ ...schedule, breakMinutes: 600 })).toThrow()
    expect(() => validateSchedule({ ...schedule, daysOfWeek: [7] })).toThrow()
    expect(() => validateSchedule({ ...schedule, shiftStart: '25:00' })).toThrow()
  })

  it('gerente não edita, desativa nem revoga sessões do proprietário; troca de e-mail revoga sessão', () => {
    let state = teamWithOwner()
    state = createEmployee(owner, state, { id: 'emp-1', name: 'Lucas', email: 'l@bar.com', roleId: 'waiter', schedule }, NOW).state
    state = activate(state, 'emp-1')
    expect(() => updateEmployee(manager, state, 'own-1', { email: 'invasor@bar.com' }, NOW)).toThrow(/proprietário/)
    expect(() => deactivateEmployee(manager, state, 'own-1', NOW)).toThrow(/proprietário/)
    expect(() => revokeEmployeeSessions(manager, state, 'own-1', NOW)).toThrow(/proprietário/)
    const before = state.employees.find((e) => e.id === 'emp-1')!.sessionVersion
    const next = updateEmployee(manager, state, 'emp-1', { email: 'lucas.novo@bar.com' }, NOW).state
    expect(next.employees.find((e) => e.id === 'emp-1')!.sessionVersion).toBe(before + 1)
  })

  it('operações não mutam o estado original', () => {
    const state = teamWithOwner()
    const count = state.employees.length
    createEmployee(owner, state, { id: 'emp-9', name: 'Novo', email: 'n@bar.com', roleId: 'waiter', schedule }, NOW)
    expect(state.employees).toHaveLength(count)
  })
})
