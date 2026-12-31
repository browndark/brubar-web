import { describe, expect, it } from 'vitest'
import { SYSTEM_ROLES, can, equipeAvailable, type Actor } from './equipe'
import {
  actorFromEmployee, createCustomRole, createEmployee, createTeamState,
  type TeamState, type WorkSchedule,
} from './equipe-funcionarios'
import { buildEmployeePortal, type PortalData } from './equipe-portal'
import {
  createPontoEscalasState, createShift, recordTimeEntry, visibleShifts, workedMinutes,
} from './equipe-ponto-escalas'
import {
  completeTask, createTask, createTarefasComunicadosState, markAnnouncementRead,
  publishAnnouncement, visibleAnnouncements, visibleTasks,
} from './equipe-tarefas-comunicados'
import {
  commissionSummary, createComissoesState, createCommissionRule, performanceSummary,
  recordSaleCommission, type PerformanceFacts,
} from './equipe-comissoes-desempenho'
import { SUBSCRIPTION_PLANS } from './subscription-plans'

const NOW = '2026-12-29T20:00:00.000Z'
const PERIOD = { from: '2026-12-01T00:00:00.000Z', to: '2027-01-01T00:00:00.000Z' }
const schedule: WorkSchedule = {
  dailyHours: 6, weeklyHours: 36, shiftStart: '17:00', shiftEnd: '23:00',
  breakMinutes: 30, daysOfWeek: [1, 2, 3, 4, 5, 6],
}
const role = (id: string) => SYSTEM_ROLES.find((r) => r.id === id)!
const owner: Actor = { employeeId: 'own-1', role: role('owner'), active: true }
const manager: Actor = { employeeId: 'mgr-1', role: role('manager'), active: true }
const waiter: Actor = { employeeId: 'wai-1', role: role('waiter'), active: true }

/** Monta a equipe completa: dono, gerente, garçom, cargo personalizado. */
// Ativação de fixture: em produção quem ativa é o aceite do convite
// (senha definida); reactivateEmployee só vale para desativado.
const activate = (state: TeamState, id: string): TeamState => ({
  ...state,
  employees: state.employees.map((e) => (e.id === id ? { ...e, status: 'active' as const } : e)),
})

function fullTeam(): TeamState {
  let state = createTeamState('est-1')
  for (const [id, name, roleId] of [
    ['own-1', 'Bruno', 'owner'], ['mgr-1', 'Gerente', 'manager'], ['wai-1', 'Lucas', 'waiter'],
  ] as const) {
    state = createEmployee(owner, state, { id, name, email: `${id}@bar.com`, roleId, schedule }, NOW).state
    state = activate(state, id)
  }
  state = createCustomRole(owner, state, {
    id: 'garcom-senior', name: 'Garçom Sênior',
    permissions: ['tables.view', 'orders.create', 'discounts.apply'],
  }, NOW).state
  return state
}

describe('Brubar Equipe Fase 7 — homologação integrada do domínio', () => {
  it('ponta a ponta: equipe → portal → ponto/escala → tarefa/comunicado → comissão/desempenho', () => {
    const team = fullTeam()

    // Cargos e permissões
    expect(team.roles.some((r) => r.id === 'garcom-senior')).toBe(true)
    const lucas = actorFromEmployee(team, 'wai-1')!
    expect(can(lucas, 'tables.view')).toBe(true)
    expect(can(lucas, 'revenue.view')).toBe(false)

    // Ponto e escala
    let ponto = createPontoEscalasState('est-1')
    ponto = createShift(manager, team, ponto, {
      id: 's1', employeeId: 'wai-1', date: '2026-12-29', start: '17:00', end: '23:00',
    }, NOW).state
    expect(visibleShifts(waiter, ponto).map((s) => s.id)).toEqual(['s1'])
    for (const [id, kind, at] of [
      ['p1', 'clock_in', '2026-12-29T20:00:00.000Z'],
      ['p2', 'break_start', '2026-12-29T22:00:00.000Z'],
      ['p3', 'break_end', '2026-12-29T22:30:00.000Z'],
      ['p4', 'clock_out', '2026-12-30T02:00:00.000Z'],
    ] as const) {
      ponto = recordTimeEntry(waiter, team, ponto, {
        id, employeeId: 'wai-1', kind, clientAt: at, source: 'online', idempotencyKey: `k-${id}`,
      }, at).state
    }
    expect(workedMinutes(ponto, 'wai-1')).toBe(330)

    // Tarefa e comunicado
    let tarefas = createTarefasComunicadosState('est-1')
    tarefas = createTask(manager, team, tarefas, {
      id: 't1', title: 'Conferir mesas', assignee: { type: 'employee', id: 'wai-1' },
      dueAt: '2026-12-29T23:00:00.000Z',
    }, NOW).state
    expect(visibleTasks(waiter, team, tarefas)).toHaveLength(1)
    tarefas = completeTask(waiter, team, tarefas, 't1', '2026-12-29T21:00:00.000Z').state
    expect(tarefas.tasks[0].status).toBe('completed')
    tarefas = publishAnnouncement(manager, team, tarefas, {
      id: 'a1', title: 'Feriado', body: 'Abriremos normal',
      audience: { type: 'all', id: null }, requiresReadConfirmation: true,
    }, NOW).state
    expect(visibleAnnouncements(waiter, team, tarefas, NOW)).toHaveLength(1)
    tarefas = markAnnouncementRead(waiter, team, tarefas, 'a1', NOW).state
    expect(tarefas.announcements[0].reads.map((r) => r.employeeId)).toContain('wai-1')

    // Comissão e desempenho a partir de venda real paga
    let comissoes = createComissoesState('est-1')
    comissoes = createCommissionRule(manager, team, comissoes, {
      id: 'r1', target: { type: 'role', id: 'waiter' }, kind: 'percent', percent: 5,
      effectiveFrom: PERIOD.from,
    }, NOW).state
    const sale = {
      id: 'v1', establishmentId: 'est-1', employeeId: 'wai-1', amountCents: 20000,
      status: 'paid' as const, soldAt: '2026-12-29T21:30:00.000Z',
    }
    comissoes = recordSaleCommission(manager, team, comissoes, sale, NOW).state
    expect(commissionSummary(waiter, team, comissoes, PERIOD).netCents).toBe(1000)

    const facts: PerformanceFacts = {
      sales: [sale],
      attendances: [{ id: 'at1', establishmentId: 'est-1', employeeId: 'wai-1', completedAt: sale.soldAt }],
      tasks: tarefas.tasks,
      workedMinutes: [{ establishmentId: 'est-1', employeeId: 'wai-1', at: sale.soldAt, minutes: 330 }],
    }
    const perf = performanceSummary(waiter, team, comissoes, facts, PERIOD)
    expect(perf.salesCount).toBe(1)
    expect(perf.averageTicketCents).toBe(20000)
    expect(perf.tasksCompleted).toBe(1)
    expect(perf.workedMinutes).toBe(330)
    expect(perf.commissionNetCents).toBe(1000)

    // Portal monta só com o que é do Lucas, sem faturamento geral
    const portalData: PortalData = {
      timeEntries: ponto.entries.map((e) => ({
        id: e.id, establishmentId: 'est-1', employeeId: e.employeeId,
        kind: ({ clock_in: 'entrada', break_start: 'intervalo_inicio', break_end: 'intervalo_fim', clock_out: 'saida' } as const)[e.kind],
        at: e.serverAt ?? NOW,
      })),
      tasks: tarefas.tasks.map((t) => ({
        id: t.id, establishmentId: 'est-1', assigneeEmployeeId: 'wai-1',
        title: t.title, status: 'concluida' as const, dueAt: t.dueAt,
      })),
      announcements: tarefas.announcements.map((a) => ({
        id: a.id, establishmentId: 'est-1', title: a.title, body: a.body,
        audience: 'todos' as const, publishedAt: a.publishedAt,
      })),
      requests: [],
      sales: [{ id: sale.id, establishmentId: 'est-1', employeeId: 'wai-1', amountCents: sale.amountCents, at: sale.soldAt }],
      commissions: comissoes.entries.map((c) => ({
        id: c.id, establishmentId: 'est-1', employeeId: c.employeeId,
        amountCents: c.amountCents, kind: 'comissao' as const, at: c.createdAt,
      })),
      establishmentRevenueCents: 999_900,
      ownCashCents: null,
    }
    const portal = buildEmployeePortal(team, 'wai-1', 'Premium', portalData)
    if (portal.blocked) throw new Error('portal bloqueado no Premium')
    expect(portal.timeEntries).toHaveLength(4)
    expect(portal.commissions?.totalCents).toBe(1000)
    expect(portal.performance.establishmentRevenueCents).toBeNull()
    expect(JSON.stringify(portal)).not.toContain('999900')
  })

  it('downgrade bloqueia acesso e preserva todo o histórico', () => {
    const team = fullTeam()
    let comissoes = createComissoesState('est-1')
    comissoes = createCommissionRule(manager, team, comissoes, {
      id: 'r1', target: { type: 'role', id: 'waiter' }, kind: 'percent', percent: 5,
      effectiveFrom: PERIOD.from,
    }, NOW).state
    comissoes = recordSaleCommission(manager, team, comissoes, {
      id: 'v1', establishmentId: 'est-1', employeeId: 'wai-1', amountCents: 20000,
      status: 'paid', soldAt: '2026-12-29T21:30:00.000Z',
    }, NOW).state

    const empty: PortalData = {
      timeEntries: [], tasks: [], announcements: [], requests: [],
      sales: [], commissions: [], establishmentRevenueCents: null, ownCashCents: null,
    }
    // Downgrade Premium → Pro/Essencial: acesso bloqueado antes de qualquer dado.
    for (const plan of ['Pro', 'Essencial', null]) {
      expect(buildEmployeePortal(team, 'wai-1', plan, empty))
        .toEqual({ blocked: true, reason: 'sem_premium', sections: [] })
      expect(equipeAvailable(plan)).toBe(false)
    }
    // Histórico intacto: nada foi apagado pelo downgrade.
    expect(team.employees).toHaveLength(3)
    expect(comissoes.entries).toHaveLength(1)
    expect(commissionSummary(waiter, team, comissoes, PERIOD).netCents).toBe(1000)
    // Upgrade de volta reabre com o mesmo histórico.
    expect(buildEmployeePortal(team, 'wai-1', 'Premium', empty).blocked).toBe(false)
  })

  it('feature continua FUTURE, só no Premium, desligada até homologação', () => {
    const premium = SUBSCRIPTION_PLANS.find((p) => p.name === 'Premium')!
    const feature = premium.features.find((f) => f.key === 'brubar_equipe')
    expect(feature?.status).toBe('FUTURE')
    for (const plan of SUBSCRIPTION_PLANS.filter((p) => p.name !== 'Premium')) {
      expect(plan.features.some((f) => (f.key as string) === 'brubar_equipe')).toBe(false)
    }
    expect(equipeAvailable('Premium', 'DISABLED')).toBe(false)
  })
})
