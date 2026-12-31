import { describe, expect, it } from 'vitest'
import { SYSTEM_ROLES, type Actor } from './equipe'
import { createEmployee, createTeamState, type TeamState, type WorkSchedule } from './equipe-funcionarios'
import {
  announcementReadReport, cancelTask, completeTask, confirmTask, createTask,
  createTarefasComunicadosState, isTaskOverdue, markAnnouncementRead,
  publishAnnouncement, rejectTaskCompletion, startTask, taskSummary,
  visibleAnnouncements, visibleTasks, type TarefasComunicadosState,
} from './equipe-tarefas-comunicados'

const NOW = '2026-12-29T20:00:00.000Z'
const DUE = '2026-12-29T23:00:00.000Z'
const schedule: WorkSchedule = {
  dailyHours: 6, weeklyHours: 36, shiftStart: '17:00', shiftEnd: '23:00',
  breakMinutes: 30, daysOfWeek: [1, 2, 3, 4, 5, 6],
}
const role = (id: string) => SYSTEM_ROLES.find((r) => r.id === id)!
const owner: Actor = { employeeId: 'own-1', role: role('owner'), active: true }
const manager: Actor = { employeeId: 'mgr-1', role: role('manager'), active: true }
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
    ['own-1', 'Bruno', 'owner'], ['mgr-1', 'Gerente', 'manager'],
    ['wai-1', 'Lucas', 'waiter'], ['wai-2', 'Ana', 'waiter'], ['cook-1', 'Chef', 'cook'],
  ] as const) {
    state = createEmployee(owner, state, { id, name, email: `${id}@bar.com`, roleId, schedule }, NOW).state
    state = activate(state, id)
  }
  return state
}

function withTask(state: TarefasComunicadosState, t: TeamState, extra = {}) {
  return createTask(manager, t, state, {
    id: 't1', title: 'Conferir mesas', assignee: { type: 'employee', id: 'wai-1' }, dueAt: DUE, ...extra,
  }, NOW).state
}

describe('Brubar Equipe Fase 5 — tarefas', () => {
  it('gestor atribui por funcionário e por cargo; garçom não distribui', () => {
    const t = team()
    let s = withTask(createTarefasComunicadosState('est-1'), t)
    s = createTask(manager, t, s, {
      id: 't2', title: 'Fechar praça', assignee: { type: 'role', id: 'waiter' }, priority: 'urgent', dueAt: DUE,
    }, NOW).state
    expect(visibleTasks(waiter, t, s).map((x) => x.id)).toEqual(['t2', 't1'])
    expect(visibleTasks(cook, t, s)).toEqual([])
    expect(visibleTasks(manager, t, s)).toHaveLength(2)
    expect(() => createTask(waiter, t, s, {
      id: 't3', title: 'X', assignee: { type: 'employee', id: 'wai-2' }, dueAt: DUE,
    }, NOW)).toThrow()
  })

  it('só o atribuído inicia/conclui; colega e cargo errado barrados', () => {
    const t = team()
    let s = withTask(createTarefasComunicadosState('est-1'), t)
    expect(() => startTask(waiter2, t, s, 't1', NOW)).toThrow()
    s = startTask(waiter, t, s, 't1', NOW).state
    expect(s.tasks[0].status).toBe('in_progress')
    s = completeTask(waiter, t, s, 't1', NOW).state
    expect(s.tasks[0].status).toBe('completed')
    expect(s.tasks[0].completedBy).toBe('wai-1')
  })

  it('conclusão com confirmação: gestor confirma, quem concluiu não', () => {
    const t = team()
    let s = createTask(manager, t, createTarefasComunicadosState('est-1'), {
      id: 't1', title: 'Contar estoque', assignee: { type: 'employee', id: 'mgr-1' },
      dueAt: DUE, requiresConfirmation: true,
    }, NOW).state
    s = completeTask(manager, t, s, 't1', NOW).state
    expect(s.tasks[0].status).toBe('awaiting_confirmation')
    expect(() => confirmTask(manager, t, s, 't1', NOW)).toThrow()
    s = confirmTask(owner, t, s, 't1', NOW).state
    expect(s.tasks[0].status).toBe('completed')
    expect(s.tasks[0].confirmedBy).toBe('own-1')
  })

  it('gestor devolve conclusão com motivo e tarefa reabre', () => {
    const t = team()
    let s = withTask(createTarefasComunicadosState('est-1'), t, { requiresConfirmation: true })
    s = completeTask(waiter, t, s, 't1', NOW).state
    expect(() => rejectTaskCompletion(manager, t, s, 't1', ' ', NOW)).toThrow()
    s = rejectTaskCompletion(manager, t, s, 't1', 'Faltou a mesa 4', NOW).state
    expect(s.tasks[0].status).toBe('in_progress')
    expect(s.tasks[0].rejectionNote).toBe('Faltou a mesa 4')
  })

  it('prazo passado, atribuído inexistente, outro tenant e ator forjado barrados', () => {
    const t = team()
    const s = createTarefasComunicadosState('est-1')
    expect(() => createTask(manager, t, s, {
      id: 't1', title: 'X', assignee: { type: 'employee', id: 'wai-1' }, dueAt: NOW,
    }, NOW)).toThrow()
    expect(() => createTask(manager, t, s, {
      id: 't1', title: 'X', assignee: { type: 'employee', id: 'ninguem' }, dueAt: DUE,
    }, NOW)).toThrow()
    expect(() => createTask(manager, t, createTarefasComunicadosState('est-2'), {
      id: 't1', title: 'X', assignee: { type: 'employee', id: 'wai-1' }, dueAt: DUE,
    }, NOW)).toThrow()
    const forged: Actor = { employeeId: 'wai-1', role: role('manager'), active: true }
    expect(() => createTask(forged, t, s, {
      id: 't1', title: 'X', assignee: { type: 'employee', id: 'wai-2' }, dueAt: DUE,
    }, NOW)).toThrow()
  })

  it('atraso, resumo e cancelamento', () => {
    const t = team()
    let s = withTask(createTarefasComunicadosState('est-1'), t)
    expect(isTaskOverdue(s.tasks[0], '2026-12-30T01:00:00.000Z')).toBe(true)
    expect(taskSummary(waiter, t, s, '2026-12-30T01:00:00.000Z')).toMatchObject({ pending: 1, overdue: 1 })
    s = cancelTask(manager, t, s, 't1', NOW).state
    expect(s.tasks[0].status).toBe('cancelled')
    expect(() => completeTask(waiter, t, s, 't1', NOW)).toThrow()
  })
})

describe('Brubar Equipe Fase 5 — comunicados', () => {
  function published(t: TeamState) {
    let s = createTarefasComunicadosState('est-1')
    s = publishAnnouncement(manager, t, s, {
      id: 'a1', title: 'Feriado', body: 'Abriremos normal', audience: { type: 'all', id: null },
      requiresReadConfirmation: true,
    }, NOW).state
    s = publishAnnouncement(manager, t, s, {
      id: 'a2', title: 'Praça', body: 'Só garçons', audience: { type: 'role', id: 'waiter' },
    }, NOW).state
    s = publishAnnouncement(manager, t, s, {
      id: 'a3', title: 'Lucas', body: 'Só você', audience: { type: 'employee', id: 'wai-1' },
    }, NOW).state
    return s
  }

  it('audiência todos/cargo/funcionário isolada; garçom não publica', () => {
    const t = team()
    const s = published(t)
    expect(visibleAnnouncements(waiter, t, s, NOW).map((a) => a.id).sort()).toEqual(['a1', 'a2', 'a3'])
    expect(visibleAnnouncements(waiter2, t, s, NOW).map((a) => a.id).sort()).toEqual(['a1', 'a2'])
    expect(visibleAnnouncements(cook, t, s, NOW).map((a) => a.id)).toEqual(['a1'])
    expect(() => publishAnnouncement(waiter, t, s, {
      id: 'a9', title: 'X', body: 'Y', audience: { type: 'all', id: null },
    }, NOW)).toThrow()
  })

  it('leitura confirmada idempotente, só audiência, relatório do gestor', () => {
    const t = team()
    let s = published(t)
    const first = markAnnouncementRead(waiter, t, s, 'a1', NOW)
    s = first.state
    expect(first.duplicate).toBeUndefined()
    expect(markAnnouncementRead(waiter, t, s, 'a1', NOW).duplicate).toBe(true)
    expect(() => markAnnouncementRead(cook, t, s, 'a2', NOW)).toThrow()
    const report = announcementReadReport(manager, t, s, 'a1')
    expect(report.read).toEqual(['wai-1'])
    expect(report.pending).toContain('wai-2')
    expect(() => announcementReadReport(waiter, t, s, 'a1')).toThrow()
    // Colega da audiência não recebe a lista de quem leu; só a própria leitura.
    const waiterView = visibleAnnouncements(waiter2, t, s, NOW).find((a) => a.id === 'a1')!
    expect(waiterView.reads).toEqual([])
    const ownView = visibleAnnouncements(waiter, t, s, NOW).find((a) => a.id === 'a1')!
    expect(ownView.reads.map((read) => read.employeeId)).toEqual(['wai-1'])
    expect(visibleAnnouncements(manager, t, s, NOW).find((a) => a.id === 'a1')!.reads).toHaveLength(1)
  })

  it('expirado some pro funcionário e não aceita leitura', () => {
    const t = team()
    const s = publishAnnouncement(manager, t, createTarefasComunicadosState('est-1'), {
      id: 'a1', title: 'Hoje', body: 'Só hoje', audience: { type: 'all', id: null },
      expiresAt: '2026-12-29T23:00:00.000Z',
    }, NOW).state
    const later = '2026-12-30T01:00:00.000Z'
    expect(visibleAnnouncements(waiter, t, s, later)).toEqual([])
    expect(visibleAnnouncements(manager, t, s, later)).toHaveLength(1)
    expect(() => markAnnouncementRead(waiter, t, s, 'a1', later)).toThrow()
  })
})
