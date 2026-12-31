import { describe, expect, it } from 'vitest'
import { SYSTEM_ROLES, type Actor } from './equipe'
import {
  createEmployee, createTeamState, deactivateEmployee,
  type TeamState, type WorkSchedule,
} from './equipe-funcionarios'
import { buildEmployeePortal, portalSections, type PortalData } from './equipe-portal'

const NOW = '2026-12-29T22:00:00.000Z'
const schedule: WorkSchedule = {
  dailyHours: 6, weeklyHours: 36, shiftStart: '17:00', shiftEnd: '23:00',
  breakMinutes: 30, daysOfWeek: [1, 2, 3, 4, 5, 6],
}
const owner: Actor = { employeeId: 'own-1', role: SYSTEM_ROLES.find((r) => r.id === 'owner')!, active: true }

// Ativação de fixture: em produção quem ativa é o aceite do convite
// (senha definida); reactivateEmployee só vale para desativado.
const activate = (state: TeamState, id: string): TeamState => ({
  ...state,
  employees: state.employees.map((e) => (e.id === id ? { ...e, status: 'active' as const } : e)),
})

function team(): TeamState {
  let state = createTeamState('est-1')
  const add = (id: string, name: string, roleId: string) => {
    state = createEmployee(owner, state, { id, name, email: `${id}@bar.com`, roleId, schedule }, NOW).state
    state = activate(state, id)
  }
  add('own-1', 'Bruno', 'owner')
  add('wai-1', 'Lucas Garçom', 'waiter')
  add('wai-2', 'Maria Garçonete', 'waiter')
  add('cook-1', 'Carlos Cozinha', 'cook')
  add('cash-1', 'Ana Caixa', 'cashier')
  return state
}

const data: PortalData = {
  timeEntries: [
    { id: 't1', establishmentId: 'est-1', employeeId: 'wai-1', kind: 'entrada', at: NOW },
    { id: 't2', establishmentId: 'est-1', employeeId: 'wai-2', kind: 'entrada', at: NOW },
    { id: 't3', establishmentId: 'est-2', employeeId: 'wai-1', kind: 'entrada', at: NOW },
  ],
  shifts: [
    { id: 'sh1', establishmentId: 'est-1', employeeId: 'wai-1', date: '2026-12-30', start: '17:00', end: '23:00', kind: 'work', status: 'scheduled', note: null },
    { id: 'sh2', establishmentId: 'est-1', employeeId: 'wai-2', date: '2026-12-30', start: '17:00', end: '23:00', kind: 'work', status: 'scheduled', note: null },
    { id: 'sh3', establishmentId: 'est-2', employeeId: 'wai-1', date: '2026-12-30', start: '17:00', end: '23:00', kind: 'work', status: 'scheduled', note: null },
  ],
  tasks: [
    { id: 'k1', establishmentId: 'est-1', assigneeEmployeeId: 'wai-1', title: 'Repor guardanapos', status: 'aberta', dueAt: null },
    { id: 'k2', establishmentId: 'est-1', assigneeEmployeeId: 'wai-2', title: 'Limpar balcão', status: 'aberta', dueAt: null },
    { id: 'k3', establishmentId: 'est-1', assigneeEmployeeId: '', assigneeRoleId: 'waiter', title: 'Conferir mesas', status: 'aberta', dueAt: null },
    { id: 'k4', establishmentId: 'est-1', assigneeEmployeeId: '', assigneeRoleId: 'cook', title: 'Limpar fogão', status: 'aberta', dueAt: null },
  ],
  announcements: [
    { id: 'a1', establishmentId: 'est-1', title: 'Todos', body: '', audience: 'todos', publishedAt: NOW },
    { id: 'a2', establishmentId: 'est-1', title: 'Garçons', body: '', audience: 'cargo', roleIds: ['waiter'], publishedAt: NOW },
    { id: 'a3', establishmentId: 'est-1', title: 'Cozinha', body: '', audience: 'cargo', roleIds: ['cook'], publishedAt: NOW },
    { id: 'a4', establishmentId: 'est-1', title: 'Só Maria', body: '', audience: 'funcionario', employeeIds: ['wai-2'], publishedAt: NOW },
    { id: 'a5', establishmentId: 'est-2', title: 'Outro bar', body: '', audience: 'todos', publishedAt: NOW },
  ],
  requests: [
    { id: 'r1', establishmentId: 'est-1', employeeId: 'wai-1', kind: 'folga', status: 'pendente', createdAt: NOW },
    { id: 'r2', establishmentId: 'est-1', employeeId: 'wai-2', kind: 'folga', status: 'pendente', createdAt: NOW },
  ],
  sales: [
    { id: 's1', establishmentId: 'est-1', employeeId: 'wai-1', amountCents: 5000, at: NOW },
    { id: 's2', establishmentId: 'est-1', employeeId: 'wai-2', amountCents: 9000, at: NOW },
  ],
  commissions: [
    { id: 'c1', establishmentId: 'est-1', employeeId: 'wai-1', amountCents: 500, kind: 'comissao', at: NOW },
    { id: 'c2', establishmentId: 'est-1', employeeId: 'wai-2', amountCents: 900, kind: 'gorjeta', at: NOW },
  ],
  establishmentRevenueCents: 999_900,
  ownCashCents: 12_300,
}

describe('Brubar Equipe Fase 3 — portal do funcionário', () => {
  it('não-Premium bloqueia antes de qualquer dado', () => {
    for (const plan of ['Essencial', 'Pro', null, undefined]) {
      const portal = buildEmployeePortal(team(), 'wai-1', plan, data)
      expect(portal).toEqual({ blocked: true, reason: 'sem_premium', sections: [] })
    }
    expect(buildEmployeePortal(team(), 'wai-1', 'Premium', data, 'DISABLED').blocked).toBe(true)
  })

  it('garçom vê só dados próprios, sem faturamento geral nem caixa', () => {
    const portal = buildEmployeePortal(team(), 'wai-1', 'Premium', data)
    if (portal.blocked) throw new Error('portal bloqueado')
    expect(portal.employee.name).toBe('Lucas Garçom')
    expect(portal.timeEntries.map((t) => t.id)).toEqual(['t1'])
    expect(portal.shifts.map((sh) => sh.id)).toEqual(['sh1'])
    expect(portal.tasks.map((t) => t.id)).toEqual(['k1', 'k3'])
    expect(portal.requests.map((r) => r.id)).toEqual(['r1'])
    expect(portal.announcements.map((a) => a.id).sort()).toEqual(['a1', 'a2'])
    expect(portal.performance).toEqual({
      salesCount: 1, ownSalesCents: 5000,
      establishmentRevenueCents: null, ownCashCents: null,
    })
    expect(portal.commissions).toEqual({
      entries: [expect.objectContaining({ id: 'c1' })], totalCents: 500,
    })
    expect(JSON.stringify(portal)).not.toContain('Maria')
    expect(JSON.stringify(portal)).not.toContain('999900')
  })

  it('caixa vê próprio caixa, não faturamento geral; dono vê geral', () => {
    const cashier = buildEmployeePortal(team(), 'cash-1', 'Premium', data)
    if (cashier.blocked) throw new Error('portal bloqueado')
    expect(cashier.performance.ownCashCents).toBe(12_300)
    expect(cashier.performance.establishmentRevenueCents).toBeNull()

    const boss = buildEmployeePortal(team(), 'own-1', 'Premium', data)
    if (boss.blocked) throw new Error('portal bloqueado')
    expect(boss.performance.establishmentRevenueCents).toBe(999_900)
  })

  it('cozinheiro sem valores: sem comissões e sem vendas em reais', () => {
    const portal = buildEmployeePortal(team(), 'cook-1', 'Premium', data)
    if (portal.blocked) throw new Error('portal bloqueado')
    expect(portal.sections.map((s) => s.key)).not.toContain('comissoes')
    expect(portal.commissions).toBeNull()
    expect(portal.performance.ownSalesCents).toBeNull()
    expect(portal.announcements.map((a) => a.id).sort()).toEqual(['a1', 'a3'])
  })

  it('seções do garçom cobrem jornada a solicitações', () => {
    const actor: Actor = { employeeId: 'wai-1', role: SYSTEM_ROLES.find((r) => r.id === 'waiter')!, active: true }
    expect(portalSections(actor).map((s) => s.key)).toEqual([
      'jornada', 'ponto', 'escala', 'tarefas', 'desempenho', 'comissoes', 'comunicados', 'solicitacoes',
    ])
    expect(portalSections(null)).toEqual([])
    expect(portalSections({ ...actor, active: false })).toEqual([])
  })

  it('desligado, convidado e inexistente: mesmo bloqueio, sem vazar', () => {
    let state = team()
    state = createEmployee(owner, state, { id: 'new-1', name: 'Novo', email: 'n@bar.com', roleId: 'waiter', schedule }, NOW).state
    state = deactivateEmployee(owner, state, 'wai-1', NOW).state
    for (const id of ['wai-1', 'new-1', 'fantasma']) {
      expect(buildEmployeePortal(state, id, 'Premium', data))
        .toEqual({ blocked: true, reason: 'sem_acesso', sections: [] })
    }
  })

  it('sem dados não inventa métrica', () => {
    const portal = buildEmployeePortal(team(), 'wai-1', 'Premium')
    if (portal.blocked) throw new Error('portal bloqueado')
    expect(portal.performance).toEqual({
      salesCount: 0, ownSalesCents: 0, establishmentRevenueCents: null, ownCashCents: null,
    })
    expect(portal.commissions).toEqual({ entries: [], totalCents: 0 })
    expect(portal.tasks).toEqual([])
  })
})
