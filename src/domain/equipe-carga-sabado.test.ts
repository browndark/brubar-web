// Brubar Equipe — carga de sábado à noite (domínio puro).
//
// Simula o pico de um bar grande: muitos funcionários batendo ponto,
// escalas, tarefas do salão/cozinha e milhares de vendas gerando
// comissão, fechando com resumo do time, desempenho e portal.
// Não mede banco/rede: o gargalo conhecido de load/save do agregado
// inteiro está documentado em docs/BRUBAR_EQUIPE_HOMOLOGACAO.md.
// O teto de tempo é generoso de propósito (CI lento não pode quebrar);
// o valor está nas contagens exatas e no tempo impresso para comparar.

import { describe, expect, it } from 'vitest'
import { SYSTEM_ROLES, type Actor } from './equipe'
import {
  createEmployee, createTeamState, type TeamState, type WorkSchedule,
} from './equipe-funcionarios'
import {
  createPontoEscalasState, createShift, recordTimeEntry, workedMinutes,
  type PontoEscalasState,
} from './equipe-ponto-escalas'
import {
  completeTask, createTask, createTarefasComunicadosState, visibleTasks,
  type TarefasComunicadosState,
} from './equipe-tarefas-comunicados'
import {
  createComissoesState, createCommissionRule, recordSaleCommission,
  teamCommissionSummary, teamPerformanceSummary, type ComissoesState,
} from './equipe-comissoes-desempenho'
import { buildEmployeePortal } from './equipe-portal'

const schedule: WorkSchedule = {
  dailyHours: 8, weeklyHours: 44, shiftStart: '17:00', shiftEnd: '01:00',
  breakMinutes: 60, daysOfWeek: [2, 3, 4, 5, 6],
}
const role = (id: string) => SYSTEM_ROLES.find((r) => r.id === id)!
const owner: Actor = { employeeId: 'own-1', role: role('owner'), active: true }
const manager: Actor = { employeeId: 'mgr-1', role: role('manager'), active: true }

const WAITERS = 48
const COOKS = 16
const CASHIERS = 14
const SALES = 3000
const TASKS = 320

function buildTeam(): { team: TeamState; waiterIds: string[]; allIds: string[] } {
  let team = createTeamState('est-1')
  const add = (id: string, name: string, roleId: string) => {
    team = createEmployee(owner, team, {
      id, name, email: `${id}@bar.com`, roleId, schedule,
    }, '2026-12-26T12:00:00.000Z').state
  }
  add('own-1', 'Dona', 'owner')
  add('mgr-1', 'Gerente', 'manager')
  const waiterIds: string[] = []
  for (let i = 0; i < WAITERS; i += 1) {
    add(`wai-${i}`, `Garçom ${i}`, 'waiter')
    waiterIds.push(`wai-${i}`)
  }
  for (let i = 0; i < COOKS; i += 1) add(`cook-${i}`, `Cozinheiro ${i}`, 'cook')
  for (let i = 0; i < CASHIERS; i += 1) add(`cas-${i}`, `Caixa ${i}`, 'cashier')
  // Fixture: ativação real é pelo aceite do convite.
  team = {
    ...team,
    employees: team.employees.map((e) => ({ ...e, status: 'active' as const })),
  }
  return { team, waiterIds, allIds: team.employees.map((e) => e.id) }
}

describe('Brubar Equipe — carga de sábado à noite (domínio)', () => {
  it('80 funcionários, ponto/escala/tarefas e 3.000 comissões fecham exatos e rápidos', () => {
    const started = performance.now()
    const { team, waiterIds, allIds } = buildTeam()
    expect(allIds).toHaveLength(80)

    // Ponto: todo mundo entra 17h, intervalo 21h-22h, sai 01h (420 min).
    let ponto: PontoEscalasState = createPontoEscalasState('est-1')
    const punches = [
      ['clock_in', '2026-12-26T20:00:00.000Z'],
      ['break_start', '2026-12-27T00:00:00.000Z'],
      ['break_end', '2026-12-27T01:00:00.000Z'],
      ['clock_out', '2026-12-27T04:00:00.000Z'],
    ] as const
    for (const employeeId of allIds) {
      const employee = team.employees.find((e) => e.id === employeeId)!
      const actor: Actor = { employeeId, role: role(employee.roleId), active: true }
      for (const [kind, at] of punches) {
        ponto = recordTimeEntry(actor, team, ponto, {
          id: `p-${employeeId}-${kind}`, employeeId, kind,
          clientAt: at, source: 'online', idempotencyKey: `k-${employeeId}-${kind}`,
        }, at).state
      }
    }
    expect(ponto.entries).toHaveLength(80 * 4)
    expect(workedMinutes(ponto, 'wai-0')).toBe(420)

    // Escalas do sábado para todo mundo.
    for (const employeeId of allIds) {
      ponto = createShift(manager, team, ponto, {
        id: `shift-${employeeId}`, employeeId,
        date: '2026-12-26', start: '17:00', end: '01:00',
      }, '2026-12-26T12:00:00.000Z').state
    }
    expect(ponto.shifts).toHaveLength(80)

    // Tarefas distribuídas aos garçons, metade concluída no pico.
    let tarefas: TarefasComunicadosState = createTarefasComunicadosState('est-1')
    for (let i = 0; i < TASKS; i += 1) {
      tarefas = createTask(manager, team, tarefas, {
        id: `task-${i}`, title: `Tarefa ${i}`,
        assignee: { type: 'employee', id: waiterIds[i % WAITERS] },
        dueAt: '2026-12-27T04:30:00.000Z',
      }, '2026-12-26T20:00:00.000Z').state
    }
    for (let i = 0; i < TASKS / 2; i += 1) {
      const assigneeId = waiterIds[i % WAITERS]
      tarefas = completeTask(
        { employeeId: assigneeId, role: role('waiter'), active: true },
        team, tarefas, `task-${i}`, '2026-12-27T02:00:00.000Z',
      ).state
    }
    expect(tarefas.tasks.filter((t) => t.status === 'completed')).toHaveLength(TASKS / 2)
    expect(visibleTasks(manager, team, tarefas)).toHaveLength(TASKS)

    // Comissões: 5% para garçom, 3.000 vendas pagas de R$ 100,00.
    let comissoes: ComissoesState = createComissoesState('est-1')
    comissoes = createCommissionRule(manager, team, comissoes, {
      id: 'rule-waiter', target: { type: 'role', id: 'waiter' },
      kind: 'percent', percent: 5, effectiveFrom: '2026-12-01T00:00:00.000Z',
    }, '2026-12-26T12:00:00.000Z').state
    for (let i = 0; i < SALES; i += 1) {
      const result = recordSaleCommission(manager, team, comissoes, {
        id: `sale-${i}`, establishmentId: 'est-1',
        employeeId: waiterIds[i % WAITERS], amountCents: 10_000,
        status: 'paid', soldAt: '2026-12-27T01:00:00.000Z',
      }, '2026-12-27T01:00:00.000Z')
      comissoes = result.state
    }
    expect(comissoes.entries).toHaveLength(SALES)

    // Fechamento: resumo do time + desempenho + portal de um garçom.
    const period = { from: '2026-12-26T00:00:00.000Z', to: '2026-12-28T00:00:00.000Z' }
    const summaries = teamCommissionSummary(manager, team, comissoes, period)
    expect(summaries).toHaveLength(80)
    expect(summaries.reduce((sum, s) => sum + s.netCents, 0)).toBe(SALES * 500)
    expect(summaries.reduce((sum, s) => sum + s.salesCount, 0)).toBe(SALES)

    const performanceRows = teamPerformanceSummary(manager, team, comissoes, {
      sales: comissoes.entries.map((entry) => ({
        id: entry.saleId, establishmentId: 'est-1', employeeId: entry.employeeId,
        amountCents: entry.saleAmountCents, status: 'paid' as const, soldAt: entry.soldAt,
      })),
      attendances: [],
      tasks: tarefas.tasks,
      workedMinutes: allIds.map((employeeId) => ({
        establishmentId: 'est-1', employeeId,
        at: '2026-12-27T04:00:00.000Z', minutes: 420,
      })),
    }, period)
    expect(performanceRows).toHaveLength(80)
    expect(performanceRows.reduce((sum, row) => sum + row.salesCount, 0)).toBe(SALES)
    expect(performanceRows.reduce((sum, row) => sum + row.tasksCompleted, 0)).toBe(TASKS / 2)

    const portal = buildEmployeePortal(team, 'wai-0', 'Premium', {
      timeEntries: ponto.entries.map((entry) => ({
        id: entry.id, establishmentId: 'est-1', employeeId: entry.employeeId,
        kind: 'entrada' as const, at: entry.serverAt ?? entry.clientAt,
      })),
      commissions: comissoes.entries.map((entry) => ({
        id: entry.id, establishmentId: 'est-1', employeeId: entry.employeeId,
        amountCents: entry.amountCents, kind: 'comissao' as const, at: entry.soldAt,
      })),
      establishmentRevenueCents: SALES * 10_000,
    }, 'AVAILABLE')
    expect(portal.blocked).toBe(false)
    if (!portal.blocked) {
      expect(portal.timeEntries).toHaveLength(4)
      expect(portal.performance.establishmentRevenueCents).toBeNull()
      expect(portal.commissions?.totalCents).toBeGreaterThan(0)
    }

    const elapsedMs = performance.now() - started
    console.info(`[carga-sabado] 80 funcionários, ${ponto.entries.length} pontos, `
      + `${TASKS} tarefas, ${SALES} comissões em ${Math.round(elapsedMs)}ms`)
    expect(elapsedMs).toBeLessThan(10_000)
  })
})
