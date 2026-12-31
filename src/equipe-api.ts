// Brubar Equipe (Premium) — cliente das rotas /api/equipe/* (leitura,
// escrita, login do funcionário e aceite de convite).
//
// Contrato: server/equipe-routes.ts (registrado em server/index.ts;
// feature brubar_equipe segue FUTURE/desligada em produção). Este
// cliente só é chamado pelas telas quando o acesso já é 'available'
// (Premium + AVAILABLE); não-Premium/FUTURE/DISABLED veem a tela de
// bloqueio e nenhuma requisição sai daqui. O servidor revalida o gate
// em toda rota, então FUTURE em produção responde 403 mesmo se algo
// chamar daqui.
//
// Honestidade de estado: sucesso só existe com resposta 2xx do servidor.
// Erro HTTP, corpo não-JSON e falha de rede viram EquipeApiError com a
// mensagem do servidor quando houver — nunca um "salvo" inventado.
// Autenticação é cookie HttpOnly (funcionário ou proprietário bootstrap,
// credentials: 'include'); mutação por cookie exige x-csrf-token: o do
// funcionário vem no login e no GET /me (recarregar a página não perde
// o CSRF), o da loja vem do host. setCsrfToken troca entre os dois
// conforme a sessão ativa. Nenhum segredo é persistido aqui (memória).

import { apiUrl } from './api-url'
import type { PermissionKey } from './domain/equipe'
import type { Employee, TeamAuditEvent, TeamRole, WorkSchedule } from './domain/equipe-funcionarios'
import type {
  Shift, ShiftSwap, TimeCorrection, TimeEntry, TimeEntryKind,
} from './domain/equipe-ponto-escalas'
import type {
  Announcement, AnnouncementAudience, Assignee, TaskPriority, TeamTask,
} from './domain/equipe-tarefas-comunicados'
import type {
  CommissionKind, CommissionRule, CommissionSummary, CommissionTarget, PerformanceSummary,
} from './domain/equipe-comissoes-desempenho'
import type { PortalResult } from './domain/equipe-portal'

export class EquipeApiError extends Error {
  readonly status: number
  readonly code: string | null
  readonly details: Array<{ path: string; message: string }>

  constructor(message: string, status: number, code: string | null = null,
    details: Array<{ path: string; message: string }> = []) {
    super(message)
    this.name = 'EquipeApiError'
    this.status = status
    this.code = code
    this.details = details
  }
}

export type CreateEmployeeInput = {
  name: string
  email: string
  roleId: string
  schedule: WorkSchedule
}

export type UpdateEmployeeInput = Partial<CreateEmployeeInput>

export type CreateRoleInput = { name: string; permissions: PermissionKey[] }
export type UpdateRoleInput = Partial<CreateRoleInput>

export type RecordTimeEntryInput = {
  kind: TimeEntryKind
  /** Horário do aparelho; online o servidor manda, offline nasce pendente. */
  clientAt: string
  source: 'online' | 'offline'
  idempotencyKey: string
}

export type CreateShiftInput = {
  employeeId: string
  date: string
  start: string
  end: string
  kind?: 'work' | 'day_off'
  note?: string
}

export type CreateTaskInput = {
  title: string
  description?: string
  assignee: Assignee
  priority?: TaskPriority
  dueAt: string
  requiresConfirmation?: boolean
}

export type PublishAnnouncementInput = {
  title: string
  body: string
  audience: AnnouncementAudience
  requiresReadConfirmation?: boolean
  expiresAt?: string | null
}

export type CreateCommissionRuleInput = {
  target: CommissionTarget
  kind: CommissionKind
  percent?: number
  fixedCents?: number
  effectiveFrom: string
  effectiveTo?: string | null
}

/** Funcionário como a API expõe: sem sessionVersion (interno do servidor). */
export type PublicEmployee = Omit<Employee, 'sessionVersion'>

export type EquipeSession = {
  employee: PublicEmployee
  role: { id: string; name: string; permissions: PermissionKey[]; isOwner?: boolean }
  sections: Array<{ key: string; name: string }>
  expiresAt?: string
  /** Presente no login e no GET /me por cookie; ausente em bearer. */
  csrfToken?: string
}

export type EquipePeriod = { from: string; to: string }

/** Superfície usada pelas telas; injetável em teste/homologação. */
export type EquipeApi = {
  /** Troca o x-csrf-token ativo (funcionário logado x sessão da loja). */
  setCsrfToken(token: string | undefined): void
  // ----- Sessão do funcionário / convite -----
  loginEmployee(input: { tenant: string; email: string; password: string }): Promise<EquipeSession>
  acceptInvite(input: { tenant: string; token: string; password: string }): Promise<unknown>
  logoutEmployee(): Promise<unknown>
  getMe(): Promise<EquipeSession>
  // ----- Leitura (dados reais; servidor filtra por permissão) -----
  getPortal(): Promise<PortalResult>
  getTeam(): Promise<{ roles: TeamRole[]; employees: PublicEmployee[] }>
  getPonto(): Promise<{ aviso: string; entries: TimeEntry[]; corrections: TimeCorrection[]; workedMinutes: number }>
  getEscalas(): Promise<{ shifts: Shift[]; swaps: ShiftSwap[] }>
  getTarefas(): Promise<{ tasks: TeamTask[]; summary: unknown }>
  getComunicados(): Promise<{ announcements: Announcement[] }>
  getAuditoria(): Promise<{ events: TeamAuditEvent[] }>
  getCommissionRules(): Promise<{ rules: CommissionRule[] }>
  getTeamCommissionSummaries(period: EquipePeriod): Promise<{ summaries: CommissionSummary[] }>
  getOwnCommissionSummary(period: EquipePeriod): Promise<CommissionSummary>
  getTeamPerformance(period: EquipePeriod): Promise<{ summaries: PerformanceSummary[] }>
  // ----- Escrita -----
  createEmployee(input: CreateEmployeeInput): Promise<unknown>
  updateEmployee(id: string, input: UpdateEmployeeInput): Promise<unknown>
  deactivateEmployee(id: string): Promise<unknown>
  reactivateEmployee(id: string): Promise<unknown>
  revokeEmployeeSessions(id: string): Promise<unknown>
  /** Reemite convite de funcionário convidado; token volta uma única vez. */
  issueEmployeeInvite(id: string): Promise<unknown>
  /** Troca da própria senha; sucesso revoga todas as sessões. */
  changeOwnPassword(currentPassword: string, newPassword: string): Promise<unknown>
  createRole(input: CreateRoleInput): Promise<unknown>
  updateRole(id: string, input: UpdateRoleInput): Promise<unknown>
  deleteRole(id: string): Promise<unknown>
  recordTimeEntry(input: RecordTimeEntryInput): Promise<unknown>
  confirmOfflineEntry(id: string): Promise<unknown>
  rejectOfflineEntry(id: string): Promise<unknown>
  requestTimeCorrection(input: { entryId: string; proposedAt: string; reason: string }): Promise<unknown>
  decideTimeCorrection(id: string, approve: boolean): Promise<unknown>
  createShift(input: CreateShiftInput): Promise<unknown>
  cancelShift(id: string): Promise<unknown>
  requestShiftSwap(input: { shiftId: string; targetId: string; targetShiftId?: string; reason: string }): Promise<unknown>
  respondShiftSwap(id: string, accept: boolean): Promise<unknown>
  decideShiftSwap(id: string, approve: boolean): Promise<unknown>
  createTask(input: CreateTaskInput): Promise<unknown>
  startTask(id: string): Promise<unknown>
  completeTask(id: string): Promise<unknown>
  confirmTask(id: string): Promise<unknown>
  cancelTask(id: string): Promise<unknown>
  rejectTask(id: string, note: string): Promise<unknown>
  publishAnnouncement(input: PublishAnnouncementInput): Promise<unknown>
  markAnnouncementRead(id: string): Promise<unknown>
  createCommissionRule(input: CreateCommissionRuleInput): Promise<unknown>
  deactivateCommissionRule(id: string): Promise<unknown>
}

export type EquipeApiOptions = {
  /** Base da API; padrão: apiUrl do app ('' = mesma origem em produção). */
  baseUrl?: string
  /** x-csrf-token da sessão do funcionário (login) ou do host, se houver. */
  csrfToken?: string
  fetchFn?: typeof fetch
}

type ErrorBody = {
  error?: unknown
  code?: unknown
  details?: unknown
}

function errorFromBody(status: number, body: ErrorBody | null): EquipeApiError {
  const details = Array.isArray(body?.details)
    ? body.details.filter((item): item is { path: string; message: string } =>
      typeof item === 'object' && item !== null
      && typeof (item as { path?: unknown }).path === 'string'
      && typeof (item as { message?: unknown }).message === 'string')
    : []
  const serverMessage = typeof body?.error === 'string' && body.error.trim()
    ? body.error
    : null
  const detailText = details.length > 0
    ? ` (${details.map((d) => (d.path ? `${d.path}: ${d.message}` : d.message)).join('; ')})`
    : ''
  const fallback = status === 401
    ? 'Sua sessão expirou. Entre novamente.'
    : status === 403
      ? 'Sem permissão para esta ação.'
      : status === 404
        ? 'Recurso não encontrado no servidor. O Brubar Equipe pode ainda não estar liberado nesta conta.'
        : `Falha na API (${status}). Nada foi salvo.`
  return new EquipeApiError(
    `${serverMessage ?? fallback}${serverMessage ? detailText : ''}`,
    status,
    typeof body?.code === 'string' ? body.code : null,
    details,
  )
}

export function createEquipeApi(options: EquipeApiOptions = {}): EquipeApi {
  const baseUrl = (options.baseUrl ?? apiUrl).replace(/\/$/, '')
  const fetchFn = options.fetchFn ?? fetch
  let csrfToken = options.csrfToken

  async function request(method: string, path: string, body?: unknown): Promise<unknown> {
    const headers = new Headers()
    const hasBody = method !== 'GET' && method !== 'HEAD' && method !== 'DELETE'
    if (hasBody) headers.set('content-type', 'application/json')
    if (csrfToken) headers.set('x-csrf-token', csrfToken)
    let response: Response
    try {
      response = await fetchFn(`${baseUrl}${path}`, {
        method,
        headers,
        credentials: 'include',
        // Rotas de ação sem payload exigem corpo {} (schema strict);
        // leitura (GET) e DELETE vão sem corpo.
        body: hasBody ? JSON.stringify(body ?? {}) : undefined,
      })
    } catch {
      throw new EquipeApiError(
        method === 'GET'
          ? 'Não foi possível falar com o servidor. Verifique a conexão e tente de novo — os dados não foram carregados.'
          : 'Não foi possível falar com o servidor. Verifique a conexão e tente de novo — nada foi salvo.',
        0,
        'NETWORK_ERROR',
      )
    }
    const text = await response.text().catch(() => '')
    let parsed: unknown = null
    if (text) {
      try {
        parsed = JSON.parse(text)
      } catch {
        parsed = null
      }
    }
    if (!response.ok) {
      throw errorFromBody(response.status, (parsed ?? null) as ErrorBody | null)
    }
    if (text && parsed === null) {
      // 2xx com corpo ilegível não é sucesso comprovado.
      throw new EquipeApiError(
        'O servidor respondeu de forma inesperada. Recarregue para conferir antes de repetir a ação.',
        response.status,
        'INVALID_RESPONSE',
      )
    }
    return parsed ?? {}
  }

  const seg = (id: string) => encodeURIComponent(id)
  const post = (path: string, body?: unknown) => request('POST', path, body)
  const get = <T>(path: string) => request('GET', path) as Promise<T>
  const periodQuery = (period: EquipePeriod) =>
    `?from=${encodeURIComponent(period.from)}&to=${encodeURIComponent(period.to)}`

  return {
    setCsrfToken: (token) => { csrfToken = token || undefined },
    loginEmployee: (input) => post('/api/equipe/login', input) as Promise<EquipeSession>,
    acceptInvite: (input) => post('/api/equipe/convite/aceitar', input),
    logoutEmployee: () => post('/api/equipe/logout'),
    getMe: () => get('/api/equipe/me'),
    getPortal: () => get('/api/equipe/portal'),
    getTeam: () => get('/api/equipe/team'),
    getPonto: () => get('/api/equipe/ponto'),
    getEscalas: () => get('/api/equipe/escalas'),
    getTarefas: () => get('/api/equipe/tarefas'),
    getComunicados: () => get('/api/equipe/comunicados'),
    getAuditoria: () => get('/api/equipe/auditoria'),
    getCommissionRules: () => get('/api/equipe/comissoes/regras'),
    getTeamCommissionSummaries: (period) => get(`/api/equipe/comissoes/time${periodQuery(period)}`),
    getOwnCommissionSummary: (period) => get(`/api/equipe/comissoes/resumo${periodQuery(period)}`),
    getTeamPerformance: (period) => get(`/api/equipe/desempenho/time${periodQuery(period)}`),
    createEmployee: (input) => post('/api/equipe/employees', input),
    updateEmployee: (id, input) => request('PATCH', `/api/equipe/employees/${seg(id)}`, input),
    deactivateEmployee: (id) => post(`/api/equipe/employees/${seg(id)}/deactivate`),
    reactivateEmployee: (id) => post(`/api/equipe/employees/${seg(id)}/reactivate`),
    revokeEmployeeSessions: (id) => post(`/api/equipe/employees/${seg(id)}/revoke-sessions`),
    issueEmployeeInvite: (id) => post(`/api/equipe/employees/${seg(id)}/invite`),
    changeOwnPassword: (currentPassword, newPassword) =>
      post('/api/equipe/me/password', { currentPassword, newPassword }),
    createRole: (input) => post('/api/equipe/roles', input),
    updateRole: (id, input) => request('PATCH', `/api/equipe/roles/${seg(id)}`, input),
    deleteRole: (id) => request('DELETE', `/api/equipe/roles/${seg(id)}`),
    recordTimeEntry: (input) => post('/api/equipe/ponto', input),
    confirmOfflineEntry: (id) => post(`/api/equipe/ponto/${seg(id)}/confirm-offline`),
    rejectOfflineEntry: (id) => post(`/api/equipe/ponto/${seg(id)}/reject-offline`),
    requestTimeCorrection: (input) => post('/api/equipe/ponto/correcoes', input),
    decideTimeCorrection: (id, approve) => post(`/api/equipe/ponto/correcoes/${seg(id)}/decide`, { approve }),
    createShift: (input) => post('/api/equipe/escalas', input),
    cancelShift: (id) => post(`/api/equipe/escalas/${seg(id)}/cancel`),
    requestShiftSwap: (input) => post('/api/equipe/escalas/trocas', input),
    respondShiftSwap: (id, accept) => post(`/api/equipe/escalas/trocas/${seg(id)}/respond`, { accept }),
    decideShiftSwap: (id, approve) => post(`/api/equipe/escalas/trocas/${seg(id)}/decide`, { approve }),
    createTask: (input) => post('/api/equipe/tarefas', input),
    startTask: (id) => post(`/api/equipe/tarefas/${seg(id)}/start`),
    completeTask: (id) => post(`/api/equipe/tarefas/${seg(id)}/complete`),
    confirmTask: (id) => post(`/api/equipe/tarefas/${seg(id)}/confirm`),
    cancelTask: (id) => post(`/api/equipe/tarefas/${seg(id)}/cancel`),
    rejectTask: (id, note) => post(`/api/equipe/tarefas/${seg(id)}/reject`, { note }),
    publishAnnouncement: (input) => post('/api/equipe/comunicados', input),
    markAnnouncementRead: (id) => post(`/api/equipe/comunicados/${seg(id)}/read`),
    createCommissionRule: (input) => post('/api/equipe/comissoes/regras', input),
    deactivateCommissionRule: (id) => post(`/api/equipe/comissoes/regras/${seg(id)}/deactivate`),
  }
}

/**
 * Executa uma escrita e só chama onSuccess depois da confirmação do
 * servidor. Em erro, devolve a mensagem para a tela mostrar e NÃO chama
 * onSuccess — é o que impede "sucesso" fingido e recarregamento à toa.
 */
export async function executeEquipeAction<T>(
  run: () => Promise<T>,
  onSuccess?: (result: T) => void,
): Promise<{ ok: true; result: T } | { ok: false; error: string; status: number; code: string | null }> {
  try {
    const result = await run()
    onSuccess?.(result)
    return { ok: true, result }
  } catch (error) {
    if (error instanceof EquipeApiError) {
      return { ok: false, error: error.message, status: error.status, code: error.code }
    }
    return {
      ok: false,
      error: error instanceof Error && error.message
        ? error.message
        : 'Algo deu errado e nada foi salvo. Tente de novo.',
      status: 0,
      code: null,
    }
  }
}
