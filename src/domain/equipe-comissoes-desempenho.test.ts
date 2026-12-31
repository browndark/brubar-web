import { describe, expect, it } from 'vitest'
import { SYSTEM_ROLES, type Actor } from './equipe'
import { createCustomRole, createEmployee, createTeamState, type TeamState, type WorkSchedule } from './equipe-funcionarios'
import {
  commissionSummary, createComissoesState, createCommissionRule, deactivateCommissionRule,
  performanceSummary, recordSaleCommission, reverseSaleCommission,
  teamCommissionSummary, teamPerformanceSummary,
  type AttributedSale, type ComissoesState, type PerformanceFacts,
} from './equipe-comissoes-desempenho'
import type { TeamTask } from './equipe-tarefas-comunicados'

const NOW = '2026-12-29T20:00:00.000Z'
const PERIOD = { from: '2026-12-01T00:00:00.000Z', to: '2027-01-01T00:00:00.000Z' }
const schedule: WorkSchedule = {
  dailyHours: 6, weeklyHours: 36, shiftStart: '17:00', shiftEnd: '23:00',
  breakMinutes: 30, daysOfWeek: [1, 2, 3, 4, 5, 6],
}
const role = (id: string) => SYSTEM_ROLES.find((r) => r.id === id)!
const owner: Actor = { employeeId: 'own-1', role: role('owner'), active: true }
const manager: Actor = { employeeId: 'mgr-1', role: role('manager'), active: true }
const supervisor: Actor = { employeeId: 'sup-1', role: role('supervisor'), active: true }
const waiter: Actor = { employeeId: 'wai-1', role: role('waiter'), active: true }
const waiter2: Actor = { employeeId: 'wai-2', role: role('waiter'), active: true }
const cook: Actor = { employeeId: 'cook-1', role: role('cook'), active: true }

// Ativação de fixture: em produção quem ativa é o aceite do convite
// (senha definida); reactivateEmployee só vale para desativado.
const activate = (state: TeamState, id: string): TeamState => ({
  ...state,
  employees: state.employees.map((e) => (e.id === id ? { ...e, status: 'active' as const } : e)),
})

function team(): TeamState {
  let state = createTeamState('est-1')
  for (const [id, name, roleId] of [
    ['own-1', 'Bruno', 'owner'], ['mgr-1', 'Gerente', 'manager'], ['sup-1', 'Super', 'supervisor'],
    ['wai-1', 'Lucas', 'waiter'], ['wai-2', 'Ana', 'waiter'], ['cook-1', 'Caio', 'cook'],
  ] as const) {
    state = createEmployee(owner, state, { id, name, email: `${id}@bar.com`, roleId, schedule }, NOW).state
    state = activate(state, id)
  }
  return state
}

const sale = (id: string, employeeId: string, amountCents: number, extra: Partial<AttributedSale> = {}): AttributedSale => ({
  id, establishmentId: 'est-1', employeeId, amountCents, status: 'paid',
  soldAt: '2026-12-20T22:00:00.000Z', ...extra,
})

function withWaiterRule(t: TeamState): ComissoesState {
  return createCommissionRule(manager, t, createComissoesState('est-1'), {
    id: 'r1', target: { type: 'role', id: 'waiter' }, kind: 'percent', percent: 5,
    effectiveFrom: '2026-12-01T00:00:00.000Z',
  }, NOW).state
}

describe('Brubar Equipe Fase 6 — comissões', () => {
  it('percentual por cargo e fixa por funcionário; funcionário vence cargo', () => {
    const t = team()
    let s = withWaiterRule(t)
    s = createCommissionRule(manager, t, s, {
      id: 'r2', target: { type: 'employee', id: 'wai-1' }, kind: 'fixed_per_sale', fixedCents: 300,
      effectiveFrom: '2026-12-01T00:00:00.000Z',
    }, NOW).state
    const lucas = recordSaleCommission(manager, t, s, sale('s1', 'wai-1', 10000), NOW)
    expect(lucas.entry?.amountCents).toBe(300)
    s = lucas.state
    const ana = recordSaleCommission(manager, t, s, sale('s2', 'wai-2', 10000), NOW)
    expect(ana.entry?.amountCents).toBe(500)
    expect(commissionSummary(waiter, t, ana.state, PERIOD).netCents).toBe(300)
    expect(commissionSummary(waiter2, t, ana.state, PERIOD).netCents).toBe(500)
  })

  it('idempotente por venda; sem regra ou venda não paga não gera', () => {
    const t = team()
    const s = withWaiterRule(t)
    const first = recordSaleCommission(manager, t, s, sale('s1', 'wai-1', 10000), NOW)
    const again = recordSaleCommission(manager, t, first.state, sale('s1', 'wai-1', 10000), NOW)
    expect(again.duplicate).toBe(true)
    expect(again.state.entries).toHaveLength(1)
    expect(() => recordSaleCommission(manager, t, s, sale('s2', 'wai-1', 10000, { status: 'cancelled' }), NOW)).toThrow()
    const noRule = recordSaleCommission(manager, t, createComissoesState('est-1'), sale('s3', 'wai-1', 10000), NOW)
    expect(noRule.entry).toBeNull()
    expect(noRule.state.entries).toEqual([])
  })

  it('estorno reverte uma vez só e sai do líquido do período', () => {
    const t = team()
    let s = withWaiterRule(t)
    s = recordSaleCommission(manager, t, s, sale('s1', 'wai-1', 10000), NOW).state
    s = recordSaleCommission(manager, t, s, sale('s2', 'wai-1', 20000), NOW).state
    expect(commissionSummary(waiter, t, s, PERIOD).netCents).toBe(1500)
    expect(() => reverseSaleCommission(waiter, t, s, 's1', 'refunded', NOW)).toThrow()
    const reversed = reverseSaleCommission(manager, t, s, 's1', 'refunded', NOW)
    expect(reversed.entry?.status).toBe('reversed')
    const again = reverseSaleCommission(manager, t, reversed.state, 's1', 'refunded', NOW)
    expect(again.duplicate).toBe(true)
    const summary = commissionSummary(waiter, t, again.state, PERIOD)
    expect(summary.netCents).toBe(1000)
    expect(summary.reversedCents).toBe(500)
    expect(summary.salesCount).toBe(1)
  })

  it('período filtra e regra fora da vigência não vale', () => {
    const t = team()
    let s = createCommissionRule(manager, t, createComissoesState('est-1'), {
      id: 'r1', target: { type: 'role', id: 'waiter' }, kind: 'percent', percent: 10,
      effectiveFrom: '2026-12-10T00:00:00.000Z', effectiveTo: '2026-12-20T00:00:00.000Z',
    }, NOW).state
    const before = recordSaleCommission(manager, t, s, sale('s0', 'wai-1', 10000, { soldAt: '2026-12-05T22:00:00.000Z' }), NOW)
    expect(before.entry).toBeNull()
    s = recordSaleCommission(manager, t, s, sale('s1', 'wai-1', 10000, { soldAt: '2026-12-15T22:00:00.000Z' }), NOW).state
    expect(commissionSummary(waiter, t, s, PERIOD).netCents).toBe(1000)
    expect(commissionSummary(waiter, t, s, { from: '2026-11-01T00:00:00.000Z', to: '2026-12-01T00:00:00.000Z' }).netCents).toBe(0)
    s = deactivateCommissionRule(manager, t, s, 'r1', NOW).state
    expect(recordSaleCommission(manager, t, s, sale('s2', 'wai-1', 10000, { soldAt: '2026-12-16T22:00:00.000Z' }), NOW).entry).toBeNull()
  })

  it('ninguém cria a própria comissão; garçom e supervisor não configuram', () => {
    const t = team()
    const s = createComissoesState('est-1')
    expect(() => createCommissionRule(manager, t, s, {
      id: 'r1', target: { type: 'employee', id: 'mgr-1' }, kind: 'percent', percent: 5,
      effectiveFrom: PERIOD.from,
    }, NOW)).toThrow()
    expect(() => createCommissionRule(manager, t, s, {
      id: 'r1', target: { type: 'role', id: 'manager' }, kind: 'percent', percent: 5,
      effectiveFrom: PERIOD.from,
    }, NOW)).toThrow()
    expect(() => createCommissionRule(waiter, t, s, {
      id: 'r1', target: { type: 'role', id: 'waiter' }, kind: 'percent', percent: 5,
      effectiveFrom: PERIOD.from,
    }, NOW)).toThrow()
    // Supervisor tem performance.view, mas não relatório financeiro.
    expect(() => createCommissionRule(supervisor, t, s, {
      id: 'r1', target: { type: 'role', id: 'waiter' }, kind: 'percent', percent: 5,
      effectiveFrom: PERIOD.from,
    }, NOW)).toThrow()
    expect(() => createCommissionRule(manager, t, s, {
      id: 'r1', target: { type: 'role', id: 'waiter' }, kind: 'percent', percent: 101,
      effectiveFrom: PERIOD.from,
    }, NOW)).toThrow()
  })

  it('funcionário só vê a própria; time exige relatório financeiro', () => {
    const t = team()
    let s = withWaiterRule(t)
    s = recordSaleCommission(manager, t, s, sale('s1', 'wai-2', 10000), NOW).state
    expect(() => commissionSummary(waiter, t, s, PERIOD, 'wai-2')).toThrow()
    expect(() => teamCommissionSummary(supervisor, t, s, PERIOD)).toThrow()
    const teamSummary = teamCommissionSummary(manager, t, s, PERIOD)
    expect(teamSummary.find((x) => x.employeeId === 'wai-2')?.netCents).toBe(500)
    expect(() => recordSaleCommission(manager, t, s, sale('s9', 'wai-1', 1000, { establishmentId: 'est-2' }), NOW)).toThrow()
    expect(() => commissionSummary(manager, t, s, { from: '2020-01-01T00:00:00.000Z', to: '2027-01-01T00:00:00.000Z' })).toThrow(/366/)
    const forged: Actor = { employeeId: 'wai-1', role: role('manager'), active: true }
    expect(() => commissionSummary(forged, t, s, PERIOD, 'wai-2')).toThrow()
  })
})

describe('Brubar Equipe Fase 6 — desempenho', () => {
  const task = (id: string, completedBy: string, completedAt: string, dueAt: string): TeamTask => ({
    id, establishmentId: 'est-1', title: id, description: '',
    assignee: { type: 'employee', id: completedBy }, priority: 'normal', dueAt,
    status: 'completed', requiresConfirmation: false, createdBy: 'mgr-1',
    createdAt: PERIOD.from, startedAt: completedAt, startedBy: completedBy,
    completedAt, completedBy, confirmedBy: null, confirmedAt: null,
    rejectionNote: null, cancelledBy: null, cancelledAt: null,
  })

  function facts(): PerformanceFacts {
    return {
      sales: [
        sale('s1', 'wai-1', 10000), sale('s2', 'wai-1', 20000),
        sale('s3', 'wai-1', 99900, { status: 'refunded' }),
        sale('s4', 'wai-2', 50000),
        sale('s5', 'wai-1', 70000, { establishmentId: 'est-2' }),
      ],
      attendances: [
        { id: 'a1', establishmentId: 'est-1', employeeId: 'wai-1', completedAt: '2026-12-20T22:30:00.000Z' },
        { id: 'a2', establishmentId: 'est-1', employeeId: 'wai-1', completedAt: '2026-12-20T23:00:00.000Z' },
        { id: 'a3', establishmentId: 'est-1', employeeId: 'wai-2', completedAt: '2026-12-20T23:00:00.000Z' },
      ],
      tasks: [
        task('t1', 'wai-1', '2026-12-20T21:00:00.000Z', '2026-12-20T22:00:00.000Z'),
        task('t2', 'wai-1', '2026-12-20T23:30:00.000Z', '2026-12-20T22:00:00.000Z'),
        task('t3', 'wai-2', '2026-12-20T21:00:00.000Z', '2026-12-20T22:00:00.000Z'),
      ],
      workedMinutes: [
        { establishmentId: 'est-1', employeeId: 'wai-1', at: '2026-12-20T23:59:00.000Z', minutes: 360 },
        { establishmentId: 'est-1', employeeId: 'wai-2', at: '2026-12-20T23:59:00.000Z', minutes: 300 },
      ],
    }
  }

  it('só dados reais próprios: venda estornada e outro bar fora, ticket real', () => {
    const t = team()
    let s = withWaiterRule(t)
    s = recordSaleCommission(manager, t, s, sale('s1', 'wai-1', 10000), NOW).state
    s = recordSaleCommission(manager, t, s, sale('s2', 'wai-1', 20000), NOW).state
    const own = performanceSummary(waiter, t, s, facts(), PERIOD)
    expect(own.salesCount).toBe(2)
    expect(own.salesAmountCents).toBe(30000)
    expect(own.averageTicketCents).toBe(15000)
    expect(own.attendancesCount).toBe(2)
    expect(own.tasksCompleted).toBe(2)
    expect(own.tasksCompletedOnTime).toBe(1)
    expect(own.workedMinutes).toBe(360)
    expect(own.commissionNetCents).toBe(1500)
    expect(JSON.stringify(own)).not.toContain('50000')
  })

  it('sem dado não inventa: ticket nulo e contagens zero', () => {
    const t = team()
    const empty: PerformanceFacts = { sales: [], attendances: [], tasks: [], workedMinutes: [] }
    const own = performanceSummary(waiter, t, createComissoesState('est-1'), empty, PERIOD)
    expect(own.salesCount).toBe(0)
    expect(own.averageTicketCents).toBeNull()
    expect(own.salesAmountCents).toBe(0)
    expect(own.commissionNetCents).toBe(0)
  })

  it('gestor vê time; supervisor sem valores em reais; garçom não vê colega', () => {
    const t = team()
    const s = withWaiterRule(t)
    expect(() => performanceSummary(waiter, t, s, facts(), PERIOD, 'wai-2')).toThrow()
    expect(() => teamPerformanceSummary(waiter, t, s, facts(), PERIOD)).toThrow()
    const sup = performanceSummary(supervisor, t, s, facts(), PERIOD, 'wai-1')
    expect(sup.salesCount).toBe(2)
    expect(sup.tasksCompleted).toBe(2)
    expect(sup.salesAmountCents).toBeNull()
    expect(sup.averageTicketCents).toBeNull()
    expect(sup.commissionNetCents).toBeNull()
    const teamSummary = teamPerformanceSummary(manager, t, s, facts(), PERIOD)
    expect(teamSummary.find((x) => x.employeeId === 'wai-2')?.salesAmountCents).toBe(50000)
    expect(teamSummary.find((x) => x.employeeId === 'wai-1')?.workedMinutes).toBe(360)
  })

  it('só ver relatório financeiro não cria regra; cozinheiro não vê valor próprio em reais', () => {
    let t = team()
    t = createCustomRole(owner, t, {
      id: 'leitor-financeiro', name: 'Leitor financeiro',
      permissions: ['reports.financial.view', 'performance.view'],
    }, NOW).state
    t = createEmployee(owner, t, {
      id: 'view-1', name: 'Vera', email: 'vera@bar.com', roleId: 'leitor-financeiro', schedule,
    }, NOW).state
    t = activate(t, 'view-1')
    const viewer: Actor = {
      employeeId: 'view-1', active: true,
      role: t.roles.find((r) => r.id === 'leitor-financeiro')!,
    }
    expect(() => createCommissionRule(viewer, t, createComissoesState('est-1'), {
      id: 'r-view', target: { type: 'role', id: 'waiter' }, kind: 'percent', percent: 5,
      effectiveFrom: PERIOD.from,
    }, NOW)).toThrow()
    const own = performanceSummary(cook, t, createComissoesState('est-1'), {
      sales: [sale('sc1', 'cook-1', 12345)], attendances: [], tasks: [], workedMinutes: [],
    }, PERIOD)
    expect(own.salesCount).toBe(1)
    expect(own.salesAmountCents).toBeNull()
    expect(own.commissionNetCents).toBeNull()
  })
})
