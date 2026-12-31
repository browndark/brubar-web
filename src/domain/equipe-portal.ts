// Brubar Equipe (Premium) — Fase 3: portal do funcionário.
// Domínio puro: monta o que cada funcionário vê, filtrado por cargo/
// permissões e SOMENTE com dados próprios. O backend deve montar o
// portal a partir da sessão autenticada, nunca de employeeId vindo do
// frontend, e revalidar entitlement Premium em toda rota.

import { can, equipeAvailable, type Actor } from './equipe.ts'
import { actorFromEmployee, type TeamState, type WorkSchedule } from './equipe-funcionarios.ts'

export type PortalSectionKey =
  | 'jornada' | 'ponto' | 'escala' | 'tarefas'
  | 'desempenho' | 'comissoes' | 'comunicados' | 'solicitacoes'

export type PortalSection = { key: PortalSectionKey; name: string }

const SECTION_NAMES: Record<PortalSectionKey, string> = {
  jornada: 'Minha jornada',
  ponto: 'Meu ponto',
  escala: 'Minha escala',
  tarefas: 'Minhas tarefas',
  desempenho: 'Meu desempenho',
  comissoes: 'Minhas comissões',
  comunicados: 'Comunicados',
  solicitacoes: 'Solicitações ao gestor',
}

const ALL_SECTIONS = Object.keys(SECTION_NAMES) as PortalSectionKey[]

/**
 * Seções do portal por permissão. Jornada/ponto/escala/comunicados/
 * solicitações são do próprio funcionário; desempenho e comissões são
 * sempre só os próprios números. Financeiro geral NÃO é seção do
 * portal: entra só como resumo, e só com permissão específica.
 */
export function portalSections(actor: Actor | null | undefined): PortalSection[] {
  if (!actor?.active) return []
  const visible = ALL_SECTIONS.filter((key) => {
    switch (key) {
      case 'comissoes':
        // Quem atende, cobra ou acompanha desempenho vê a própria comissão.
        return can(actor, 'comanda.values.view') || can(actor, 'payments.register') || can(actor, 'performance.view')
      default:
        return true
    }
  })
  return visible.map((key) => ({ key, name: SECTION_NAMES[key] }))
}

export type PortalTimeEntry = {
  id: string; establishmentId: string; employeeId: string
  kind: 'entrada' | 'intervalo_inicio' | 'intervalo_fim' | 'saida'
  at: string
}
export type PortalTask = {
  id: string; establishmentId: string; assigneeEmployeeId: string
  /** Tarefa atribuída ao cargo: entra no portal de quem tem esse cargo. */
  assigneeRoleId?: string | null
  title: string; status: 'aberta' | 'em_andamento' | 'concluida'
  dueAt: string | null
}
export type PortalShift = {
  id: string; establishmentId: string; employeeId: string
  date: string; start: string; end: string
  kind: 'work' | 'day_off'; status: 'scheduled' | 'cancelled'
  note: string | null
}
export type PortalAnnouncement = {
  id: string; establishmentId: string; title: string; body: string
  audience: 'todos' | 'cargo' | 'funcionario'
  roleIds?: string[]; employeeIds?: string[]
  publishedAt: string
}
export type PortalRequest = {
  id: string; establishmentId: string; employeeId: string
  kind: 'correcao_ponto' | 'troca_turno' | 'folga' | 'outro'
  status: 'pendente' | 'aprovada' | 'rejeitada'
  createdAt: string
}
export type PortalSale = {
  id: string; establishmentId: string; employeeId: string
  amountCents: number; at: string
}
export type PortalCommission = {
  id: string; establishmentId: string; employeeId: string
  amountCents: number; kind: 'comissao' | 'gorjeta'; at: string
}

export type PortalData = {
  timeEntries?: PortalTimeEntry[]
  shifts?: PortalShift[]
  tasks?: PortalTask[]
  announcements?: PortalAnnouncement[]
  requests?: PortalRequest[]
  sales?: PortalSale[]
  commissions?: PortalCommission[]
  /** Totais do estabelecimento: só entram no portal com permissão. */
  establishmentRevenueCents?: number | null
  ownCashCents?: number | null
}

export type PortalBlocked = { blocked: true; reason: 'sem_premium' | 'sem_acesso'; sections: [] }

export type EmployeePortal = {
  blocked: false
  employee: { id: string; name: string; roleId: string; roleName: string }
  sections: PortalSection[]
  schedule: WorkSchedule
  timeEntries: PortalTimeEntry[]
  shifts: PortalShift[]
  tasks: PortalTask[]
  announcements: PortalAnnouncement[]
  requests: PortalRequest[]
  performance: {
    salesCount: number
    /** Vendas próprias só para quem pode ver valores; senão null. */
    ownSalesCents: number | null
    /** Faturamento geral só com revenue.view; garçom nunca recebe. */
    establishmentRevenueCents: number | null
    /** Próprio caixa só com cash.own.view. */
    ownCashCents: number | null
  }
  commissions: { entries: PortalCommission[]; totalCents: number } | null
}

export type PortalResult = PortalBlocked | EmployeePortal

const byDateDesc = <T extends { at?: string; publishedAt?: string; createdAt?: string }>(a: T, b: T) =>
  String(b.at ?? b.publishedAt ?? b.createdAt ?? '').localeCompare(String(a.at ?? a.publishedAt ?? a.createdAt ?? ''))

/**
 * Monta o portal. Não-Premium bloqueia antes de qualquer dado.
 * Convidado/desligado/inexistente: mesmo bloqueio genérico, sem vazar
 * se o funcionário existe. Todo registro de outro funcionário ou de
 * outro estabelecimento é descartado aqui, mesmo se vier na entrada.
 */
export function buildEmployeePortal(
  state: TeamState,
  employeeId: string,
  planName: string | null | undefined,
  data: PortalData = {},
  featureStatus?: string | null,
): PortalResult {
  if (!equipeAvailable(planName, featureStatus)) {
    return { blocked: true, reason: 'sem_premium', sections: [] }
  }
  const actor = actorFromEmployee(state, employeeId)
  const employee = state.employees.find((e) => e.id === employeeId)
  if (!actor || !employee) return { blocked: true, reason: 'sem_acesso', sections: [] }

  const own = <T extends { establishmentId: string }>(rows: T[] | undefined, belongs: (row: T) => boolean): T[] =>
    (rows ?? []).filter((row) => row.establishmentId === state.establishmentId && belongs(row))

  const sections = portalSections(actor)
  const hasCommissions = sections.some((s) => s.key === 'comissoes')
  const sales = own(data.sales, (s) => s.employeeId === employeeId)
  const commissions = own(data.commissions, (c) => c.employeeId === employeeId).sort(byDateDesc)

  return {
    blocked: false,
    employee: { id: employee.id, name: employee.name, roleId: employee.roleId, roleName: actor.role.name },
    sections,
    schedule: employee.schedule,
    timeEntries: own(data.timeEntries, (t) => t.employeeId === employeeId).sort(byDateDesc),
    shifts: own(data.shifts, (s) => s.employeeId === employeeId)
      .sort((a, b) => `${a.date}T${a.start}`.localeCompare(`${b.date}T${b.start}`)),
    tasks: own(data.tasks, (t) => t.assigneeEmployeeId === employeeId
      || (t.assigneeRoleId != null && t.assigneeRoleId === employee.roleId)),
    announcements: own(data.announcements, (a) =>
      a.audience === 'todos'
      || (a.audience === 'cargo' && (a.roleIds ?? []).includes(employee.roleId))
      || (a.audience === 'funcionario' && (a.employeeIds ?? []).includes(employeeId)),
    ).sort(byDateDesc),
    requests: own(data.requests, (r) => r.employeeId === employeeId).sort(byDateDesc),
    performance: {
      salesCount: sales.length,
      ownSalesCents: can(actor, 'comanda.values.view')
        ? sales.reduce((sum, s) => sum + s.amountCents, 0)
        : null,
      establishmentRevenueCents: can(actor, 'revenue.view')
        ? (data.establishmentRevenueCents ?? null)
        : null,
      ownCashCents: can(actor, 'cash.own.view') ? (data.ownCashCents ?? null) : null,
    },
    commissions: hasCommissions
      ? { entries: commissions, totalCents: commissions.reduce((sum, c) => sum + c.amountCents, 0) }
      : null,
  }
}
