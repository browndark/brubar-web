// Brubar Equipe (Premium) — Fase 4: ponto operacional e escalas.
// Domínio puro e imutável. O backend fornece o timestamp do servidor e
// persiste; nunca confia em horário/permissão vindos do frontend.
//
// IMPORTANTE: isto é controle operacional interno de jornada. NÃO é
// relógio eletrônico de ponto homologado e não deve ser vendido ou
// apresentado como conformidade trabalhista oficial sem validação jurídica.

import { assertCan, can, type Actor } from './equipe.ts'
import { actorFromEmployee, type TeamAuditEvent, type TeamState } from './equipe-funcionarios.ts'

export const PONTO_OPERACIONAL_AVISO =
  'Ponto operacional interno do Brubar. Não é relógio eletrônico homologado nem substitui validação jurídica trabalhista.'

export type TimeEntryKind = 'clock_in' | 'break_start' | 'break_end' | 'clock_out'
export type TimeEntryStatus = 'confirmed' | 'pending_offline' | 'rejected'

export type TimeEntry = {
  id: string
  establishmentId: string
  employeeId: string
  kind: TimeEntryKind
  /** Horário informado pelo aparelho; referência, nunca autoridade online. */
  clientAt: string
  /** Timestamp do servidor. Null enquanto offline pendente. */
  serverAt: string | null
  /** Correção aprovada preserva o original em clientAt/serverAt. */
  correctedAt: string | null
  status: TimeEntryStatus
  source: 'online' | 'offline'
  idempotencyKey: string
}

export type TimeCorrection = {
  id: string
  establishmentId: string
  employeeId: string
  entryId: string
  proposedAt: string
  reason: string
  status: 'pending' | 'approved' | 'rejected'
  requestedAt: string
  decidedBy: string | null
  decidedAt: string | null
}

export type ShiftKind = 'work' | 'day_off'
export type Shift = {
  id: string
  establishmentId: string
  employeeId: string
  date: string // YYYY-MM-DD
  start: string // HH:MM
  end: string // HH:MM, pode virar a noite
  kind: ShiftKind
  status: 'scheduled' | 'cancelled'
  note: string | null
}

export type ShiftSwap = {
  id: string
  establishmentId: string
  requesterId: string
  targetId: string
  shiftId: string
  targetShiftId: string | null
  reason: string
  status: 'pending_target' | 'pending_manager' | 'approved' | 'rejected' | 'cancelled'
  requestedAt: string
  decidedBy: string | null
  decidedAt: string | null
}

export type PontoEscalasState = {
  establishmentId: string
  entries: TimeEntry[]
  corrections: TimeCorrection[]
  shifts: Shift[]
  swaps: ShiftSwap[]
}

export type PontoResult = { state: PontoEscalasState; audit: TeamAuditEvent; duplicate?: boolean }

export function createPontoEscalasState(establishmentId: string): PontoEscalasState {
  if (!establishmentId.trim()) throw new Error('Estabelecimento obrigatório.')
  return { establishmentId, entries: [], corrections: [], shifts: [], swaps: [] }
}

function audit(actor: Actor, action: string, targetId: string, at: string, details: TeamAuditEvent['details'] = {}): TeamAuditEvent {
  return { action, actorEmployeeId: actor.employeeId, targetId, at, details }
}

function assertTeam(team: TeamState, state: PontoEscalasState): void {
  if (team.establishmentId !== state.establishmentId) throw new Error('Registro pertence a outro estabelecimento.')
}

/** Ator precisa existir, estar ativo e ter o cargo que alega ter. */
function resolveActor(team: TeamState, actor: Actor): Actor {
  const real = actorFromEmployee(team, actor.employeeId)
  if (!real?.active || real.role.id !== actor.role.id) throw new Error('Funcionário ativo não encontrado neste estabelecimento.')
  return real
}

function activeEmployee(team: TeamState, employeeId: string) {
  const employee = team.employees.find((e) => e.id === employeeId)
  if (!employee || employee.status !== 'active') throw new Error('Funcionário ativo não encontrado neste estabelecimento.')
  return employee
}

function validInstant(value: string, label: string): number {
  const ms = Date.parse(value)
  if (!Number.isFinite(ms)) throw new Error(`${label} inválido.`)
  return ms
}

const NEXT: Record<TimeEntryKind | 'none', TimeEntryKind[]> = {
  none: ['clock_in'],
  clock_in: ['break_start', 'clock_out'],
  break_start: ['break_end'],
  break_end: ['break_start', 'clock_out'],
  clock_out: ['clock_in'],
}

export function effectiveEntryAt(entry: TimeEntry): string {
  if (entry.correctedAt) return entry.correctedAt
  // Offline confirmado: o horário da batida é o do aparelho (clientAt);
  // serverAt é só quando o servidor recebeu/confirmou. Usar serverAt
  // deslocaria a jornada para o momento da confirmação do gestor.
  if (entry.source === 'offline') return entry.clientAt
  return entry.serverAt ?? entry.clientAt
}

function employeeEntries(state: PontoEscalasState, employeeId: string): TimeEntry[] {
  return state.entries
    .filter((e) => e.employeeId === employeeId && e.status !== 'rejected')
    .sort((a, b) => Date.parse(effectiveEntryAt(a)) - Date.parse(effectiveEntryAt(b)))
}

/**
 * Registra ponto do próprio funcionário. Online: serverNow manda e o
 * clientAt é ignorado como autoridade. Offline: fica pending_offline até
 * gestor confirmar/rejeitar; nunca nasce confirmado.
 */
export function recordTimeEntry(
  actor: Actor, team: TeamState, state: PontoEscalasState,
  input: { id: string; employeeId: string; kind: TimeEntryKind; clientAt: string; source: 'online' | 'offline'; idempotencyKey: string; establishmentId?: string },
  serverNow = new Date().toISOString(),
): PontoResult {
  assertTeam(team, state)
  if (input.establishmentId !== undefined && input.establishmentId !== state.establishmentId) {
    throw new Error('Registro pertence a outro estabelecimento.')
  }
  const real = resolveActor(team, actor)
  if (real.employeeId !== input.employeeId) throw new Error('Funcionário só registra o próprio ponto.')
  activeEmployee(team, input.employeeId)
  if (!input.id.trim() || !input.idempotencyKey.trim()) throw new Error('Identificador e chave de idempotência obrigatórios.')
  const duplicate = state.entries.find((e) => e.employeeId === input.employeeId && e.idempotencyKey === input.idempotencyKey)
  if (duplicate) return { state, audit: audit(actor, 'timeclock.duplicate_ignored', duplicate.id, serverNow), duplicate: true }
  if (state.entries.some((e) => e.id === input.id)) throw new Error('Identificador de ponto já existe.')
  const clientMs = validInstant(input.clientAt, 'Horário do aparelho')
  const serverMs = validInstant(serverNow, 'Horário do servidor')
  if (input.source === 'offline' && clientMs > serverMs + 5 * 60_000) {
    throw new Error('Ponto offline com horário futuro além da tolerância.')
  }
  // Offline velho demais não é sincronização, é lançamento retroativo:
  // 7 dias cobre fim de semana/aparelho sem rede sem abrir o passado.
  if (input.source === 'offline' && clientMs < serverMs - 7 * 24 * 60 * 60_000) {
    throw new Error('Ponto offline antigo demais; peça correção ao gestor.')
  }
  const previous = employeeEntries(state, input.employeeId).at(-1)
  const punchMs = input.source === 'offline' ? clientMs : serverMs
  if (previous && punchMs < Date.parse(effectiveEntryAt(previous))) {
    throw new Error('Ponto fora de ordem: horário anterior ao último registro.')
  }
  const allowed = NEXT[previous?.kind ?? 'none']
  if (!allowed.includes(input.kind)) {
    throw new Error(`Sequência de ponto inválida: depois de ${previous?.kind ?? 'nenhum registro'} não cabe ${input.kind}.`)
  }
  const entry: TimeEntry = {
    id: input.id,
    establishmentId: state.establishmentId,
    employeeId: input.employeeId,
    kind: input.kind,
    clientAt: input.clientAt,
    serverAt: input.source === 'online' ? serverNow : null,
    correctedAt: null,
    status: input.source === 'online' ? 'confirmed' : 'pending_offline',
    source: input.source,
    idempotencyKey: input.idempotencyKey,
  }
  return {
    state: { ...state, entries: [...state.entries, entry] },
    audit: audit(actor, 'timeclock.recorded', entry.id, serverNow, { kind: entry.kind, status: entry.status }),
  }
}

function decideOffline(actor: Actor, team: TeamState, state: PontoEscalasState, entryId: string, approve: boolean, serverNow: string): PontoResult {
  assertTeam(team, state)
  actor = resolveActor(team, actor)
  assertCan(actor, 'timeclock.corrections.approve')
  const entry = state.entries.find((e) => e.id === entryId)
  if (!entry) throw new Error('Ponto não encontrado neste estabelecimento.')
  if (entry.employeeId === actor.employeeId) throw new Error('Gestor não decide o próprio ponto pendente.')
  if (entry.status !== 'pending_offline') throw new Error('Ponto não está pendente offline.')
  validInstant(serverNow, 'Horário do servidor')
  const updated: TimeEntry = approve
    ? { ...entry, status: 'confirmed', serverAt: serverNow }
    : { ...entry, status: 'rejected', serverAt: serverNow }
  return {
    state: { ...state, entries: state.entries.map((e) => (e.id === entryId ? updated : e)) },
    audit: audit(actor, approve ? 'timeclock.offline_confirmed' : 'timeclock.offline_rejected', entryId, serverNow, { employeeId: entry.employeeId }),
  }
}

export function confirmOfflineEntry(actor: Actor, team: TeamState, state: PontoEscalasState, entryId: string, serverNow = new Date().toISOString()): PontoResult {
  return decideOffline(actor, team, state, entryId, true, serverNow)
}

export function rejectOfflineEntry(actor: Actor, team: TeamState, state: PontoEscalasState, entryId: string, serverNow = new Date().toISOString()): PontoResult {
  return decideOffline(actor, team, state, entryId, false, serverNow)
}

export function requestTimeCorrection(
  actor: Actor, team: TeamState, state: PontoEscalasState,
  input: { id: string; entryId: string; proposedAt: string; reason: string },
  serverNow = new Date().toISOString(),
): PontoResult {
  assertTeam(team, state)
  actor = resolveActor(team, actor)
  const entry = state.entries.find((e) => e.id === input.entryId)
  if (!entry || entry.employeeId !== actor.employeeId) throw new Error('Ponto não encontrado para este funcionário.')
  if (entry.status !== 'confirmed') throw new Error('Só ponto confirmado pode ser corrigido.')
  const proposedMs = validInstant(input.proposedAt, 'Horário proposto')
  const requestedMs = validInstant(serverNow, 'Horário do servidor')
  if (proposedMs > requestedMs + 5 * 60_000) throw new Error('Horário proposto no futuro.')
  // Correção ajusta a batida, não reescreve outra jornada: até 7 dias
  // de distância do registro original.
  if (Math.abs(proposedMs - Date.parse(effectiveEntryAt(entry))) > 7 * 24 * 60 * 60_000) {
    throw new Error('Horário proposto distante demais do registro original.')
  }
  const reason = input.reason.trim()
  if (reason.length < 3 || reason.length > 300) throw new Error('Motivo da correção obrigatório.')
  if (!input.id.trim() || state.corrections.some((c) => c.id === input.id)) throw new Error('Identificador de correção já existe.')
  if (state.corrections.some((c) => c.entryId === input.entryId && c.status === 'pending')) {
    throw new Error('Já existe correção pendente para este ponto.')
  }
  const correction: TimeCorrection = {
    id: input.id, establishmentId: state.establishmentId, employeeId: actor.employeeId,
    entryId: input.entryId, proposedAt: input.proposedAt, reason,
    status: 'pending', requestedAt: serverNow, decidedBy: null, decidedAt: null,
  }
  return {
    state: { ...state, corrections: [...state.corrections, correction] },
    audit: audit(actor, 'timeclock.correction_requested', correction.id, serverNow, { entryId: input.entryId }),
  }
}

export function decideTimeCorrection(
  actor: Actor, team: TeamState, state: PontoEscalasState,
  correctionId: string, approve: boolean, serverNow = new Date().toISOString(),
): PontoResult {
  assertTeam(team, state)
  actor = resolveActor(team, actor)
  assertCan(actor, 'timeclock.corrections.approve')
  const correction = state.corrections.find((c) => c.id === correctionId)
  if (!correction) throw new Error('Correção não encontrada neste estabelecimento.')
  if (correction.employeeId === actor.employeeId) throw new Error('Gestor não aprova a própria correção.')
  if (correction.status !== 'pending') throw new Error('Correção já decidida.')
  const decided: TimeCorrection = {
    ...correction, status: approve ? 'approved' : 'rejected',
    decidedBy: actor.employeeId, decidedAt: serverNow,
  }
  const entries = approve
    ? state.entries.map((e) => (e.id === correction.entryId ? { ...e, correctedAt: correction.proposedAt } : e))
    : state.entries
  return {
    state: { ...state, entries, corrections: state.corrections.map((c) => (c.id === correctionId ? decided : c)) },
    audit: audit(actor, approve ? 'timeclock.correction_approved' : 'timeclock.correction_rejected', correctionId, serverNow, { employeeId: correction.employeeId }),
  }
}

/** Minutos trabalhados confirmados; pendente offline não entra no total. */
export function workedMinutes(state: PontoEscalasState, employeeId: string): number {
  const entries = employeeEntries(state, employeeId).filter((e) => e.status === 'confirmed')
  let total = 0
  let start: number | null = null
  let breakStart: number | null = null
  for (const entry of entries) {
    const at = Date.parse(effectiveEntryAt(entry))
    if (entry.kind === 'clock_in') start = at
    if (entry.kind === 'break_start') breakStart = at
    if (entry.kind === 'break_end' && start !== null && breakStart !== null) {
      total -= Math.max(0, at - breakStart)
      breakStart = null
    }
    if (entry.kind === 'clock_out' && start !== null) {
      total += Math.max(0, at - start)
      start = null
      breakStart = null
    }
  }
  return Math.round(total / 60_000)
}

/**
 * Funcionário vê só o próprio ponto; quem aprova correções vê o do time.
 * Configurar escala, sozinho, não abre a jornada alheia.
 */
export function visibleEntries(actor: Actor, state: PontoEscalasState): TimeEntry[] {
  if (!actor.active) return []
  if (can(actor, 'timeclock.corrections.approve')) return [...state.entries]
  return state.entries.filter((e) => e.employeeId === actor.employeeId)
}

// ---------- Escalas ----------

const DATE = /^\d{4}-\d{2}-\d{2}$/
const TIME = /^([01]\d|2[0-3]):[0-5]\d$/

function dayOrdinal(date: string): number {
  if (!DATE.test(date)) throw new Error('Data inválida, use YYYY-MM-DD.')
  const ms = Date.parse(`${date}T00:00:00Z`)
  if (!Number.isFinite(ms) || new Date(ms).toISOString().slice(0, 10) !== date) throw new Error('Data inválida.')
  return ms / 86_400_000
}

function timeMinutes(time: string): number {
  if (!TIME.test(time)) throw new Error('Horário inválido, use HH:MM.')
  const [h, m] = time.split(':').map(Number)
  return h * 60 + m
}

/** Intervalo absoluto em minutos; turno que vira a noite termina no dia seguinte. */
export function shiftInterval(shift: Pick<Shift, 'date' | 'start' | 'end'>): { start: number; end: number } {
  const base = dayOrdinal(shift.date) * 1440
  const start = base + timeMinutes(shift.start)
  let end = base + timeMinutes(shift.end)
  if (end <= start) end += 1440
  return { start, end }
}

export function shiftDuration(shift: Pick<Shift, 'date' | 'start' | 'end' | 'kind'>): number {
  if (shift.kind === 'day_off') return 0
  const { start, end } = shiftInterval(shift)
  return end - start
}

export type ShiftConflict = { shiftId: string; reason: string }

export function detectShiftConflicts(state: PontoEscalasState, candidate: Shift, ignoreShiftId?: string): ShiftConflict[] {
  const conflicts: ShiftConflict[] = []
  const interval = shiftInterval(candidate)
  for (const shift of state.shifts) {
    if (shift.id === ignoreShiftId || shift.status !== 'scheduled' || shift.employeeId !== candidate.employeeId) continue
    if (candidate.kind === 'day_off' || shift.kind === 'day_off') {
      if (shift.date === candidate.date && shift.kind !== candidate.kind) {
        conflicts.push({ shiftId: shift.id, reason: 'Folga e trabalho no mesmo dia.' })
      }
      continue
    }
    const other = shiftInterval(shift)
    if (interval.start < other.end && other.start < interval.end) {
      conflicts.push({ shiftId: shift.id, reason: 'Turnos sobrepostos para o mesmo funcionário.' })
    }
  }
  return conflicts
}

function validateShiftInput(input: { date: string; start: string; end: string; kind: ShiftKind }): void {
  dayOrdinal(input.date)
  timeMinutes(input.start)
  timeMinutes(input.end)
  if (input.kind === 'work' && input.start === input.end) throw new Error('Turno não pode começar e terminar no mesmo horário.')
  if (input.kind === 'work' && shiftDuration({ ...input }) > 16 * 60) throw new Error('Turno acima de 16 horas.')
}

export function createShift(
  actor: Actor, team: TeamState, state: PontoEscalasState,
  input: { id: string; employeeId: string; date: string; start: string; end: string; kind?: ShiftKind; note?: string; establishmentId?: string },
  serverNow = new Date().toISOString(),
): PontoResult {
  assertTeam(team, state)
  actor = resolveActor(team, actor)
  assertCan(actor, 'schedules.configure')
  if (input.establishmentId !== undefined && input.establishmentId !== state.establishmentId) {
    throw new Error('Registro pertence a outro estabelecimento.')
  }
  activeEmployee(team, input.employeeId)
  if (!input.id.trim() || state.shifts.some((s) => s.id === input.id)) throw new Error('Identificador de escala já existe.')
  const shift: Shift = {
    id: input.id, establishmentId: state.establishmentId, employeeId: input.employeeId,
    date: input.date, start: input.start, end: input.end,
    kind: input.kind ?? 'work', status: 'scheduled', note: input.note?.trim() || null,
  }
  validateShiftInput(shift)
  const conflicts = detectShiftConflicts(state, shift)
  if (conflicts.length) throw new Error(`Conflito de escala: ${conflicts[0].reason}`)
  return {
    state: { ...state, shifts: [...state.shifts, shift] },
    audit: audit(actor, shift.kind === 'day_off' ? 'schedule.day_off_created' : 'schedule.shift_created', shift.id, serverNow, { employeeId: shift.employeeId, date: shift.date }),
  }
}

export function cancelShift(actor: Actor, team: TeamState, state: PontoEscalasState, shiftId: string, serverNow = new Date().toISOString()): PontoResult {
  assertTeam(team, state)
  actor = resolveActor(team, actor)
  assertCan(actor, 'schedules.configure')
  const shift = state.shifts.find((s) => s.id === shiftId)
  if (!shift) throw new Error('Escala não encontrada neste estabelecimento.')
  if (shift.status === 'cancelled') throw new Error('Escala já cancelada.')
  const shifts = state.shifts.map((s) => (s.id === shiftId ? { ...s, status: 'cancelled' as const } : s))
  const swaps = state.swaps.map((s) => (
    (s.shiftId === shiftId || s.targetShiftId === shiftId) && (s.status === 'pending_target' || s.status === 'pending_manager')
      ? { ...s, status: 'cancelled' as const }
      : s
  ))
  return {
    state: { ...state, shifts, swaps },
    audit: audit(actor, 'schedule.shift_cancelled', shiftId, serverNow, { employeeId: shift.employeeId }),
  }
}

export function visibleShifts(actor: Actor, state: PontoEscalasState): Shift[] {
  if (!actor.active) return []
  if (can(actor, 'schedules.configure')) return [...state.shifts]
  return state.shifts.filter((s) => s.employeeId === actor.employeeId)
}

export function requestShiftSwap(
  actor: Actor, team: TeamState, state: PontoEscalasState,
  input: { id: string; shiftId: string; targetId: string; targetShiftId?: string; reason: string },
  serverNow = new Date().toISOString(),
): PontoResult {
  assertTeam(team, state)
  actor = resolveActor(team, actor)
  activeEmployee(team, input.targetId)
  if (input.targetId === actor.employeeId) throw new Error('Troca precisa de outro funcionário.')
  const shift = state.shifts.find((s) => s.id === input.shiftId)
  if (!shift || shift.employeeId !== actor.employeeId || shift.status !== 'scheduled' || shift.kind !== 'work') {
    throw new Error('Turno não encontrado para este funcionário.')
  }
  if (input.targetShiftId) {
    const targetShift = state.shifts.find((s) => s.id === input.targetShiftId)
    if (!targetShift || targetShift.employeeId !== input.targetId || targetShift.status !== 'scheduled' || targetShift.kind !== 'work') {
      throw new Error('Turno do colega não encontrado.')
    }
  }
  const reason = input.reason.trim()
  if (reason.length < 3 || reason.length > 300) throw new Error('Motivo da troca obrigatório.')
  if (!input.id.trim() || state.swaps.some((s) => s.id === input.id)) throw new Error('Identificador de troca já existe.')
  if (state.swaps.some((s) => s.shiftId === input.shiftId && (s.status === 'pending_target' || s.status === 'pending_manager'))) {
    throw new Error('Já existe troca pendente para este turno.')
  }
  const swap: ShiftSwap = {
    id: input.id, establishmentId: state.establishmentId,
    requesterId: actor.employeeId, targetId: input.targetId,
    shiftId: input.shiftId, targetShiftId: input.targetShiftId ?? null,
    reason, status: 'pending_target', requestedAt: serverNow, decidedBy: null, decidedAt: null,
  }
  return {
    state: { ...state, swaps: [...state.swaps, swap] },
    audit: audit(actor, 'schedule.swap_requested', swap.id, serverNow, { targetId: input.targetId, shiftId: input.shiftId }),
  }
}

export function respondShiftSwap(
  actor: Actor, team: TeamState, state: PontoEscalasState,
  swapId: string, accept: boolean, serverNow = new Date().toISOString(),
): PontoResult {
  assertTeam(team, state)
  actor = resolveActor(team, actor)
  const swap = state.swaps.find((s) => s.id === swapId)
  if (!swap || swap.targetId !== actor.employeeId) throw new Error('Troca não encontrada para este funcionário.')
  if (swap.status !== 'pending_target') throw new Error('Troca não aguarda resposta do colega.')
  const updated: ShiftSwap = { ...swap, status: accept ? 'pending_manager' : 'rejected', decidedAt: accept ? null : serverNow }
  return {
    state: { ...state, swaps: state.swaps.map((s) => (s.id === swapId ? updated : s)) },
    audit: audit(actor, accept ? 'schedule.swap_accepted_by_target' : 'schedule.swap_rejected_by_target', swapId, serverNow),
  }
}

export function decideShiftSwap(
  actor: Actor, team: TeamState, state: PontoEscalasState,
  swapId: string, approve: boolean, serverNow = new Date().toISOString(),
): PontoResult {
  assertTeam(team, state)
  actor = resolveActor(team, actor)
  assertCan(actor, 'schedules.configure')
  const swap = state.swaps.find((s) => s.id === swapId)
  if (!swap) throw new Error('Troca não encontrada neste estabelecimento.')
  if (swap.requesterId === actor.employeeId || swap.targetId === actor.employeeId) {
    throw new Error('Gestor não aprova a própria troca.')
  }
  if (swap.status !== 'pending_manager') throw new Error('Troca ainda não foi aceita pelo colega.')
  if (!approve) {
    const rejected: ShiftSwap = { ...swap, status: 'rejected', decidedBy: actor.employeeId, decidedAt: serverNow }
    return {
      state: { ...state, swaps: state.swaps.map((s) => (s.id === swapId ? rejected : s)) },
      audit: audit(actor, 'schedule.swap_rejected', swapId, serverNow),
    }
  }
  const shifts = state.shifts.map((shift) => {
    if (shift.id === swap.shiftId) return { ...shift, employeeId: swap.targetId }
    if (swap.targetShiftId && shift.id === swap.targetShiftId) return { ...shift, employeeId: swap.requesterId }
    return shift
  })
  const nextState = { ...state, shifts }
  for (const changed of shifts.filter((s) => s.id === swap.shiftId || s.id === swap.targetShiftId)) {
    const conflicts = detectShiftConflicts(nextState, changed, changed.id)
    if (conflicts.length) throw new Error(`Troca gera conflito: ${conflicts[0].reason}`)
  }
  const approved: ShiftSwap = { ...swap, status: 'approved', decidedBy: actor.employeeId, decidedAt: serverNow }
  return {
    state: { ...nextState, swaps: state.swaps.map((s) => (s.id === swapId ? approved : s)) },
    audit: audit(actor, 'schedule.swap_approved', swapId, serverNow, { requesterId: swap.requesterId, targetId: swap.targetId }),
  }
}
