// Brubar Equipe (Premium) — Fase 2: funcionários e cargos personalizados.
// Domínio puro e imutável: cada operação devolve estado novo + evento de
// auditoria. O backend persiste e chama estas regras em toda rota; nunca
// confia em cargo/permissão vindos do frontend.

import {
  SYSTEM_ROLES, assertCan, assertCanGrant, can, canDeactivate, canEditEmployee,
  sanitizePermissions, type Actor, type PermissionKey, type Role,
} from './equipe.ts'

export type EmployeeStatus = 'invited' | 'active' | 'inactive'

export type WorkSchedule = {
  dailyHours: number
  weeklyHours: number
  shiftStart: string // "17:00"
  shiftEnd: string // "23:00" (pode virar a noite)
  breakMinutes: number
  daysOfWeek: number[] // 0=domingo … 6=sábado
}

export type Employee = {
  id: string
  establishmentId: string
  name: string
  email: string
  roleId: string
  status: EmployeeStatus
  schedule: WorkSchedule
  /** Sobe a cada revogação: sessão antiga nunca volta a valer. */
  sessionVersion: number
  createdAt: string
  updatedAt: string
  deactivatedAt: string | null
}

export type TeamRole = Role & { establishmentId: string | null }

export type TeamState = {
  establishmentId: string
  roles: TeamRole[]
  employees: Employee[]
}

export type TeamAuditEvent = {
  action: string
  actorEmployeeId: string
  targetId: string
  at: string
  details: Record<string, string | number | boolean | null>
}

export type TeamResult = { state: TeamState; audit: TeamAuditEvent }

export function createTeamState(establishmentId: string): TeamState {
  if (!establishmentId.trim()) throw new Error('Estabelecimento obrigatório.')
  return {
    establishmentId,
    roles: SYSTEM_ROLES.map((role) => ({ ...role, permissions: [...role.permissions], establishmentId: null })),
    employees: [],
  }
}

const TIME = /^([01]\d|2[0-3]):[0-5]\d$/
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

function minutes(time: string): number {
  const [h, m] = time.split(':').map(Number)
  return h * 60 + m
}

export function shiftDurationMinutes(schedule: WorkSchedule): number {
  const diff = minutes(schedule.shiftEnd) - minutes(schedule.shiftStart)
  return diff > 0 ? diff : diff + 24 * 60
}

export function validateSchedule(schedule: WorkSchedule): WorkSchedule {
  if (!TIME.test(schedule.shiftStart) || !TIME.test(schedule.shiftEnd)) {
    throw new Error('Horário de turno inválido, use HH:MM.')
  }
  if (schedule.shiftStart === schedule.shiftEnd) throw new Error('Turno não pode começar e terminar no mesmo horário.')
  if (!(schedule.dailyHours > 0 && schedule.dailyHours <= 16)) throw new Error('Carga diária deve ficar entre 0 e 16 horas.')
  if (!(schedule.weeklyHours > 0 && schedule.weeklyHours <= 60)) throw new Error('Carga semanal deve ficar entre 0 e 60 horas.')
  if (schedule.weeklyHours > schedule.dailyHours * 7) throw new Error('Carga semanal incompatível com a carga diária.')
  const days = [...new Set(schedule.daysOfWeek)]
  if (!days.length || days.some((d) => !Number.isInteger(d) || d < 0 || d > 6)) {
    throw new Error('Dias da semana inválidos.')
  }
  if (!Number.isInteger(schedule.breakMinutes) || schedule.breakMinutes < 0 || schedule.breakMinutes >= shiftDurationMinutes(schedule)) {
    throw new Error('Intervalo inválido para o turno.')
  }
  return { ...schedule, daysOfWeek: days.sort() }
}

function cleanName(name: string): string {
  const value = name.trim().replace(/\s+/g, ' ')
  if (value.length < 2 || value.length > 80) throw new Error('Nome inválido.')
  return value
}

function cleanEmail(email: string): string {
  const value = email.trim().toLowerCase()
  if (!EMAIL.test(value)) throw new Error('E-mail inválido.')
  return value
}

function findRole(state: TeamState, roleId: string): TeamRole {
  const role = state.roles.find((r) => r.id === roleId)
  if (!role) throw new Error('Cargo não encontrado neste estabelecimento.')
  return role
}

function findEmployee(state: TeamState, employeeId: string): Employee {
  const employee = state.employees.find((e) => e.id === employeeId)
  if (!employee) throw new Error('Funcionário não encontrado neste estabelecimento.')
  return employee
}

/** Ator só existe para funcionário ativo; convidado/desligado não age. */
export function actorFromEmployee(state: TeamState, employeeId: string): Actor | null {
  const employee = state.employees.find((e) => e.id === employeeId)
  if (!employee || employee.status !== 'active') return null
  const role = state.roles.find((r) => r.id === employee.roleId)
  if (!role) return null
  return { employeeId: employee.id, role, active: true }
}

function allActors(state: TeamState): Actor[] {
  return state.employees
    .map((e) => actorFromEmployee(state, e.id))
    .filter((a): a is Actor => a !== null)
}

/** Sessão vale só se funcionário ativo e versão igual à atual. */
export function isSessionValid(employee: Employee, sessionVersion: number): boolean {
  return employee.status === 'active' && employee.sessionVersion === sessionVersion
}

function result(state: TeamState, actor: Actor, action: string, targetId: string, at: string, details: TeamAuditEvent['details'] = {}): TeamResult {
  return { state, audit: { action, actorEmployeeId: actor.employeeId, targetId, at, details } }
}

function assertSameEstablishment(state: TeamState, establishmentId?: string): void {
  if (establishmentId !== undefined && establishmentId !== state.establishmentId) {
    throw new Error('Registro pertence a outro estabelecimento.')
  }
}

/** Só proprietário cria/atribui cargo de proprietário; ninguém concede acima de si. */
function assertCanAssignRole(actor: Actor, role: TeamRole): void {
  if (role.isOwner && !actor.role.isOwner) throw new Error('Só o proprietário pode conceder o cargo de proprietário.')
  assertCanGrant(actor, role.permissions)
}

export function createCustomRole(
  actor: Actor, state: TeamState,
  input: { id: string; name: string; permissions: unknown; establishmentId?: string },
  now = new Date().toISOString(),
): TeamResult {
  assertCan(actor, 'roles.manage')
  assertCan(actor, 'permissions.configure')
  assertSameEstablishment(state, input.establishmentId)
  const name = cleanName(input.name)
  if (!input.id.trim() || state.roles.some((r) => r.id === input.id)) throw new Error('Identificador de cargo já existe.')
  if (state.roles.some((r) => r.name.toLowerCase() === name.toLowerCase())) throw new Error('Já existe cargo com este nome.')
  const permissions = assertCanGrant(actor, input.permissions)
  const role: TeamRole = { id: input.id, name, permissions, establishmentId: state.establishmentId }
  return result({ ...state, roles: [...state.roles, role] }, actor, 'role.created', role.id, now, { permissions: permissions.length })
}

export function updateCustomRole(
  actor: Actor, state: TeamState, roleId: string,
  patch: { name?: string; permissions?: unknown },
  now = new Date().toISOString(),
): TeamResult {
  assertCan(actor, 'roles.manage')
  assertCan(actor, 'permissions.configure')
  const role = findRole(state, roleId)
  if (role.system) throw new Error('Cargo de sistema não pode ser editado; crie um personalizado.')
  // Quem não tem as permissões do cargo não o edita nem exclui: seria
  // mexer em poder que o próprio ator não possui.
  assertCanGrant(actor, role.permissions)
  // Editar o próprio cargo seria auto-escalonamento.
  const self = state.employees.find((e) => e.id === actor.employeeId)
  if (self?.roleId === roleId) throw new Error('Você não pode editar o próprio cargo.')
  const name = patch.name === undefined ? role.name : cleanName(patch.name)
  if (state.roles.some((r) => r.id !== roleId && r.name.toLowerCase() === name.toLowerCase())) {
    throw new Error('Já existe cargo com este nome.')
  }
  const permissions: PermissionKey[] = patch.permissions === undefined
    ? role.permissions
    : assertCanGrant(actor, patch.permissions)
  const permissionsChanged = permissions.join() !== role.permissions.join()
  const roles = state.roles.map((r) => (r.id === roleId ? { ...r, name, permissions } : r))
  // Permissão mudou: sessões de quem tem o cargo são revogadas.
  const employees = permissionsChanged
    ? state.employees.map((e) => (e.roleId === roleId ? { ...e, sessionVersion: e.sessionVersion + 1, updatedAt: now } : e))
    : state.employees
  return result({ ...state, roles, employees }, actor, 'role.updated', roleId, now, { permissions: permissions.length, sessionsRevoked: permissionsChanged })
}

export function deleteCustomRole(actor: Actor, state: TeamState, roleId: string, now = new Date().toISOString()): TeamResult {
  assertCan(actor, 'roles.manage')
  const role = findRole(state, roleId)
  if (role.system) throw new Error('Cargo de sistema não pode ser excluído.')
  assertCanGrant(actor, role.permissions)
  if (state.employees.some((e) => e.roleId === roleId && e.status !== 'inactive')) {
    throw new Error('Cargo em uso por funcionário ativo ou convidado.')
  }
  return result({ ...state, roles: state.roles.filter((r) => r.id !== roleId) }, actor, 'role.deleted', roleId, now)
}

export function createEmployee(
  actor: Actor, state: TeamState,
  input: { id: string; name: string; email: string; roleId: string; schedule: WorkSchedule; establishmentId?: string },
  now = new Date().toISOString(),
): TeamResult {
  assertCan(actor, 'employees.manage')
  assertSameEstablishment(state, input.establishmentId)
  if (!input.id.trim() || state.employees.some((e) => e.id === input.id)) throw new Error('Identificador de funcionário já existe.')
  const email = cleanEmail(input.email)
  if (state.employees.some((e) => e.email === email)) throw new Error('Já existe funcionário com este e-mail.')
  const role = findRole(state, input.roleId)
  assertCanAssignRole(actor, role)
  const employee: Employee = {
    id: input.id,
    establishmentId: state.establishmentId,
    name: cleanName(input.name),
    email,
    roleId: role.id,
    status: 'invited',
    schedule: validateSchedule(input.schedule),
    sessionVersion: 1,
    createdAt: now,
    updatedAt: now,
    deactivatedAt: null,
  }
  return result({ ...state, employees: [...state.employees, employee] }, actor, 'employee.created', employee.id, now, { roleId: role.id, status: employee.status })
}

export function updateEmployee(
  actor: Actor, state: TeamState, employeeId: string,
  patch: { name?: string; email?: string; roleId?: string; schedule?: WorkSchedule },
  now = new Date().toISOString(),
): TeamResult {
  if (!canEditEmployee(actor, employeeId)) throw new Error('Você não pode editar este funcionário.')
  const employee = findEmployee(state, employeeId)
  // Proprietário só é editado por outro proprietário: gerente trocando o
  // e-mail/carga do dono é escalonamento/bloqueio da conta dele.
  if (findRole(state, employee.roleId).isOwner && !actor.role.isOwner) {
    throw new Error('Só o proprietário altera dados de outro proprietário.')
  }
  const email = patch.email === undefined ? employee.email : cleanEmail(patch.email)
  if (state.employees.some((e) => e.id !== employeeId && e.email === email)) throw new Error('Já existe funcionário com este e-mail.')
  let roleId = employee.roleId
  if (patch.roleId !== undefined && patch.roleId !== employee.roleId) {
    const nextRole = findRole(state, patch.roleId)
    assertCanAssignRole(actor, nextRole)
    // Rebaixar o último proprietário ativo é proibido.
    const currentRole = findRole(state, employee.roleId)
    if (currentRole.isOwner && employee.status === 'active') {
      const activeOwners = state.employees.filter((e) => e.status === 'active' && findRole(state, e.roleId).isOwner)
      if (activeOwners.length <= 1) throw new Error('O último proprietário ativo não pode ser rebaixado.')
      if (!actor.role.isOwner) throw new Error('Só o proprietário altera cargo de proprietário.')
    }
    roleId = nextRole.id
  }
  const roleChanged = roleId !== employee.roleId
  const emailChanged = email !== employee.email
  const updated: Employee = {
    ...employee,
    name: patch.name === undefined ? employee.name : cleanName(patch.name),
    email,
    roleId,
    schedule: patch.schedule === undefined ? employee.schedule : validateSchedule(patch.schedule),
    // Trocar cargo ou e-mail de login revoga as sessões existentes.
    sessionVersion: roleChanged || emailChanged ? employee.sessionVersion + 1 : employee.sessionVersion,
    updatedAt: now,
  }
  const employees = state.employees.map((e) => (e.id === employeeId ? updated : e))
  return result({ ...state, employees }, actor, 'employee.updated', employeeId, now, { roleId, sessionsRevoked: roleChanged || emailChanged })
}

export function assignEmployeeRole(actor: Actor, state: TeamState, employeeId: string, roleId: string, now = new Date().toISOString()): TeamResult {
  return updateEmployee(actor, state, employeeId, { roleId }, now)
}

export function deactivateEmployee(actor: Actor, state: TeamState, employeeId: string, now = new Date().toISOString()): TeamResult {
  if (actor.employeeId === employeeId) throw new Error('Você não pode desativar a si mesmo.')
  const employee = findEmployee(state, employeeId)
  if (findRole(state, employee.roleId).isOwner && !actor.role.isOwner) {
    throw new Error('Só o proprietário desativa outro proprietário.')
  }
  const target: Actor = { employeeId, role: findRole(state, employee.roleId), active: employee.status === 'active' }
  if (!canDeactivate(actor, target, allActors(state))) throw new Error('Sem permissão para desativar este funcionário.')
  const updated: Employee = {
    ...employee, status: 'inactive', deactivatedAt: now, updatedAt: now,
    sessionVersion: employee.sessionVersion + 1,
  }
  const employees = state.employees.map((e) => (e.id === employeeId ? updated : e))
  return result({ ...state, employees }, actor, 'employee.deactivated', employeeId, now, { sessionsRevoked: true })
}

export function reactivateEmployee(actor: Actor, state: TeamState, employeeId: string, now = new Date().toISOString()): TeamResult {
  assertCan(actor, 'employees.manage')
  const employee = findEmployee(state, employeeId)
  // Convidado não "reativa": ativação exige aceite do convite + senha.
  // Ativo também não: reativar é só para quem foi desativado.
  if (employee.status !== 'inactive') throw new Error('Só funcionário desativado pode ser reativado.')
  assertCanAssignRole(actor, findRole(state, employee.roleId))
  const updated: Employee = {
    ...employee, status: 'active', deactivatedAt: null, updatedAt: now,
    // Versão sobe de novo: sessão de antes do desligamento continua morta.
    sessionVersion: employee.sessionVersion + 1,
  }
  const employees = state.employees.map((e) => (e.id === employeeId ? updated : e))
  return result({ ...state, employees }, actor, 'employee.reactivated', employeeId, now, { sessionsRevoked: true })
}

/** Revoga sessões sem desligar. O próprio funcionário pode revogar as suas. */
export function revokeEmployeeSessions(actor: Actor, state: TeamState, employeeId: string, now = new Date().toISOString()): TeamResult {
  if (actor.employeeId !== employeeId && !can(actor, 'employees.manage')) {
    throw new Error('Sem permissão para revogar sessões deste funcionário.')
  }
  const employee = findEmployee(state, employeeId)
  if (actor.employeeId !== employeeId
    && findRole(state, employee.roleId).isOwner && !actor.role.isOwner) {
    throw new Error('Só o proprietário revoga sessões de outro proprietário.')
  }
  const updated = { ...employee, sessionVersion: employee.sessionVersion + 1, updatedAt: now }
  const employees = state.employees.map((e) => (e.id === employeeId ? updated : e))
  return result({ ...state, employees }, actor, 'employee.sessions_revoked', employeeId, now, { sessionVersion: updated.sessionVersion })
}

export { sanitizePermissions }
