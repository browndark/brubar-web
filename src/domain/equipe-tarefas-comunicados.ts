// Brubar Equipe (Premium) — Fase 5: tarefas e comunicados.
// Domínio puro e imutável, auditoria em toda operação. O backend resolve
// o ator da sessão e persiste; cargo/permissão do frontend nunca valem.

import { assertCan, can, type Actor } from './equipe.ts'
import { actorFromEmployee, type TeamAuditEvent, type TeamState } from './equipe-funcionarios.ts'

export type TaskPriority = 'low' | 'normal' | 'high' | 'urgent'
export type TaskStatus = 'pending' | 'in_progress' | 'awaiting_confirmation' | 'completed' | 'cancelled'
export type Assignee = { type: 'employee' | 'role'; id: string }

export type TeamTask = {
  id: string
  establishmentId: string
  title: string
  description: string
  assignee: Assignee
  priority: TaskPriority
  dueAt: string
  status: TaskStatus
  requiresConfirmation: boolean
  createdBy: string
  createdAt: string
  startedAt: string | null
  startedBy: string | null
  completedAt: string | null
  completedBy: string | null
  confirmedBy: string | null
  confirmedAt: string | null
  rejectionNote: string | null
  cancelledBy: string | null
  cancelledAt: string | null
}

export type AnnouncementAudience = { type: 'all' | 'role' | 'employee'; id: string | null }

export type Announcement = {
  id: string
  establishmentId: string
  title: string
  body: string
  audience: AnnouncementAudience
  requiresReadConfirmation: boolean
  publishedBy: string
  publishedAt: string
  expiresAt: string | null
  reads: { employeeId: string; at: string }[]
}

export type TarefasComunicadosState = {
  establishmentId: string
  tasks: TeamTask[]
  announcements: Announcement[]
}

export type TarefasResult = { state: TarefasComunicadosState; audit: TeamAuditEvent; duplicate?: boolean }

export function createTarefasComunicadosState(establishmentId: string): TarefasComunicadosState {
  if (!establishmentId.trim()) throw new Error('Estabelecimento obrigatório.')
  return { establishmentId, tasks: [], announcements: [] }
}

function audit(actor: Actor, action: string, targetId: string, at: string, details: TeamAuditEvent['details'] = {}): TeamAuditEvent {
  return { action, actorEmployeeId: actor.employeeId, targetId, at, details }
}

function assertTeam(team: TeamState, state: TarefasComunicadosState): void {
  if (team.establishmentId !== state.establishmentId) throw new Error('Registro pertence a outro estabelecimento.')
}

/** Ator precisa existir, estar ativo e ter o cargo que alega ter. */
function resolveActor(team: TeamState, actor: Actor): Actor {
  const real = actorFromEmployee(team, actor.employeeId)
  if (!real?.active || real.role.id !== actor.role.id) throw new Error('Funcionário ativo não encontrado neste estabelecimento.')
  return real
}

function validInstant(value: string, label: string): number {
  const ms = Date.parse(value)
  if (!Number.isFinite(ms)) throw new Error(`${label} inválido.`)
  return ms
}

function replaceTask(state: TarefasComunicadosState, task: TeamTask): TarefasComunicadosState {
  return { ...state, tasks: state.tasks.map((t) => (t.id === task.id ? task : t)) }
}

function getTask(state: TarefasComunicadosState, taskId: string): TeamTask {
  const task = state.tasks.find((t) => t.id === taskId)
  if (!task) throw new Error('Tarefa não encontrada neste estabelecimento.')
  return task
}

function isAssignee(actor: Actor, task: TeamTask): boolean {
  return task.assignee.type === 'employee'
    ? task.assignee.id === actor.employeeId
    : task.assignee.id === actor.role.id
}

export type CreateTaskInput = {
  id: string; title: string; description?: string; assignee: Assignee
  priority?: TaskPriority; dueAt: string; requiresConfirmation?: boolean
}

export function createTask(actor: Actor, team: TeamState, state: TarefasComunicadosState, input: CreateTaskInput, now: string): TarefasResult {
  assertTeam(team, state)
  const real = resolveActor(team, actor)
  assertCan(real, 'tasks.assign')
  if (!input.title.trim()) throw new Error('Título da tarefa obrigatório.')
  if (state.tasks.some((t) => t.id === input.id)) throw new Error('Tarefa já existe.')
  if (validInstant(input.dueAt, 'Prazo') <= validInstant(now, 'Agora')) throw new Error('Prazo precisa ser futuro.')
  if (input.assignee.type === 'employee') {
    const employee = team.employees.find((e) => e.id === input.assignee.id)
    if (!employee || employee.status !== 'active') throw new Error('Funcionário ativo não encontrado neste estabelecimento.')
  } else if (!team.roles.some((r) => r.id === input.assignee.id)) {
    throw new Error('Cargo não encontrado neste estabelecimento.')
  }
  const task: TeamTask = {
    id: input.id, establishmentId: state.establishmentId, title: input.title.trim(),
    description: input.description?.trim() ?? '', assignee: input.assignee,
    priority: input.priority ?? 'normal', dueAt: input.dueAt, status: 'pending',
    requiresConfirmation: input.requiresConfirmation ?? false,
    createdBy: real.employeeId, createdAt: now, startedAt: null, startedBy: null,
    completedAt: null, completedBy: null, confirmedBy: null, confirmedAt: null,
    rejectionNote: null, cancelledBy: null, cancelledAt: null,
  }
  return {
    state: { ...state, tasks: [...state.tasks, task] },
    audit: audit(real, 'task.created', task.id, now, { assigneeType: task.assignee.type, assigneeId: task.assignee.id, priority: task.priority }),
  }
}

export function startTask(actor: Actor, team: TeamState, state: TarefasComunicadosState, taskId: string, now: string): TarefasResult {
  assertTeam(team, state)
  const real = resolveActor(team, actor)
  const task = getTask(state, taskId)
  if (!isAssignee(real, task)) throw new Error('Tarefa atribuída a outra pessoa ou cargo.')
  if (task.status !== 'pending') throw new Error('Só tarefa pendente pode ser iniciada.')
  const next = { ...task, status: 'in_progress' as const, startedAt: now, startedBy: real.employeeId }
  return { state: replaceTask(state, next), audit: audit(real, 'task.started', taskId, now) }
}

export function completeTask(actor: Actor, team: TeamState, state: TarefasComunicadosState, taskId: string, now: string): TarefasResult {
  assertTeam(team, state)
  const real = resolveActor(team, actor)
  const task = getTask(state, taskId)
  if (!isAssignee(real, task)) throw new Error('Tarefa atribuída a outra pessoa ou cargo.')
  if (task.status !== 'pending' && task.status !== 'in_progress') throw new Error('Tarefa não está aberta para conclusão.')
  const next: TeamTask = {
    ...task,
    status: task.requiresConfirmation ? 'awaiting_confirmation' : 'completed',
    startedAt: task.startedAt ?? now, startedBy: task.startedBy ?? real.employeeId,
    completedAt: now, completedBy: real.employeeId, rejectionNote: null,
  }
  return {
    state: replaceTask(state, next),
    audit: audit(real, task.requiresConfirmation ? 'task.awaiting_confirmation' : 'task.completed', taskId, now),
  }
}

/** Confirmação do gestor: quem concluiu nunca confirma a própria tarefa. */
export function confirmTask(actor: Actor, team: TeamState, state: TarefasComunicadosState, taskId: string, now: string): TarefasResult {
  assertTeam(team, state)
  const real = resolveActor(team, actor)
  assertCan(real, 'tasks.assign')
  const task = getTask(state, taskId)
  if (task.status !== 'awaiting_confirmation') throw new Error('Tarefa não aguarda confirmação.')
  if (task.completedBy === real.employeeId) throw new Error('Quem concluiu não confirma a própria tarefa.')
  const next = { ...task, status: 'completed' as const, confirmedBy: real.employeeId, confirmedAt: now }
  return { state: replaceTask(state, next), audit: audit(real, 'task.confirmed', taskId, now) }
}

export function rejectTaskCompletion(actor: Actor, team: TeamState, state: TarefasComunicadosState, taskId: string, note: string, now: string): TarefasResult {
  assertTeam(team, state)
  const real = resolveActor(team, actor)
  assertCan(real, 'tasks.assign')
  const task = getTask(state, taskId)
  if (task.status !== 'awaiting_confirmation') throw new Error('Tarefa não aguarda confirmação.')
  if (task.completedBy === real.employeeId) throw new Error('Quem concluiu não avalia a própria tarefa.')
  if (!note.trim()) throw new Error('Motivo da devolução obrigatório.')
  const next: TeamTask = {
    ...task, status: 'in_progress', completedAt: null, completedBy: null, rejectionNote: note.trim(),
  }
  return { state: replaceTask(state, next), audit: audit(real, 'task.completion_rejected', taskId, now) }
}

export function cancelTask(actor: Actor, team: TeamState, state: TarefasComunicadosState, taskId: string, now: string): TarefasResult {
  assertTeam(team, state)
  const real = resolveActor(team, actor)
  assertCan(real, 'tasks.assign')
  const task = getTask(state, taskId)
  if (task.status === 'completed' || task.status === 'cancelled') throw new Error('Tarefa já encerrada.')
  const next = { ...task, status: 'cancelled' as const, cancelledBy: real.employeeId, cancelledAt: now }
  return { state: replaceTask(state, next), audit: audit(real, 'task.cancelled', taskId, now) }
}

export function isTaskOverdue(task: TeamTask, now: string): boolean {
  return (task.status === 'pending' || task.status === 'in_progress')
    && validInstant(task.dueAt, 'Prazo') < validInstant(now, 'Agora')
}

const PRIORITY_ORDER: Record<TaskPriority, number> = { urgent: 0, high: 1, normal: 2, low: 3 }

/** Gestor com tasks.assign vê o time; funcionário vê só as suas/do seu cargo. */
export function visibleTasks(actor: Actor, team: TeamState, state: TarefasComunicadosState): TeamTask[] {
  assertTeam(team, state)
  const real = resolveActor(team, actor)
  const list = can(real, 'tasks.assign') ? state.tasks : state.tasks.filter((t) => isAssignee(real, t))
  return [...list].sort((a, b) =>
    PRIORITY_ORDER[a.priority] - PRIORITY_ORDER[b.priority] || a.dueAt.localeCompare(b.dueAt))
}

export function taskSummary(actor: Actor, team: TeamState, state: TarefasComunicadosState, now: string) {
  const list = visibleTasks(actor, team, state)
  return {
    pending: list.filter((t) => t.status === 'pending').length,
    inProgress: list.filter((t) => t.status === 'in_progress').length,
    awaitingConfirmation: list.filter((t) => t.status === 'awaiting_confirmation').length,
    completed: list.filter((t) => t.status === 'completed').length,
    overdue: list.filter((t) => isTaskOverdue(t, now)).length,
  }
}

// --- Comunicados ---

export type PublishAnnouncementInput = {
  id: string; title: string; body: string; audience: AnnouncementAudience
  requiresReadConfirmation?: boolean; expiresAt?: string | null
}

export function publishAnnouncement(actor: Actor, team: TeamState, state: TarefasComunicadosState, input: PublishAnnouncementInput, now: string): TarefasResult {
  assertTeam(team, state)
  const real = resolveActor(team, actor)
  assertCan(real, 'announcements.publish')
  if (!input.title.trim() || !input.body.trim()) throw new Error('Título e texto do comunicado obrigatórios.')
  if (state.announcements.some((a) => a.id === input.id)) throw new Error('Comunicado já existe.')
  if (input.audience.type === 'all' && input.audience.id !== null) {
    throw new Error('Comunicado para toda a equipe não tem destinatário individual.')
  }
  if (input.audience.type !== 'all' && !input.audience.id) {
    throw new Error('Escolha o cargo ou funcionário que recebe o comunicado.')
  }
  if (input.audience.type === 'employee') {
    const employee = team.employees.find((e) => e.id === input.audience.id)
    if (!employee || employee.status !== 'active') throw new Error('Funcionário ativo não encontrado neste estabelecimento.')
  } else if (input.audience.type === 'role' && !team.roles.some((r) => r.id === input.audience.id)) {
    throw new Error('Cargo não encontrado neste estabelecimento.')
  }
  if (input.expiresAt && validInstant(input.expiresAt, 'Validade') <= validInstant(now, 'Agora')) {
    throw new Error('Validade precisa ser futura.')
  }
  const announcement: Announcement = {
    id: input.id, establishmentId: state.establishmentId, title: input.title.trim(), body: input.body.trim(),
    audience: input.audience, requiresReadConfirmation: input.requiresReadConfirmation ?? false,
    publishedBy: real.employeeId, publishedAt: now, expiresAt: input.expiresAt ?? null, reads: [],
  }
  return {
    state: { ...state, announcements: [...state.announcements, announcement] },
    audit: audit(real, 'announcement.published', announcement.id, now, { audienceType: input.audience.type, audienceId: input.audience.id }),
  }
}

function inAudience(actor: Actor, announcement: Announcement): boolean {
  if (announcement.audience.type === 'all') return true
  if (announcement.audience.type === 'role') return announcement.audience.id === actor.role.id
  return announcement.audience.id === actor.employeeId
}

function isExpired(announcement: Announcement, now: string): boolean {
  return announcement.expiresAt !== null && validInstant(announcement.expiresAt, 'Validade') <= validInstant(now, 'Agora')
}

/** Funcionário vê só a própria audiência e não expirados; quem publica vê tudo. */
export function visibleAnnouncements(actor: Actor, team: TeamState, state: TarefasComunicadosState, now: string): Announcement[] {
  assertTeam(team, state)
  const real = resolveActor(team, actor)
  if (can(real, 'announcements.publish')) {
    return [...state.announcements].sort((a, b) => b.publishedAt.localeCompare(a.publishedAt))
  }
  // Audiência não recebe a lista de quem leu (privacidade dos colegas):
  // só a própria leitura, para a tela saber que já registrou.
  return state.announcements
    .filter((a) => inAudience(real, a) && !isExpired(a, now))
    .map((a) => ({ ...a, reads: a.reads.filter((read) => read.employeeId === real.employeeId) }))
    .sort((a, b) => b.publishedAt.localeCompare(a.publishedAt))
}

/** Leitura confirmada: só o próprio funcionário, idempotente. */
export function markAnnouncementRead(actor: Actor, team: TeamState, state: TarefasComunicadosState, announcementId: string, now: string): TarefasResult {
  assertTeam(team, state)
  const real = resolveActor(team, actor)
  const announcement = state.announcements.find((a) => a.id === announcementId)
  if (!announcement || !inAudience(real, announcement)) throw new Error('Comunicado não encontrado para você.')
  if (isExpired(announcement, now)) throw new Error('Comunicado expirado.')
  if (announcement.reads.some((r) => r.employeeId === real.employeeId)) {
    return { state, audit: audit(real, 'announcement.read', announcementId, now), duplicate: true }
  }
  const next = { ...announcement, reads: [...announcement.reads, { employeeId: real.employeeId, at: now }] }
  return {
    state: { ...state, announcements: state.announcements.map((a) => (a.id === announcementId ? next : a)) },
    audit: audit(real, 'announcement.read', announcementId, now),
  }
}

/** Relatório de leitura só pra quem publica: quem leu e quem falta. */
export function announcementReadReport(actor: Actor, team: TeamState, state: TarefasComunicadosState, announcementId: string) {
  assertTeam(team, state)
  const real = resolveActor(team, actor)
  assertCan(real, 'announcements.publish')
  const announcement = state.announcements.find((a) => a.id === announcementId)
  if (!announcement) throw new Error('Comunicado não encontrado neste estabelecimento.')
  const audience = team.employees.filter((e) => e.status === 'active' && (
    announcement.audience.type === 'all'
    || (announcement.audience.type === 'role' && e.roleId === announcement.audience.id)
    || (announcement.audience.type === 'employee' && e.id === announcement.audience.id)
  ))
  const readIds = new Set(announcement.reads.map((r) => r.employeeId))
  return {
    read: audience.filter((e) => readIds.has(e.id)).map((e) => e.id),
    pending: audience.filter((e) => !readIds.has(e.id)).map((e) => e.id),
  }
}
