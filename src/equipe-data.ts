// Brubar Equipe (Premium) — ligação das telas com as rotas reais.
//
// probeEquipeSession decide, a partir do servidor (nunca de estado
// local inventado), em que modo a tela abre:
// - 'employee': cookie de funcionário válido (GET /me) — portal e
//   seções conforme as permissões do cargo;
// - 'owner': sem login de funcionário, mas a sessão da loja é o
//   proprietário bootstrap (GET /team) — gestão inicial de
//   funcionários/cargos/auditoria; portal/ponto/etc. exigem login
//   individual do funcionário;
// - 'login': nenhuma sessão — tela de login do funcionário + aceite
//   de convite por token.
// Na rota pública (/equipe) allowOwnerBootstrap=false: sem funcionário
// logado é login direto, sem nem sondar a sessão da loja — o acesso do
// funcionário não pode nascer da conta compartilhada do estabelecimento.
// Erro que não é 401 (gate FUTURE/não-Premium 403, assinatura 402,
// servidor 503, rede) NÃO vira tela de login: sobe como EquipeApiError
// para a tela mostrar o erro real com opção de tentar de novo.
//
// loadEquipeWorkspace busca só o que o cargo pode abrir (o servidor
// filtra de novo em toda rota). Falha numa seção não derruba as outras
// nem vira zero: entra em `errors` e a seção fica sem dado, para a
// tela avisar em vez de inventar métrica.

import { can, sanitizePermissions, type Actor } from './domain/equipe'
import type { PortalResult } from './domain/equipe-portal'
import { EquipeApiError, type EquipeApi, type EquipePeriod, type EquipeSession } from './equipe-api'
import type { EquipeAppData } from './EquipeApp'

export type EquipeProbe =
  | { kind: 'employee'; session: EquipeSession; actor: Actor }
  | { kind: 'owner'; team: NonNullable<EquipeAppData['team']> }
  | { kind: 'login'; error?: string }

export type EquipeLoadError = { section: string; message: string; status: number }

export type EquipeWorkspace = {
  data: EquipeAppData
  portal: PortalResult | null
  errors: EquipeLoadError[]
}

/** Ator de apresentação a partir da sessão; permissão desconhecida cai. */
export function actorFromSession(session: EquipeSession): Actor {
  return {
    employeeId: session.employee.id,
    active: session.employee.status === 'active',
    role: {
      id: session.role.id,
      name: session.role.name,
      permissions: sanitizePermissions(session.role.permissions),
      isOwner: session.role.isOwner === true || session.role.id === 'owner',
    },
  }
}

/**
 * Ator do proprietário bootstrap: só gestão inicial. Sem isOwner de
 * propósito — `can()` liberaria tudo na apresentação, mas portal,
 * ponto, tarefas etc. são employeeOnly no servidor e falhariam.
 */
export const OWNER_BOOTSTRAP_ACTOR: Actor = {
  employeeId: 'owner-bootstrap',
  active: true,
  role: {
    id: 'owner-bootstrap',
    name: 'Proprietário (conta da loja)',
    permissions: ['employees.manage', 'roles.manage'],
  },
}

function invalidResponse(section: string): EquipeApiError {
  return new EquipeApiError(
    `O servidor respondeu de forma inesperada ao carregar ${section}. Nada foi exibido como se fosse dado real.`,
    0,
    'INVALID_RESPONSE',
  )
}

function asArray<T>(section: string, body: unknown, key: string): T[] {
  const value = (body as Record<string, unknown> | null)?.[key]
  if (!Array.isArray(value)) throw invalidResponse(section)
  return value as T[]
}

function teamFromBody(body: unknown): NonNullable<EquipeAppData['team']> {
  const roles = asArray<NonNullable<EquipeAppData['team']>['roles'][number]>('a equipe', body, 'roles')
  const employees = asArray<NonNullable<EquipeAppData['team']>['employees'][number]>('a equipe', body, 'employees')
  const establishmentId = employees[0]?.establishmentId
    ?? roles.find((role) => role.establishmentId)?.establishmentId
    ?? ''
  return { establishmentId, roles, employees }
}

function assertSession(body: unknown): EquipeSession {
  const session = body as EquipeSession | null
  if (!session?.employee?.id || !session.role?.id || !Array.isArray(session.role.permissions)) {
    throw invalidResponse('a sessão do funcionário')
  }
  return session
}

export async function probeEquipeSession(
  api: EquipeApi,
  options: { allowOwnerBootstrap?: boolean } = {},
): Promise<EquipeProbe> {
  let session: EquipeSession
  try {
    session = assertSession(await api.getMe())
  } catch (error) {
    if (!(error instanceof EquipeApiError) || error.status !== 401) throw error
    if (options.allowOwnerBootstrap === false) return { kind: 'login' }
    // Sem sessão de funcionário: tenta o proprietário bootstrap da loja.
    try {
      return { kind: 'owner', team: teamFromBody(await api.getTeam()) }
    } catch (teamError) {
      if (teamError instanceof EquipeApiError && teamError.status === 401) {
        return { kind: 'login' }
      }
      // Sessão da loja com problema (gate, rede, servidor): login do
      // funcionário ainda pode funcionar, mas o erro fica visível.
      return {
        kind: 'login',
        error: teamError instanceof Error ? teamError.message : 'Não foi possível verificar a sessão da loja.',
      }
    }
  }
  if (session.csrfToken) api.setCsrfToken(session.csrfToken)
  return { kind: 'employee', session, actor: actorFromSession(session) }
}

/** Período padrão dos resumos: mês corrente local, rótulo em pt-BR. */
export function equipeCurrentPeriod(nowIso: string): { period: EquipePeriod; label: string } {
  const now = new Date(nowIso)
  const from = new Date(now.getFullYear(), now.getMonth(), 1)
  const to = new Date(now.getFullYear(), now.getMonth() + 1, 1)
  return {
    period: { from: from.toISOString(), to: to.toISOString() },
    label: from.toLocaleDateString('pt-BR', { month: 'long', year: 'numeric' }),
  }
}

export async function loadEquipeWorkspace(
  api: EquipeApi,
  actor: Actor,
  nowIso: string,
): Promise<EquipeWorkspace> {
  const { period, label } = equipeCurrentPeriod(nowIso)
  const data: EquipeAppData = { periodLabel: label }
  const errors: EquipeLoadError[] = []
  let portal: PortalResult | null = null

  async function section<T>(name: string, load: () => Promise<T>, apply: (value: T) => void) {
    try {
      apply(await load())
    } catch (error) {
      errors.push({
        section: name,
        message: error instanceof Error ? error.message : 'Falha ao carregar.',
        status: error instanceof EquipeApiError ? error.status : 0,
      })
    }
  }

  const jobs: Array<Promise<void>> = [
    section('portal do funcionário', () => api.getPortal(), (value) => {
      if (!value || typeof value !== 'object' || typeof (value as PortalResult).blocked !== 'boolean') {
        throw invalidResponse('o portal do funcionário')
      }
      portal = value
    }),
    section('ponto', () => api.getPonto(), (value) => {
      const entries = asArray<NonNullable<EquipeAppData['ponto']>['entries'][number]>('o ponto', value, 'entries')
      const corrections = asArray<NonNullable<EquipeAppData['ponto']>['corrections'][number]>('o ponto', value, 'corrections')
      data.ponto = {
        establishmentId: entries[0]?.establishmentId ?? corrections[0]?.establishmentId ?? '',
        entries,
        corrections,
        shifts: data.ponto?.shifts ?? [],
        swaps: data.ponto?.swaps ?? [],
      }
    }),
    section('escalas', () => api.getEscalas(), (value) => {
      const shifts = asArray<NonNullable<EquipeAppData['ponto']>['shifts'][number]>('as escalas', value, 'shifts')
      const swaps = asArray<NonNullable<EquipeAppData['ponto']>['swaps'][number]>('as escalas', value, 'swaps')
      data.ponto = {
        establishmentId: data.ponto?.establishmentId || shifts[0]?.establishmentId || swaps[0]?.establishmentId || '',
        entries: data.ponto?.entries ?? [],
        corrections: data.ponto?.corrections ?? [],
        shifts,
        swaps,
      }
    }),
    section('tarefas', () => api.getTarefas(), (value) => {
      const tasks = asArray<NonNullable<EquipeAppData['tarefas']>['tasks'][number]>('as tarefas', value, 'tasks')
      data.tarefas = {
        establishmentId: tasks[0]?.establishmentId ?? data.tarefas?.establishmentId ?? '',
        tasks,
        announcements: data.tarefas?.announcements ?? [],
      }
    }),
    section('comunicados', () => api.getComunicados(), (value) => {
      const announcements = asArray<NonNullable<EquipeAppData['tarefas']>['announcements'][number]>('os comunicados', value, 'announcements')
      data.tarefas = {
        establishmentId: data.tarefas?.establishmentId || announcements[0]?.establishmentId || '',
        tasks: data.tarefas?.tasks ?? [],
        announcements,
      }
    }),
  ]

  if (can(actor, 'employees.manage')) {
    jobs.push(
      section('funcionários e cargos', () => api.getTeam(), (value) => {
        data.team = teamFromBody(value)
      }),
      section('auditoria', () => api.getAuditoria(), (value) => {
        data.audit = asArray('a auditoria', value, 'events')
      }),
    )
  }
  if (can(actor, 'commissions.configure') || can(actor, 'reports.financial.view')) {
    jobs.push(section('regras de comissão', () => api.getCommissionRules(), (value) => {
      const rules = asArray<NonNullable<EquipeAppData['comissoes']>['rules'][number]>('as regras de comissão', value, 'rules')
      data.comissoes = {
        establishmentId: rules[0]?.establishmentId ?? '',
        rules,
        // Lançamentos individuais não têm rota de leitura: o resumo do
        // período é o número real exibido, sem lista inventada.
        entries: [],
      }
    }))
  }
  if (can(actor, 'reports.financial.view')) {
    jobs.push(section('resumo de comissões', () => api.getTeamCommissionSummaries(period), (value) => {
      data.commissionSummaries = asArray('o resumo de comissões', value, 'summaries')
    }))
  }
  if (can(actor, 'performance.view')) {
    jobs.push(section('desempenho', () => api.getTeamPerformance(period), (value) => {
      data.performance = asArray('o desempenho', value, 'summaries')
    }))
  }

  await Promise.all(jobs)
  return { data, portal, errors }
}

/** Dados do modo proprietário bootstrap: equipe + auditoria reais. */
export async function loadOwnerWorkspace(
  api: EquipeApi,
  team: NonNullable<EquipeAppData['team']>,
): Promise<EquipeWorkspace> {
  const data: EquipeAppData = { team }
  const errors: EquipeLoadError[] = []
  try {
    data.audit = asArray('a auditoria', await api.getAuditoria(), 'events')
  } catch (error) {
    errors.push({
      section: 'auditoria',
      message: error instanceof Error ? error.message : 'Falha ao carregar.',
      status: error instanceof EquipeApiError ? error.status : 0,
    })
  }
  return { data, portal: null, errors }
}
