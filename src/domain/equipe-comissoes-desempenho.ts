// Brubar Equipe (Premium) — Fase 6: comissões e desempenho.
// Domínio puro e imutável, auditoria em toda operação. Valores em centavos
// inteiros. Comissão só nasce de venda real paga e atribuída; estorno ou
// cancelamento revertem. Desempenho só soma registros reais recebidos —
// sem dado, contagem zero e ticket nulo, nunca métrica inventada.

import { assertCan, can, type Actor } from './equipe.ts'
import { actorFromEmployee, type TeamAuditEvent, type TeamState } from './equipe-funcionarios.ts'
import type { TeamTask } from './equipe-tarefas-comunicados.ts'

export type CommissionTarget = { type: 'employee' | 'role'; id: string }
export type CommissionKind = 'percent' | 'fixed_per_sale'

export type CommissionRule = {
  id: string
  establishmentId: string
  target: CommissionTarget
  kind: CommissionKind
  /** Percentual da venda (5 = 5%). Só para kind percent. */
  percent: number | null
  /** Valor fixo por venda, em centavos. Só para kind fixed_per_sale. */
  fixedCents: number | null
  effectiveFrom: string
  effectiveTo: string | null
  active: boolean
  createdBy: string
  createdAt: string
  deactivatedBy: string | null
  deactivatedAt: string | null
}

/** Venda real já registrada pelo checkout; o domínio não cria venda. */
export type AttributedSale = {
  id: string
  establishmentId: string
  employeeId: string
  amountCents: number
  status: 'paid' | 'cancelled' | 'refunded'
  soldAt: string
}

export type CommissionEntry = {
  id: string
  establishmentId: string
  saleId: string
  employeeId: string
  ruleId: string
  saleAmountCents: number
  amountCents: number
  status: 'accrued' | 'reversed'
  soldAt: string
  createdAt: string
  reversedBy: string | null
  reversedAt: string | null
  reversalReason: 'cancelled' | 'refunded' | null
}

export type ComissoesState = {
  establishmentId: string
  rules: CommissionRule[]
  entries: CommissionEntry[]
}

export type ComissoesResult = {
  state: ComissoesState
  audit: TeamAuditEvent
  entry: CommissionEntry | null
  duplicate?: boolean
}

export function createComissoesState(establishmentId: string): ComissoesState {
  if (!establishmentId.trim()) throw new Error('Estabelecimento obrigatório.')
  return { establishmentId, rules: [], entries: [] }
}

function audit(actor: Actor, action: string, targetId: string, at: string, details: TeamAuditEvent['details'] = {}): TeamAuditEvent {
  return { action, actorEmployeeId: actor.employeeId, targetId, at, details }
}

function assertTeam(team: TeamState, state: ComissoesState): void {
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

function benefitsActor(actor: Actor, target: CommissionTarget): boolean {
  return target.type === 'employee' ? target.id === actor.employeeId : target.id === actor.role.id
}

export type CreateCommissionRuleInput = {
  id: string
  target: CommissionTarget
  kind: CommissionKind
  percent?: number
  fixedCents?: number
  effectiveFrom: string
  effectiveTo?: string | null
}

export function createCommissionRule(
  actor: Actor, team: TeamState, state: ComissoesState,
  input: CreateCommissionRuleInput, now: string,
): ComissoesResult {
  assertTeam(team, state)
  const real = resolveActor(team, actor)
  // Regra de comissão é decisão financeira: exige permissão de
  // configurar; ver relatório financeiro não autoriza criar regra.
  assertCan(real, 'commissions.configure')
  if (state.rules.some((r) => r.id === input.id)) throw new Error('Regra de comissão já existe.')
  if (input.target.type === 'employee') {
    if (!team.employees.some((e) => e.id === input.target.id)) {
      throw new Error('Funcionário não encontrado neste estabelecimento.')
    }
  } else if (!team.roles.some((r) => r.id === input.target.id)) {
    throw new Error('Cargo não encontrado neste estabelecimento.')
  }
  // Ninguém cria a própria comissão; proprietário é a exceção auditada.
  if (!real.role.isOwner && benefitsActor(real, input.target)) {
    throw new Error('Você não pode criar regra de comissão para si mesmo.')
  }
  let percent: number | null = null
  let fixedCents: number | null = null
  if (input.kind === 'percent') {
    if (input.percent === undefined || !(input.percent > 0 && input.percent <= 100)) {
      throw new Error('Percentual de comissão deve ficar entre 0 e 100.')
    }
    percent = input.percent
  } else if (input.kind === 'fixed_per_sale') {
    if (input.fixedCents === undefined || !Number.isInteger(input.fixedCents) || input.fixedCents <= 0) {
      throw new Error('Valor fixo de comissão deve ser positivo, em centavos.')
    }
    fixedCents = input.fixedCents
  } else {
    throw new Error('Tipo de comissão inválido.')
  }
  const from = validInstant(input.effectiveFrom, 'Início da vigência')
  const to = input.effectiveTo ? validInstant(input.effectiveTo, 'Fim da vigência') : null
  if (to !== null && to <= from) throw new Error('Fim da vigência precisa ser depois do início.')
  const rule: CommissionRule = {
    id: input.id, establishmentId: state.establishmentId, target: input.target,
    kind: input.kind, percent, fixedCents,
    effectiveFrom: input.effectiveFrom, effectiveTo: input.effectiveTo ?? null,
    active: true, createdBy: real.employeeId, createdAt: now,
    deactivatedBy: null, deactivatedAt: null,
  }
  return {
    state: { ...state, rules: [...state.rules, rule] },
    audit: audit(real, 'commission_rule.created', rule.id, now, {
      targetType: rule.target.type, targetId: rule.target.id, kind: rule.kind,
      percent, fixedCents,
    }),
    entry: null,
  }
}

export function deactivateCommissionRule(
  actor: Actor, team: TeamState, state: ComissoesState, ruleId: string, now: string,
): ComissoesResult {
  assertTeam(team, state)
  const real = resolveActor(team, actor)
  assertCan(real, 'commissions.configure')
  const rule = state.rules.find((r) => r.id === ruleId)
  if (!rule) throw new Error('Regra de comissão não encontrada neste estabelecimento.')
  if (!rule.active) {
    return { state, audit: audit(real, 'commission_rule.deactivate_duplicate', ruleId, now), entry: null, duplicate: true }
  }
  const next = { ...rule, active: false, deactivatedBy: real.employeeId, deactivatedAt: now }
  return {
    state: { ...state, rules: state.rules.map((r) => (r.id === ruleId ? next : r)) },
    audit: audit(real, 'commission_rule.deactivated', ruleId, now),
    entry: null,
  }
}

/** Regra do funcionário vence a do cargo; entre iguais, vigência mais recente. */
function ruleForSale(team: TeamState, state: ComissoesState, sale: AttributedSale): CommissionRule | null {
  const employee = team.employees.find((e) => e.id === sale.employeeId)
  if (!employee) return null
  const soldAt = validInstant(sale.soldAt, 'Data da venda')
  const applicable = state.rules.filter((r) => {
    if (!r.active) return false
    const from = Date.parse(r.effectiveFrom)
    const to = r.effectiveTo ? Date.parse(r.effectiveTo) : Infinity
    if (!(soldAt >= from && soldAt < to)) return false
    return r.target.type === 'employee' ? r.target.id === employee.id : r.target.id === employee.roleId
  })
  applicable.sort((a, b) => {
    const specificity = (r: CommissionRule) => (r.target.type === 'employee' ? 1 : 0)
    return specificity(b) - specificity(a) || Date.parse(b.effectiveFrom) - Date.parse(a.effectiveFrom)
  })
  return applicable[0] ?? null
}

/**
 * Gera a comissão de uma venda paga. Idempotente por venda: registrar a
 * mesma venda de novo não duplica. Sem regra vigente, nenhuma comissão.
 */
export function recordSaleCommission(
  actor: Actor, team: TeamState, state: ComissoesState, sale: AttributedSale, now: string,
): ComissoesResult {
  assertTeam(team, state)
  const real = resolveActor(team, actor)
  if (sale.establishmentId !== state.establishmentId) throw new Error('Registro pertence a outro estabelecimento.')
  if (sale.status !== 'paid') throw new Error('Comissão só nasce de venda paga.')
  if (!Number.isInteger(sale.amountCents) || sale.amountCents <= 0) throw new Error('Valor da venda inválido.')
  if (!team.employees.some((e) => e.id === sale.employeeId)) {
    throw new Error('Funcionário não encontrado neste estabelecimento.')
  }
  const existing = state.entries.find((e) => e.saleId === sale.id)
  if (existing) {
    return { state, audit: audit(real, 'commission.record_duplicate', sale.id, now), entry: existing, duplicate: true }
  }
  const rule = ruleForSale(team, state, sale)
  if (!rule) {
    return { state, audit: audit(real, 'commission.none', sale.id, now, { employeeId: sale.employeeId }), entry: null }
  }
  const amountCents = rule.kind === 'percent'
    ? Math.round((sale.amountCents * (rule.percent ?? 0)) / 100)
    : (rule.fixedCents ?? 0)
  const entry: CommissionEntry = {
    id: `commission-${sale.id}`, establishmentId: state.establishmentId,
    saleId: sale.id, employeeId: sale.employeeId, ruleId: rule.id,
    saleAmountCents: sale.amountCents, amountCents, status: 'accrued',
    soldAt: sale.soldAt, createdAt: now,
    reversedBy: null, reversedAt: null, reversalReason: null,
  }
  return {
    state: { ...state, entries: [...state.entries, entry] },
    audit: audit(real, 'commission.accrued', entry.id, now, {
      saleId: sale.id, employeeId: sale.employeeId, amountCents,
    }),
    entry,
  }
}

/** Estorno/cancelamento da venda reverte a comissão; repetir não reverte duas vezes. */
export function reverseSaleCommission(
  actor: Actor, team: TeamState, state: ComissoesState,
  saleId: string, reason: 'cancelled' | 'refunded', now: string,
): ComissoesResult {
  assertTeam(team, state)
  const real = resolveActor(team, actor)
  assertCan(real, 'refunds.approve')
  const entry = state.entries.find((e) => e.saleId === saleId)
  if (!entry) throw new Error('Comissão não encontrada neste estabelecimento.')
  if (entry.status === 'reversed') {
    return { state, audit: audit(real, 'commission.reverse_duplicate', entry.id, now), entry, duplicate: true }
  }
  const next: CommissionEntry = {
    ...entry, status: 'reversed', reversedBy: real.employeeId, reversedAt: now, reversalReason: reason,
  }
  return {
    state: { ...state, entries: state.entries.map((e) => (e.id === entry.id ? next : e)) },
    audit: audit(real, 'commission.reversed', entry.id, now, { saleId, reason, amountCents: entry.amountCents }),
    entry: next,
  }
}

export type Period = { from: string; to: string }

function periodBounds(period: Period): { from: number; to: number } {
  const from = validInstant(period.from, 'Início do período')
  const to = validInstant(period.to, 'Fim do período')
  if (to <= from) throw new Error('Fim do período precisa ser depois do início.')
  if (to - from > 366 * 24 * 60 * 60_000) throw new Error('Período máximo de 366 dias por consulta.')
  return { from, to }
}

const inPeriod = (iso: string, bounds: { from: number; to: number }) => {
  const ms = Date.parse(iso)
  return Number.isFinite(ms) && ms >= bounds.from && ms < bounds.to
}

export type CommissionSummary = {
  employeeId: string
  accruedCents: number
  reversedCents: number
  netCents: number
  salesCount: number
}

function summarizeEntries(state: ComissoesState, employeeId: string, bounds: { from: number; to: number }): CommissionSummary {
  const entries = state.entries.filter((e) => e.employeeId === employeeId && inPeriod(e.soldAt, bounds))
  const accruedCents = entries.filter((e) => e.status === 'accrued').reduce((sum, e) => sum + e.amountCents, 0)
  const reversedCents = entries.filter((e) => e.status === 'reversed').reduce((sum, e) => sum + e.amountCents, 0)
  return {
    employeeId, accruedCents, reversedCents, netCents: accruedCents,
    salesCount: entries.filter((e) => e.status === 'accrued').length,
  }
}

/**
 * Própria comissão sempre visível. A de outra pessoa ou do time exige
 * relatório financeiro — desempenho operacional não abre o bolso alheio.
 */
export function commissionSummary(
  actor: Actor, team: TeamState, state: ComissoesState, period: Period, employeeId?: string,
): CommissionSummary {
  assertTeam(team, state)
  const real = resolveActor(team, actor)
  const targetId = employeeId ?? real.employeeId
  if (targetId !== real.employeeId) assertCan(real, 'reports.financial.view')
  if (!team.employees.some((e) => e.id === targetId)) {
    throw new Error('Funcionário não encontrado neste estabelecimento.')
  }
  return summarizeEntries(state, targetId, periodBounds(period))
}

export function teamCommissionSummary(
  actor: Actor, team: TeamState, state: ComissoesState, period: Period,
): CommissionSummary[] {
  assertTeam(team, state)
  const real = resolveActor(team, actor)
  assertCan(real, 'reports.financial.view')
  const bounds = periodBounds(period)
  // Passada única pelos lançamentos (sábado à noite: funcionário x
  // lançamento em laço aninhado crescia quadrático).
  const byEmployee = new Map<string, CommissionSummary>(
    team.employees.map((e) => [e.id, {
      employeeId: e.id, accruedCents: 0, reversedCents: 0, netCents: 0, salesCount: 0,
    }]),
  )
  for (const entry of state.entries) {
    const summary = byEmployee.get(entry.employeeId)
    if (!summary || !inPeriod(entry.soldAt, bounds)) continue
    if (entry.status === 'accrued') {
      summary.accruedCents += entry.amountCents
      summary.salesCount += 1
    } else {
      summary.reversedCents += entry.amountCents
    }
  }
  for (const summary of byEmployee.values()) summary.netCents = summary.accruedCents
  return team.employees.map((e) => byEmployee.get(e.id)!)
}

export type AttendanceRecord = {
  id: string
  establishmentId: string
  employeeId: string
  completedAt: string
}

export type WorkedMinutesRecord = {
  establishmentId: string
  employeeId: string
  at: string
  minutes: number
}

/** Fatos reais vindos dos outros módulos; nada aqui é estimado. */
export type PerformanceFacts = {
  sales: AttributedSale[]
  attendances: AttendanceRecord[]
  tasks: TeamTask[]
  workedMinutes: WorkedMinutesRecord[]
}

export type PerformanceSummary = {
  employeeId: string
  salesCount: number
  /** Nulo sem permissão financeira; nunca estimado. */
  salesAmountCents: number | null
  attendancesCount: number
  /** Ticket médio por venda paga; nulo sem venda ou sem permissão. */
  averageTicketCents: number | null
  tasksCompleted: number
  tasksCompletedOnTime: number
  workedMinutes: number
  commissionNetCents: number | null
}

function summarizePerformance(
  real: Actor, team: TeamState, state: ComissoesState,
  facts: PerformanceFacts, employeeId: string, bounds: { from: number; to: number },
): PerformanceSummary {
  const own = employeeId === real.employeeId
  // Próprio dinheiro só para quem já vê valores no trabalho (mesma regra
  // da seção de comissões do portal); cozinheiro/auxiliar não recebem
  // valor de venda/comissão pela rota de desempenho.
  const ownMoney = own && (can(real, 'comanda.values.view')
    || can(real, 'payments.register') || can(real, 'performance.view'))
  const seesMoney = ownMoney || can(real, 'revenue.view') || can(real, 'reports.financial.view')
  const sales = facts.sales.filter((s) =>
    s.establishmentId === state.establishmentId && s.employeeId === employeeId &&
    s.status === 'paid' && inPeriod(s.soldAt, bounds))
  const salesAmountCents = sales.reduce((sum, s) => sum + s.amountCents, 0)
  const attendancesCount = facts.attendances.filter((a) =>
    a.establishmentId === state.establishmentId && a.employeeId === employeeId &&
    inPeriod(a.completedAt, bounds)).length
  const completedTasks = facts.tasks.filter((t) =>
    t.establishmentId === state.establishmentId && t.completedBy === employeeId &&
    t.status === 'completed' && t.completedAt !== null && inPeriod(t.completedAt, bounds))
  const workedMinutes = facts.workedMinutes
    .filter((w) => w.establishmentId === state.establishmentId && w.employeeId === employeeId && inPeriod(w.at, bounds))
    .reduce((sum, w) => sum + (Number.isFinite(w.minutes) && w.minutes > 0 ? w.minutes : 0), 0)
  void team
  return {
    employeeId,
    salesCount: sales.length,
    salesAmountCents: seesMoney ? salesAmountCents : null,
    attendancesCount,
    averageTicketCents: seesMoney && sales.length > 0 ? Math.round(salesAmountCents / sales.length) : null,
    tasksCompleted: completedTasks.length,
    tasksCompletedOnTime: completedTasks.filter((t) => Date.parse(t.completedAt!) <= Date.parse(t.dueAt)).length,
    workedMinutes,
    commissionNetCents: seesMoney ? summarizeEntries(state, employeeId, bounds).netCents : null,
  }
}

/**
 * Próprio desempenho sempre; o de outra pessoa exige performance.view.
 * Valores em reais só com faturamento/relatório financeiro (ou o próprio).
 */
export function performanceSummary(
  actor: Actor, team: TeamState, state: ComissoesState,
  facts: PerformanceFacts, period: Period, employeeId?: string,
): PerformanceSummary {
  assertTeam(team, state)
  const real = resolveActor(team, actor)
  const targetId = employeeId ?? real.employeeId
  if (targetId !== real.employeeId) assertCan(real, 'performance.view')
  if (!team.employees.some((e) => e.id === targetId)) {
    throw new Error('Funcionário não encontrado neste estabelecimento.')
  }
  return summarizePerformance(real, team, state, facts, targetId, periodBounds(period))
}

export function teamPerformanceSummary(
  actor: Actor, team: TeamState, state: ComissoesState,
  facts: PerformanceFacts, period: Period,
): PerformanceSummary[] {
  assertTeam(team, state)
  const real = resolveActor(team, actor)
  assertCan(real, 'performance.view')
  const bounds = periodBounds(period)
  // Agrupa os fatos uma vez; sem isso cada funcionário varria todas as
  // vendas/tarefas do período (quadrático no fechamento do sábado).
  const group = <T,>(rows: T[], employeeId: (row: T) => string | null) => {
    const map = new Map<string, T[]>()
    for (const row of rows) {
      const id = employeeId(row)
      if (!id) continue
      const list = map.get(id)
      if (list) list.push(row)
      else map.set(id, [row])
    }
    return map
  }
  const salesBy = group(facts.sales, (row) => row.employeeId)
  const attendancesBy = group(facts.attendances, (row) => row.employeeId)
  const tasksBy = group(facts.tasks, (row) => row.completedBy)
  const workedBy = group(facts.workedMinutes, (row) => row.employeeId)
  const entriesBy = group(state.entries, (row) => row.employeeId)
  return team.employees.map((e) => summarizePerformance(
    real, team,
    { ...state, entries: entriesBy.get(e.id) ?? [] },
    {
      sales: salesBy.get(e.id) ?? [],
      attendances: attendancesBy.get(e.id) ?? [],
      tasks: tasksBy.get(e.id) ?? [],
      workedMinutes: workedBy.get(e.id) ?? [],
    },
    e.id, bounds,
  ))
}
