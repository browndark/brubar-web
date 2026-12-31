// Brubar Equipe (Premium) — backend: rotas Fastify testáveis.
//
// Estado: feature `brubar_equipe` continua FUTURE no catálogo e DESLIGADA
// em produção. Este módulo ESTÁ registrado em server/index.ts com o
// repositório Prisma (server/equipe-prisma-repository.ts), mas o gate
// abaixo bloqueia toda rota enquanto a feature for FUTURE (em produção,
// nem a flag de homologação abre) e nenhuma migration foi aplicada por
// este código. Repositório em memória em produção é proibido pelo
// construtor abaixo.
//
// Regras de segurança aplicadas em TODA rota, nesta ordem:
//   1. segredo configurado (>= 32 chars) ou 503 — falha fechada;
//   2. tenant resolvido pelo host (nunca por tenantId/establishmentId do
//      corpo da requisição; schemas são .strict() e rejeitam campos extras);
//   3. entitlement: Premium + feature AVAILABLE. FUTURE bloqueia sempre em
//      produção; fora de produção só abre com a flag explícita
//      BRUBAR_EQUIPE_ALLOW_FUTURE=true (homologação local). DISABLED e
//      plano não-Premium bloqueiam em qualquer ambiente. Assinatura
//      inativa = 402. Não usar equipeAvailable() sozinho: ele trata
//      FUTURE como disponível para Premium (ver equipe-acesso.ts);
//   4. autenticação individual do funcionário (token próprio, abaixo) ou,
//      só para gestão inicial de cargos/funcionários, o proprietário da
//      conta do tenant ("bootstrap owner") — que NÃO registra ponto, não
//      abre portal e não age como funcionário;
//   5. assertCan()/regras do domínio src/domain/equipe*.ts com o ator
//      resolvido da sessão + estado persistido. Cargo/permissão vindos do
//      frontend nunca valem; IDs são gerados no servidor.
//
// Sessão do funcionário (desenho, sem segredo hardcoded):
// - Token HMAC-SHA256 `payload.signature` (mesmo formato dos tokens de
//   server/index.ts), kind 'equipe-employee', claims: tenantId,
//   employeeId, sessionVersion, sid, exp. Segredo injetado pelo host
//   (AUTH_TOKEN_SECRET). TTL padrão 12h (turno), configurável.
// - Login confere credencial via verifyEmployeeCredentials injetado: o
//   host busca o funcionário no banco do tenant e compara o hash scrypt
//   (mesmo hashPassword/verifyPassword de index.ts). Senha nunca passa
//   pelo domínio nem é persistida aqui. Resposta de falha é genérica
//   (não revela se e-mail existe) e há rate limit por tenant+e-mail+IP;
//   o host deve fazer comparação dummy quando o e-mail não existe, para
//   não vazar existência por tempo de resposta.
// - Entrega padrão: cookie HttpOnly `brubar_equipe_session`
//   (Path=/api/equipe, SameSite=Lax, Secure em produção) + csrfToken no
//   corpo; mutação autenticada por cookie exige header x-csrf-token.
//   Cliente não-browser pode pedir header `x-equipe-token-delivery: bearer`
//   e receber o token no corpo (sem cookie).
// - Revogação: sessionVersion do funcionário é conferida a cada rota;
//   desativar, trocar cargo, editar permissões do cargo ou revogar
//   sessões sobe a versão no domínio e mata tokens antigos na hora.
//   Logout usa revokeSession injetado (ex.: tabela RevokedSession) se
//   houver; sem ele, sobe a sessionVersion (encerra todos os aparelhos).
//
// Contrato do repositório (implementação Prisma futura):
// - load(tenantId) devolve o agregado completo do tenant ou null.
//   establishmentId do domínio = tenantId aqui; na persistência dentro do
//   banco do tenant, mapear para a linha Establishment desse banco.
// - save(tenantId, expectedVersion, next, audit) persiste agregado +
//   evento de auditoria atomicamente e SÓ se a versão atual for
//   expectedVersion; senão lança EquipeConcurrencyError (rota responde
//   409). No Prisma: transação com pg_advisory_xact_lock(hashtext(tenantId))
//   como o sync push, ou coluna de versão com update condicional.
// - Nunca misturar tenants: toda leitura/escrita é chaveada por tenantId
//   resolvido no servidor, e o token carrega o tenantId conferido aqui.

import { createHmac, randomUUID, timingSafeEqual } from 'node:crypto'
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import { z } from 'zod'
import { EQUIPE_FEATURE_KEY, assertCan, can, isPermissionKey, type Actor } from '../src/domain/equipe.ts'
import { resolveEquipeAccess } from '../src/domain/equipe-acesso.ts'
import {
  actorFromEmployee, createCustomRole, createEmployee, createTeamState,
  deactivateEmployee, deleteCustomRole, isSessionValid, reactivateEmployee,
  revokeEmployeeSessions, updateCustomRole, updateEmployee,
  type Employee, type TeamAuditEvent, type TeamState,
} from '../src/domain/equipe-funcionarios.ts'
import {
  PONTO_OPERACIONAL_AVISO, cancelShift, confirmOfflineEntry, createPontoEscalasState, effectiveEntryAt,
  createShift, decideShiftSwap, decideTimeCorrection, recordTimeEntry,
  rejectOfflineEntry, requestShiftSwap, requestTimeCorrection, respondShiftSwap,
  visibleEntries, visibleShifts, workedMinutes, type PontoEscalasState,
} from '../src/domain/equipe-ponto-escalas.ts'
import {
  announcementReadReport, cancelTask, completeTask, confirmTask,
  createTarefasComunicadosState, markAnnouncementRead, publishAnnouncement,
  rejectTaskCompletion, startTask, taskSummary, visibleAnnouncements,
  visibleTasks, createTask, type TarefasComunicadosState,
} from '../src/domain/equipe-tarefas-comunicados.ts'
import {
  commissionSummary, createComissoesState, createCommissionRule,
  deactivateCommissionRule, performanceSummary, recordSaleCommission,
  reverseSaleCommission, teamCommissionSummary, teamPerformanceSummary,
  type AttributedSale, type ComissoesState,
} from '../src/domain/equipe-comissoes-desempenho.ts'
import { buildEmployeePortal, portalSections, type PortalData } from '../src/domain/equipe-portal.ts'
import { getPasswordPolicyFailures } from '../src/domain/password-policy.ts'
import { InMemoryRateLimiter } from './rate-limit.ts'

export const EQUIPE_COOKIE = 'brubar_equipe_session'
export const EQUIPE_TOKEN_KIND = 'equipe-employee'
export const EQUIPE_ALLOW_FUTURE_ENV = 'BRUBAR_EQUIPE_ALLOW_FUTURE'
const DEFAULT_SESSION_TTL_MS = 12 * 60 * 60 * 1000
const LOGIN_LIMIT = 10
const LOGIN_WINDOW_MS = 15 * 60 * 1000
// Teto por IP nas rotas públicas (login/aceite), antes de resolver o
// tenant: sem ele, rotacionar e-mail/slug/token furava o limite fino e
// a enumeração de slug nem contava. Generoso para o Wi-Fi do bar na
// troca de turno, apertado para credential stuffing.
const PUBLIC_IP_LIMIT = 40
// Teto generoso por funcionário: sábado cheio de ponto/tarefa cabe, mas
// script abusando do agregado inteiro (load/save) é contido.
const MUTATION_LIMIT = 300
const MUTATION_WINDOW_MS = 15 * 60 * 1000

// ---------- Agregado + repositório ----------

export type EquipeAggregate = {
  tenantId: string
  version: number
  team: TeamState
  ponto: PontoEscalasState
  tarefas: TarefasComunicadosState
  comissoes: ComissoesState
  audit: TeamAuditEvent[]
}

export function createEquipeAggregate(tenantId: string): EquipeAggregate {
  return {
    tenantId,
    version: 0,
    team: createTeamState(tenantId),
    ponto: createPontoEscalasState(tenantId),
    tarefas: createTarefasComunicadosState(tenantId),
    comissoes: createComissoesState(tenantId),
    audit: [],
  }
}

export class EquipeConcurrencyError extends Error {
  constructor() {
    super('Registro alterado em outra sessão. Recarregue e tente de novo.')
    this.name = 'EquipeConcurrencyError'
  }
}

export interface EquipeRepository {
  load(tenantId: string): Promise<EquipeAggregate | null>
  /**
   * `previous` é o agregado como foi carregado: repositório pode gravar
   * só o diff (sábado à noite, regravar milhares de linhas por batida
   * de ponto inviabiliza). Sem previous, grava tudo.
   */
  save(
    tenantId: string, expectedVersion: number, next: EquipeAggregate,
    audit: TeamAuditEvent, previous?: EquipeAggregate,
  ): Promise<void>
}

/** Somente testes/homologação local. Nunca produção: dados somem no restart. */
export class InMemoryEquipeRepository implements EquipeRepository {
  private readonly store = new Map<string, EquipeAggregate>()

  constructor(seed: EquipeAggregate[] = []) {
    if (process.env.NODE_ENV === 'production') {
      throw new Error('InMemoryEquipeRepository proibido em produção: injete o repositório Prisma.')
    }
    for (const aggregate of seed) this.store.set(aggregate.tenantId, structuredClone(aggregate))
  }

  async load(tenantId: string): Promise<EquipeAggregate | null> {
    const found = this.store.get(tenantId)
    return found ? structuredClone(found) : null
  }

  async save(tenantId: string, expectedVersion: number, next: EquipeAggregate, audit: TeamAuditEvent): Promise<void> {
    const current = this.store.get(tenantId)
    if ((current?.version ?? 0) !== expectedVersion) throw new EquipeConcurrencyError()
    this.store.set(tenantId, structuredClone({
      ...next, tenantId, version: expectedVersion + 1, audit: [...next.audit, audit],
    }))
  }

  snapshot(tenantId: string): EquipeAggregate | null {
    const found = this.store.get(tenantId)
    return found ? structuredClone(found) : null
  }
}

// ---------- Entitlement / flag FUTURE ----------

export type EquipeGateInput = {
  planName: string | null | undefined
  featureStatus?: string | null
  subscriptionActive?: boolean
  nodeEnv?: string
  allowFutureFeature?: boolean
}

export type EquipeGate =
  | { allowed: true }
  | { allowed: false; status: number; code: string; error: string }

/**
 * Porta do backend. FUTURE = desligado: em produção nem a flag abre;
 * fora de produção a flag explícita de homologação abre só para Premium.
 * Status ausente/desconhecido conta como FUTURE (falha fechada).
 */
export function equipeFeatureGate(input: EquipeGateInput): EquipeGate {
  if (input.subscriptionActive === false) {
    return { allowed: false, status: 402, code: 'SUBSCRIPTION_INACTIVE', error: 'Assinatura expirada ou suspensa.' }
  }
  const access = resolveEquipeAccess(input.planName, input.featureStatus)
  if (access === 'available') return { allowed: true }
  if (access === 'indisponivel') {
    return { allowed: false, status: 403, code: 'FEATURE_NOT_AVAILABLE', error: 'Brubar Equipe indisponível no momento.' }
  }
  if (access === 'upgrade') {
    return { allowed: false, status: 403, code: 'FEATURE_NOT_ENTITLED', error: 'Brubar Equipe é exclusivo do plano Premium.' }
  }
  // em_breve: Premium com feature FUTURE/ausente.
  const homologation = input.allowFutureFeature === true && input.nodeEnv !== 'production'
  if (homologation) return { allowed: true }
  return { allowed: false, status: 403, code: 'FEATURE_NOT_AVAILABLE', error: 'Brubar Equipe ainda não foi liberado (em breve).' }
}

export function equipeAllowFutureFromEnv(env: NodeJS.ProcessEnv = process.env): boolean {
  return env[EQUIPE_ALLOW_FUTURE_ENV] === 'true' && env.NODE_ENV !== 'production'
}

// ---------- Token individual do funcionário ----------

export type EmployeeSessionClaims = {
  kind: typeof EQUIPE_TOKEN_KIND
  sid: string
  tenantId: string
  employeeId: string
  sessionVersion: number
  exp: number
}

function assertSecret(secret: string): boolean {
  return typeof secret === 'string' && secret.length >= 32
}

export function createEmployeeToken(
  secret: string,
  input: { tenantId: string; employeeId: string; sessionVersion: number },
  options: { now?: number; ttlMs?: number } = {},
): { token: string; claims: EmployeeSessionClaims } {
  if (!assertSecret(secret)) throw new Error('AUTH_TOKEN_SECRET precisa de pelo menos 32 caracteres.')
  const claims: EmployeeSessionClaims = {
    kind: EQUIPE_TOKEN_KIND,
    sid: randomUUID(),
    tenantId: input.tenantId,
    employeeId: input.employeeId,
    sessionVersion: input.sessionVersion,
    exp: (options.now ?? Date.now()) + (options.ttlMs ?? DEFAULT_SESSION_TTL_MS),
  }
  const payload = Buffer.from(JSON.stringify(claims)).toString('base64url')
  const signature = createHmac('sha256', secret).update(payload).digest('base64url')
  return { token: `${payload}.${signature}`, claims }
}

export function verifyEmployeeToken(
  secret: string, token: string, now = Date.now(),
): EmployeeSessionClaims | undefined {
  if (!assertSecret(secret) || typeof token !== 'string') return undefined
  const [payload, signature, extra] = token.split('.')
  if (!payload || !signature || extra) return undefined
  const expected = createHmac('sha256', secret).update(payload).digest()
  let actual: Buffer
  try {
    actual = Buffer.from(signature, 'base64url')
  } catch {
    return undefined
  }
  if (actual.length !== expected.length || !timingSafeEqual(actual, expected)) return undefined
  try {
    const claims = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as EmployeeSessionClaims
    if (claims.kind !== EQUIPE_TOKEN_KIND) return undefined
    if (typeof claims.sid !== 'string' || !claims.sid) return undefined
    if (typeof claims.tenantId !== 'string' || !claims.tenantId) return undefined
    if (typeof claims.employeeId !== 'string' || !claims.employeeId) return undefined
    if (!Number.isInteger(claims.sessionVersion) || claims.sessionVersion < 1) return undefined
    return claims.exp > now ? claims : undefined
  } catch {
    return undefined
  }
}

function csrfForClaims(secret: string, claims: EmployeeSessionClaims): string {
  return createHmac('sha256', secret).update(`equipe-csrf:${claims.sid}`).digest('base64url')
}

function validCsrf(secret: string, claims: EmployeeSessionClaims, header: unknown): boolean {
  if (typeof header !== 'string') return false
  const expected = Buffer.from(csrfForClaims(secret, claims))
  const actual = Buffer.from(header)
  return actual.length === expected.length && timingSafeEqual(actual, expected)
}

function readCookie(cookieHeader: string | undefined, name: string): string | undefined {
  if (!cookieHeader) return undefined
  for (const part of cookieHeader.split(';')) {
    const [rawName, ...rawValue] = part.trim().split('=')
    if (rawName === name) {
      try {
        return decodeURIComponent(rawValue.join('='))
      } catch {
        return undefined
      }
    }
  }
  return undefined
}

// ---------- Dependências injetadas pelo host ----------

export type EquipeTenantContext = {
  tenantId: string
  planName: string
  /** Status de brubar_equipe no plano (syncPlanFeatures); ausente = FUTURE. */
  featureStatus?: string | null
  subscriptionActive: boolean
}

export type EquipeRoutesDeps = {
  /** AUTH_TOKEN_SECRET do host. Sem segredo válido, toda rota = 503. */
  tokenSecret: string
  repository: EquipeRepository
  /**
   * Resolve o tenant da requisição no servidor: sessão do tenant (dono) ou,
   * para funcionário, lookup pelo tenantId das claims já verificadas.
   * Nunca confiar em tenantId vindo do corpo/query.
   */
  resolveTenantContext: (
    request: FastifyRequest, claims: EmployeeSessionClaims | null,
  ) => Promise<EquipeTenantContext | null>
  /** Login: resolve tenant pelo identificador público (slug), sem vazar existência. */
  resolveTenantForLogin?: (identifier: string) => Promise<EquipeTenantContext | null>
  /**
   * Proprietário da conta do tenant (sessão atual da loja), só para gestão
   * inicial. Precisa devolver ator isOwner ativo; qualquer outra coisa é
   * rejeitada. Não substitui login individual do funcionário.
   */
  resolveBootstrapOwner?: (
    request: FastifyRequest, context: EquipeTenantContext,
  ) => Promise<Actor | null>
  /**
   * Confere e-mail+senha no banco do tenant (hash scrypt). Devolve null
   * para qualquer falha (inexistente, senha errada, convidado, inativo),
   * com tempo de resposta uniforme. Senha nunca é persistida aqui.
   */
  verifyEmployeeCredentials?: (
    context: EquipeTenantContext, email: string, password: string,
  ) => Promise<{ employeeId: string; sessionVersion: number } | null>
  /**
   * Emite (ou reemite) o convite de um funcionário 'invited': o host gera
   * o token, grava só o hash + expiração e devolve o token cru UMA vez
   * para o gestor repassar. Null = funcionário não está convidado.
   */
  issueEmployeeInvite?: (
    context: EquipeTenantContext, employee: Employee, actorEmployeeId: string,
  ) => Promise<{ inviteToken: string; inviteExpiresAt: string } | null>
  /**
   * Aceite do convite: o host confere o hash do token, grava o hash
   * scrypt da senha e ativa o funcionário atomicamente. False para
   * qualquer falha (inválido/expirado/usado), sem revelar o motivo.
   */
  acceptEmployeeInvite?: (
    context: EquipeTenantContext, token: string, password: string,
  ) => Promise<boolean>
  /**
   * Troca da própria senha: host confere a senha atual (scrypt), grava o
   * novo hash e revoga as sessões (sessionVersion+1 + auditoria).
   * False para senha atual errada, sem revelar detalhe.
   */
  changeEmployeePassword?: (
    context: EquipeTenantContext, employee: Employee,
    currentPassword: string, newPassword: string,
  ) => Promise<boolean>
  /** Flag de homologação: só abre FUTURE fora de produção. */
  allowFutureFeature?: boolean
  /**
   * Origens web aceitas nas rotas públicas (login/aceite), além da
   * própria origem da API: a mesma lista do CORS do host (WEB_ORIGIN),
   * porque web e API podem viver em domínios diferentes.
   */
  publicAllowedOrigins?: string[]
  nodeEnv?: string
  sessionTtlMs?: number
  now?: () => Date
  loginRateLimiter?: InMemoryRateLimiter
  mutationRateLimiter?: InMemoryRateLimiter
  isSessionRevoked?: (claims: EmployeeSessionClaims) => Promise<boolean>
  revokeSession?: (claims: EmployeeSessionClaims) => Promise<void>
}

// ---------- Validação de entrada (strict: campo extra = 400) ----------

const idParam = z.object({ id: z.string().trim().min(1).max(120) }).strict()
const emptyBody = z.object({}).strict()
const scheduleSchema = z.object({
  dailyHours: z.number().positive().max(16),
  weeklyHours: z.number().positive().max(60),
  shiftStart: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/),
  shiftEnd: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/),
  breakMinutes: z.number().int().min(0).max(720),
  daysOfWeek: z.array(z.number().int().min(0).max(6)).min(1).max(7),
}).strict()
const permissionsSchema = z.array(z.string().max(80)).max(64).superRefine((values, ctx) => {
  // Permissão inventada é erro de entrada, não é silenciosamente ignorada.
  for (const value of values) {
    if (!isPermissionKey(value)) ctx.addIssue({ code: 'custom', message: `Permissão desconhecida: ${value}` })
  }
})
const periodQuery = z.object({
  from: z.iso.datetime(),
  to: z.iso.datetime(),
  employeeId: z.string().trim().min(1).max(120).optional(),
}).strict()

function parseBody<T>(schema: z.ZodType<T>, body: unknown): T {
  return schema.parse(body ?? {})
}

// ---------- Erros do domínio -> HTTP ----------

function domainErrorStatus(message: string): number {
  if (/não encontrad/i.test(message)) return 404
  if (/já existe|já decidida|já cancelada|já encerrada|já existe correção|conflito|em uso por|não está pendente|não aguarda|não está aberta|já foi/i.test(message)) return 409
  if (/sem permissão|você não pode|só o proprietário|gestor não|quem concluiu|atribuída a outra|superiores às suas|último proprietário|não pode ser editado|não pode ser excluído|só registra o próprio/i.test(message)) return 403
  return 400
}

function sendDomainError(request: FastifyRequest, reply: FastifyReply, error: unknown): FastifyReply {
  if (error instanceof EquipeConcurrencyError) {
    return reply.code(409).send({ error: error.message, code: 'EQUIPE_CONFLICT' })
  }
  if (error instanceof z.ZodError) {
    return reply.code(400).send({
      error: 'Dados inválidos.',
      details: error.issues.map((issue) => ({ path: issue.path.join('.'), message: issue.message })),
    })
  }
  if (error instanceof Error) {
    const status = domainErrorStatus(error.message)
    if (status < 500) return reply.code(status).send({ error: error.message })
  }
  request.log.error({ errorName: error instanceof Error ? error.name : 'UnknownError' }, 'Equipe route failed')
  return reply.code(500).send({ error: 'Erro interno temporário.' })
}

// ---------- Contexto autenticado ----------

type Authenticated = {
  context: EquipeTenantContext
  aggregate: EquipeAggregate
  actor: Actor
  employee: Employee | null
  bootstrap: boolean
  claims: EmployeeSessionClaims | null
}

function publicEmployee(employee: Employee) {
  const { sessionVersion: _sessionVersion, ...rest } = employee
  return rest
}

function portalDataFromAggregate(aggregate: EquipeAggregate): PortalData {
  const entryKind = {
    clock_in: 'entrada', break_start: 'intervalo_inicio',
    break_end: 'intervalo_fim', clock_out: 'saida',
  } as const
  const taskStatus = {
    pending: 'aberta', in_progress: 'em_andamento',
    awaiting_confirmation: 'em_andamento', completed: 'concluida',
  } as const
  return {
    timeEntries: aggregate.ponto.entries
      .filter((entry) => entry.status !== 'rejected')
      .map((entry) => ({
        id: entry.id, establishmentId: entry.establishmentId,
        employeeId: entry.employeeId, kind: entryKind[entry.kind],
        at: effectiveEntryAt(entry),
      })),
    shifts: aggregate.ponto.shifts.map((shift) => ({
      id: shift.id, establishmentId: shift.establishmentId,
      employeeId: shift.employeeId, date: shift.date,
      start: shift.start, end: shift.end, kind: shift.kind,
      status: shift.status, note: shift.note,
    })),
    tasks: aggregate.tarefas.tasks
      .filter((task) => task.status !== 'cancelled')
      .map((task) => ({
        id: task.id, establishmentId: task.establishmentId,
        assigneeEmployeeId: task.assignee.type === 'employee' ? task.assignee.id : '',
        assigneeRoleId: task.assignee.type === 'role' ? task.assignee.id : null,
        title: task.title,
        status: taskStatus[task.status as keyof typeof taskStatus],
        dueAt: task.dueAt,
      })),
    announcements: aggregate.tarefas.announcements.map((announcement) => ({
      id: announcement.id, establishmentId: announcement.establishmentId,
      title: announcement.title, body: announcement.body,
      audience: announcement.audience.type === 'all' ? 'todos' as const
        : announcement.audience.type === 'role' ? 'cargo' as const : 'funcionario' as const,
      roleIds: announcement.audience.type === 'role' && announcement.audience.id ? [announcement.audience.id] : undefined,
      employeeIds: announcement.audience.type === 'employee' && announcement.audience.id ? [announcement.audience.id] : undefined,
      publishedAt: announcement.publishedAt,
    })),
    requests: [
      ...aggregate.ponto.corrections.map((correction) => ({
        id: correction.id, establishmentId: correction.establishmentId,
        employeeId: correction.employeeId, kind: 'correcao_ponto' as const,
        status: correction.status === 'pending' ? 'pendente' as const
          : correction.status === 'approved' ? 'aprovada' as const : 'rejeitada' as const,
        createdAt: correction.requestedAt,
      })),
      ...aggregate.ponto.swaps.map((swap) => ({
        id: swap.id, establishmentId: swap.establishmentId,
        employeeId: swap.requesterId, kind: 'troca_turno' as const,
        status: swap.status === 'approved' ? 'aprovada' as const
          : swap.status === 'rejected' || swap.status === 'cancelled' ? 'rejeitada' as const : 'pendente' as const,
        createdAt: swap.requestedAt,
      })),
    ],
    commissions: aggregate.comissoes.entries
      .filter((entry) => entry.status === 'accrued')
      .map((entry) => ({
        id: entry.id, establishmentId: entry.establishmentId,
        employeeId: entry.employeeId, amountCents: entry.amountCents,
        kind: 'comissao' as const, at: entry.soldAt,
      })),
    // Vendas/faturamento/caixa vêm do checkout: sem essa integração o
    // portal mostra null (nunca número inventado). Ver pendências no doc.
    establishmentRevenueCents: null,
    ownCashCents: null,
  }
}

/**
 * Comissão nasce de venda paga no checkout, nunca de payload do cliente:
 * por isso não há rota HTTP para registrar/reverter comissão. O host
 * chama estes helpers dentro da transação do checkout/estorno, com o
 * ator sendo o funcionário que fechou a venda (reversão exige
 * refunds.approve no domínio).
 */
export function applyEquipeSaleCommission(
  aggregate: EquipeAggregate, actor: Actor, sale: AttributedSale, now: string,
): { aggregate: EquipeAggregate; audit: TeamAuditEvent; entryId: string | null; duplicate: boolean } {
  const result = recordSaleCommission(actor, aggregate.team, aggregate.comissoes, sale, now)
  return {
    aggregate: { ...aggregate, comissoes: result.state },
    audit: result.audit, entryId: result.entry?.id ?? null, duplicate: result.duplicate ?? false,
  }
}

export function applyEquipeSaleCommissionReversal(
  aggregate: EquipeAggregate, actor: Actor, saleId: string,
  reason: 'cancelled' | 'refunded', now: string,
): { aggregate: EquipeAggregate; audit: TeamAuditEvent; duplicate: boolean } {
  const result = reverseSaleCommission(actor, aggregate.team, aggregate.comissoes, saleId, reason, now)
  return {
    aggregate: { ...aggregate, comissoes: result.state },
    audit: result.audit, duplicate: result.duplicate ?? false,
  }
}

// ---------- Registro das rotas ----------

export function registerEquipeRoutes(app: FastifyInstance, deps: EquipeRoutesDeps): void {
  const nodeEnv = deps.nodeEnv ?? process.env.NODE_ENV ?? 'development'
  const now = () => (deps.now ? deps.now() : new Date())
  const loginLimiter = deps.loginRateLimiter ?? new InMemoryRateLimiter()
  const mutationLimiter = deps.mutationRateLimiter ?? new InMemoryRateLimiter()

  // Dado pessoal/financeiro de funcionário nunca vai para cache
  // compartilhado/navegador: toda resposta /api/equipe é no-store.
  app.addHook('onSend', async (request, reply, payload) => {
    if (request.url.startsWith('/api/equipe')) reply.header('cache-control', 'no-store')
    return payload
  })

  function gateFor(context: EquipeTenantContext): EquipeGate {
    return equipeFeatureGate({
      planName: context.planName,
      featureStatus: context.featureStatus,
      subscriptionActive: context.subscriptionActive,
      nodeEnv,
      // Fail-closed: a flag de homologação só abre se o host passar
      // explicitamente (index.ts passa equipeAllowFutureFromEnv()).
      // Ler o ambiente aqui vazava BRUBAR_EQUIPE_ALLOW_FUTURE do
      // terminal para testes/embedders que não pediram homologação.
      allowFutureFeature: deps.allowFutureFeature === true,
    })
  }

  function sendGate(reply: FastifyReply, gate: EquipeGate): FastifyReply | null {
    if (gate.allowed) return null
    return reply.code(gate.status).send({ error: gate.error, code: gate.code, feature: EQUIPE_FEATURE_KEY })
  }

  function mutationAllowed(reply: FastifyReply, tenantId: string, actorId: string): boolean {
    const limit = mutationLimiter.check(
      `equipe-mutation:${tenantId}:${actorId}`, MUTATION_LIMIT, MUTATION_WINDOW_MS,
    )
    if (limit.allowed) return true
    reply.header('retry-after', String(limit.retryAfterSeconds))
      .code(429).send({ error: 'Muitas ações em pouco tempo. Aguarde e tente de novo.' })
    return false
  }

  function publicIpAllowed(reply: FastifyReply, request: FastifyRequest, scope: string): boolean {
    const limit = loginLimiter.check(
      `equipe-public-ip:${scope}:${request.ip}`, PUBLIC_IP_LIMIT, LOGIN_WINDOW_MS,
    )
    if (limit.allowed) return true
    reply.header('retry-after', String(limit.retryAfterSeconds))
      .code(429).send({ error: 'Muitas tentativas. Aguarde e tente de novo.' })
    return false
  }

  /**
   * Login/aceite são POST públicos que criam sessão/definem senha:
   * navegador de outra origem não pode dispará-los (login CSRF /
   * aceite forjado). Sem Origin/Sec-Fetch-Site (cliente não-browser)
   * passa — quem protege aí é credencial/token + rate limit; com os
   * headers, precisam ser same-origin. A API pode viver em outra
   * origem da web (VITE_API_URL/WEB_ORIGIN): Origin válido é o do
   * próprio host da requisição ou um da lista publicAllowedOrigins
   * (a mesma do CORS). Sec-Fetch-Site não entra: web e API em sites
   * diferentes geram 'cross-site' legítimo. Navegador sempre manda
   * Origin em POST fetch/form, então ausência = cliente não-browser.
   */
  function publicOriginAllowed(reply: FastifyReply, request: FastifyRequest): boolean {
    const origin = request.headers.origin
    if (!origin) return true
    let originHost = ''
    try { originHost = new URL(origin).host } catch { originHost = '' }
    const allowed = (deps.publicAllowedOrigins ?? [])
      .map((value) => value.replace(/\/+$/, ''))
    if (originHost && (originHost === request.host
      || allowed.includes(origin.replace(/\/+$/, '')))) return true
    reply.code(403).send({ error: 'Origem não permitida.', code: 'ORIGIN_NOT_ALLOWED' })
    return false
  }

  function clearedSessionCookie(): string {
    const secure = nodeEnv === 'production' ? '; Secure' : ''
    return `${EQUIPE_COOKIE}=; HttpOnly; Path=/api/equipe; SameSite=Lax; Max-Age=0${secure}`
  }

  async function authenticate(
    request: FastifyRequest, reply: FastifyReply, options: { allowBootstrap?: boolean } = {},
  ): Promise<Authenticated | null> {
    if (!assertSecret(deps.tokenSecret)) {
      reply.code(503).send({ error: 'Brubar Equipe não configurado neste servidor.', code: 'EQUIPE_NOT_CONFIGURED' })
      return null
    }
    const authorization = request.headers.authorization
    const bearer = authorization?.startsWith('Bearer ') ? authorization.slice(7) : undefined
    const cookieToken = bearer ? undefined : readCookie(request.headers.cookie, EQUIPE_COOKIE)
    const rawToken = bearer ?? cookieToken
    const claims = rawToken ? verifyEmployeeToken(deps.tokenSecret, rawToken, now().getTime()) : undefined
    if (rawToken && !claims) {
      // Token de funcionário presente mas inválido/expirado: falha fechada,
      // sem cair para a sessão do dono.
      reply.code(401).send({ error: 'Sua sessão expirou. Entre novamente.' })
      return null
    }
    const context = await deps.resolveTenantContext(request, claims ?? null)
    if (!context) {
      reply.code(401).send({ error: 'Sua sessão expirou. Entre novamente.' })
      return null
    }
    if (claims && claims.tenantId !== context.tenantId) {
      reply.code(401).send({ error: 'Sua sessão expirou. Entre novamente.' })
      return null
    }
    const blocked = sendGate(reply, gateFor(context))
    if (blocked) return null

    if (claims) {
      if (deps.isSessionRevoked && await deps.isSessionRevoked(claims)) {
        reply.code(401).send({ error: 'Esta sessão foi encerrada.' })
        return null
      }
      const aggregate = await deps.repository.load(context.tenantId)
      const employee = aggregate?.team.employees.find((e) => e.id === claims.employeeId)
      const actor = aggregate ? actorFromEmployee(aggregate.team, claims.employeeId) : null
      if (!aggregate || !employee || !actor || !isSessionValid(employee, claims.sessionVersion)) {
        reply.code(401).send({ error: 'Sua sessão expirou. Entre novamente.' })
        return null
      }
      const mutating = request.method !== 'GET' && request.method !== 'HEAD'
      if (cookieToken && mutating && !validCsrf(deps.tokenSecret, claims, request.headers['x-csrf-token'])) {
        reply.code(403).send({ error: 'Token CSRF inválido ou ausente.', code: 'CSRF_INVALID' })
        return null
      }
      if (mutating && !mutationAllowed(reply, context.tenantId, employee.id)) return null
      return { context, aggregate, actor, employee, bootstrap: false, claims }
    }

    if (options.allowBootstrap && deps.resolveBootstrapOwner) {
      const owner = await deps.resolveBootstrapOwner(request, context)
      if (owner?.active && owner.role.isOwner) {
        const mutating = request.method !== 'GET' && request.method !== 'HEAD'
        if (mutating && !mutationAllowed(reply, context.tenantId, owner.employeeId)) return null
        const aggregate = await deps.repository.load(context.tenantId)
          ?? createEquipeAggregate(context.tenantId)
        return { context, aggregate, actor: owner, employee: null, bootstrap: true, claims: null }
      }
    }
    reply.code(401).send({ error: 'Entre com seu login de funcionário.' })
    return null
  }

  async function persist(
    auth: Authenticated, next: EquipeAggregate, audit: TeamAuditEvent,
  ): Promise<EquipeAggregate> {
    await deps.repository.save(auth.context.tenantId, auth.aggregate.version, next, audit, auth.aggregate)
    return { ...next, version: auth.aggregate.version + 1, audit: [...next.audit, audit] }
  }

  function handler(
    options: { allowBootstrap?: boolean },
    run: (auth: Authenticated, request: FastifyRequest, reply: FastifyReply) => Promise<unknown>,
  ) {
    return async (request: FastifyRequest, reply: FastifyReply) => {
      try {
        const auth = await authenticate(request, reply, options)
        if (!auth) return reply
        return await run(auth, request, reply)
      } catch (error) {
        return sendDomainError(request, reply, error)
      }
    }
  }

  const employeeOnly = {}
  const management = { allowBootstrap: true }

  // ----- Login / logout / sessão -----

  app.post('/api/equipe/login', async (request, reply) => {
    try {
      if (!publicOriginAllowed(reply, request)) return reply
      if (!assertSecret(deps.tokenSecret) || !deps.resolveTenantForLogin || !deps.verifyEmployeeCredentials) {
        return reply.code(503).send({ error: 'Brubar Equipe não configurado neste servidor.', code: 'EQUIPE_NOT_CONFIGURED' })
      }
      const input = parseBody(z.object({
        tenant: z.string().trim().toLowerCase().min(1).max(120),
        email: z.string().trim().toLowerCase().min(3).max(254),
        password: z.string().min(1).max(256),
      }).strict(), request.body)
      if (!publicIpAllowed(reply, request, 'login')) return reply
      const context = await deps.resolveTenantForLogin(input.tenant)
      // Tenant inexistente, plano sem Equipe e credencial errada têm
      // respostas distintas só onde não vazam existência de funcionário:
      // gate fala do plano do tenant informado; credencial é genérica.
      if (!context) return reply.code(401).send({ error: 'E-mail ou senha inválidos.' })
      const blocked = sendGate(reply, gateFor(context))
      if (blocked) return blocked
      const limit = loginLimiter.check(
        `equipe-login:${context.tenantId}:${input.email}:${request.ip}`, LOGIN_LIMIT, LOGIN_WINDOW_MS,
      )
      if (!limit.allowed) {
        return reply.header('retry-after', String(limit.retryAfterSeconds))
          .code(429).send({ error: 'Muitas tentativas. Aguarde e tente de novo.' })
      }
      const credential = await deps.verifyEmployeeCredentials(context, input.email, input.password)
      const aggregate = credential ? await deps.repository.load(context.tenantId) : null
      const employee = credential
        ? aggregate?.team.employees.find((e) => e.id === credential.employeeId)
        : undefined
      if (!credential || !aggregate || !employee
        || employee.email !== input.email
        || !isSessionValid(employee, credential.sessionVersion)) {
        return reply.code(401).send({ error: 'E-mail ou senha inválidos.' })
      }
      const { token, claims } = createEmployeeToken(deps.tokenSecret, {
        tenantId: context.tenantId, employeeId: employee.id,
        sessionVersion: employee.sessionVersion,
      }, { now: now().getTime(), ttlMs: deps.sessionTtlMs })
      const actor = actorFromEmployee(aggregate.team, employee.id)!
      const body = {
        employee: publicEmployee(employee),
        role: { id: actor.role.id, name: actor.role.name, permissions: actor.role.permissions },
        sections: portalSections(actor),
        expiresAt: new Date(claims.exp).toISOString(),
      }
      if (request.headers['x-equipe-token-delivery'] === 'bearer') {
        return { ...body, token }
      }
      const maxAge = Math.max(0, Math.floor((claims.exp - now().getTime()) / 1000))
      const secure = nodeEnv === 'production' ? '; Secure' : ''
      reply.header('set-cookie',
        `${EQUIPE_COOKIE}=${encodeURIComponent(token)}; HttpOnly; Path=/api/equipe; SameSite=Lax; Max-Age=${maxAge}${secure}`)
      return { ...body, csrfToken: csrfForClaims(deps.tokenSecret, claims) }
    } catch (error) {
      return sendDomainError(request, reply, error)
    }
  })

  app.post('/api/equipe/logout', handler(employeeOnly, async (auth, request, reply) => {
    parseBody(emptyBody, request.body)
    if (deps.revokeSession && auth.claims) {
      await deps.revokeSession(auth.claims)
    } else {
      // Sem tabela de sessões revogadas: subir a versão encerra todos os
      // aparelhos deste funcionário (documentado, nunca silencioso).
      const result = revokeEmployeeSessions(auth.actor, auth.aggregate.team, auth.actor.employeeId, now().toISOString())
      await persist(auth, { ...auth.aggregate, team: result.state }, result.audit)
    }
    reply.header('set-cookie', clearedSessionCookie())
    return { ok: true }
  }))

  app.get('/api/equipe/me', handler(employeeOnly, async (auth) => ({
    employee: publicEmployee(auth.employee!),
    role: { id: auth.actor.role.id, name: auth.actor.role.name, permissions: auth.actor.role.permissions },
    sections: portalSections(auth.actor),
    // Recarregar a página não pode perder o CSRF: sem ele toda mutação
    // por cookie viraria 403 até um novo login. Bearer não precisa.
    ...(auth.claims ? { csrfToken: csrfForClaims(deps.tokenSecret, auth.claims) } : {}),
  })))

  // Auditoria da equipe (gestão; bootstrap owner permitido). Só leitura,
  // eventos mais recentes primeiro, teto para não despejar o histórico
  // inteiro numa resposta.
  app.get('/api/equipe/auditoria', handler(management, async (auth) => {
    assertCan(auth.actor, 'employees.manage')
    const events = [...auth.aggregate.audit].reverse().slice(0, 200)
    return { events, total: auth.aggregate.audit.length }
  }))

  // Troca da própria senha (senha atual obrigatória). Sucesso revoga
  // todas as sessões, inclusive esta: entrar de novo com a nova senha.
  app.post('/api/equipe/me/password', handler(employeeOnly, async (auth, request, reply) => {
    const input = parseBody(z.object({
      currentPassword: z.string().min(1).max(256),
      newPassword: z.string().min(1).max(128),
    }).strict(), request.body)
    if (!deps.changeEmployeePassword) {
      return reply.code(503).send({ error: 'Brubar Equipe não configurado neste servidor.', code: 'EQUIPE_NOT_CONFIGURED' })
    }
    const limit = loginLimiter.check(
      `equipe-password:${auth.context.tenantId}:${auth.actor.employeeId}:${request.ip}`,
      LOGIN_LIMIT, LOGIN_WINDOW_MS,
    )
    if (!limit.allowed) {
      return reply.header('retry-after', String(limit.retryAfterSeconds))
        .code(429).send({ error: 'Muitas tentativas. Aguarde e tente de novo.' })
    }
    const failures = getPasswordPolicyFailures(input.newPassword)
    if (failures.length) {
      return reply.code(400).send({
        error: `A senha precisa atender a estes requisitos: ${failures.join(', ')}.`,
      })
    }
    if (input.newPassword === input.currentPassword) {
      return reply.code(400).send({ error: 'A nova senha precisa ser diferente da atual.' })
    }
    const changed = await deps.changeEmployeePassword(
      auth.context, auth.employee!, input.currentPassword, input.newPassword,
    )
    if (!changed) return reply.code(401).send({ error: 'Senha atual inválida.' })
    reply.header('set-cookie', clearedSessionCookie())
    return { ok: true, sessionsRevoked: true }
  }))

  app.get('/api/equipe/portal', handler(employeeOnly, async (auth, _request, reply) => {
    // Gate já passou; 'AVAILABLE' reflete a decisão do backend (inclusive
    // homologação FUTURE fora de produção), não o status cru do catálogo.
    const portal = buildEmployeePortal(
      auth.aggregate.team, auth.actor.employeeId, auth.context.planName,
      portalDataFromAggregate(auth.aggregate), 'AVAILABLE',
    )
    if (portal.blocked) return reply.code(403).send({ error: 'Portal indisponível para este acesso.' })
    return portal
  }))

  // ----- Cargos e funcionários (gestão; bootstrap owner permitido) -----

  app.get('/api/equipe/team', handler(management, async (auth) => {
    assertCan(auth.actor, 'employees.manage')
    return {
      roles: auth.aggregate.team.roles,
      employees: auth.aggregate.team.employees.map(publicEmployee),
    }
  }))

  app.post('/api/equipe/roles', handler(management, async (auth, request, reply) => {
    const input = parseBody(z.object({
      name: z.string().trim().min(2).max(80),
      permissions: permissionsSchema,
    }).strict(), request.body)
    const result = createCustomRole(auth.actor, auth.aggregate.team, {
      id: randomUUID(), name: input.name, permissions: input.permissions,
    }, now().toISOString())
    await persist(auth, { ...auth.aggregate, team: result.state }, result.audit)
    return reply.code(201).send({ role: result.state.roles.at(-1) })
  }))

  app.patch('/api/equipe/roles/:id', handler(management, async (auth, request) => {
    const { id } = idParam.parse(request.params)
    const input = parseBody(z.object({
      name: z.string().trim().min(2).max(80).optional(),
      permissions: permissionsSchema.optional(),
    }).strict().refine((value) => value.name !== undefined || value.permissions !== undefined,
      { message: 'Nada para atualizar.' }), request.body)
    const result = updateCustomRole(auth.actor, auth.aggregate.team, id, input, now().toISOString())
    await persist(auth, { ...auth.aggregate, team: result.state }, result.audit)
    return { role: result.state.roles.find((role) => role.id === id) }
  }))

  app.delete('/api/equipe/roles/:id', handler(management, async (auth, request) => {
    const { id } = idParam.parse(request.params)
    const result = deleteCustomRole(auth.actor, auth.aggregate.team, id, now().toISOString())
    await persist(auth, { ...auth.aggregate, team: result.state }, result.audit)
    return { ok: true }
  }))

  app.post('/api/equipe/employees', handler(management, async (auth, request, reply) => {
    const input = parseBody(z.object({
      name: z.string().trim().min(2).max(80),
      email: z.string().trim().toLowerCase().min(3).max(254),
      roleId: z.string().trim().min(1).max(120),
      schedule: scheduleSchema,
    }).strict(), request.body)
    // Nasce 'invited', sem senha. O convite (token de uso único) é
    // emitido pelo host logo após persistir e devolvido uma única vez
    // nesta resposta para o gestor repassar; só o hash fica no banco.
    const result = createEmployee(auth.actor, auth.aggregate.team, {
      id: randomUUID(), ...input,
    }, now().toISOString())
    await persist(auth, { ...auth.aggregate, team: result.state }, result.audit)
    const employee = result.state.employees.at(-1)!
    let invite: { inviteToken: string; inviteExpiresAt: string } | null = null
    if (deps.issueEmployeeInvite) {
      try {
        invite = await deps.issueEmployeeInvite(auth.context, employee, auth.actor.employeeId)
      } catch (error) {
        // Funcionário já criado: não fingir falha total. O gestor
        // reemite por POST /employees/:id/invite.
        request.log.error(
          { errorName: error instanceof Error ? error.name : 'UnknownError' },
          'Equipe invite issue failed after employee creation',
        )
      }
    }
    return reply.code(201).send({ employee: publicEmployee(employee), invite })
  }))

  app.post('/api/equipe/employees/:id/invite', handler(management, async (auth, request, reply) => {
    const { id } = idParam.parse(request.params)
    parseBody(emptyBody, request.body)
    assertCan(auth.actor, 'employees.manage')
    const target = auth.aggregate.team.employees.find((e) => e.id === id)
    if (!target) return reply.code(404).send({ error: 'Funcionário não encontrado neste estabelecimento.' })
    if (target.status !== 'invited') {
      return reply.code(409).send({ error: 'Só funcionário convidado (ainda sem senha) recebe convite.' })
    }
    // Reemitir convite de proprietário entrega a conta de dono a quem
    // recebe o token: só proprietário faz isso.
    const targetRole = auth.aggregate.team.roles.find((role) => role.id === target.roleId)
    if (targetRole?.isOwner && !auth.actor.role.isOwner) {
      return reply.code(403).send({ error: 'Só o proprietário emite convite de outro proprietário.' })
    }
    if (!deps.issueEmployeeInvite) {
      return reply.code(503).send({ error: 'Brubar Equipe não configurado neste servidor.', code: 'EQUIPE_NOT_CONFIGURED' })
    }
    const invite = await deps.issueEmployeeInvite(auth.context, target, auth.actor.employeeId)
    if (!invite) return reply.code(409).send({ error: 'Só funcionário convidado (ainda sem senha) recebe convite.' })
    return { invite }
  }))

  // Aceite do convite + definição de senha. Sem sessão: quem prova
  // identidade é o token de uso único. Gate Premium+FUTURE vale igual,
  // erro é genérico e há rate limit por tenant+IP.
  app.post('/api/equipe/convite/aceitar', async (request, reply) => {
    try {
      if (!publicOriginAllowed(reply, request)) return reply
      if (!assertSecret(deps.tokenSecret) || !deps.resolveTenantForLogin || !deps.acceptEmployeeInvite) {
        return reply.code(503).send({ error: 'Brubar Equipe não configurado neste servidor.', code: 'EQUIPE_NOT_CONFIGURED' })
      }
      const input = parseBody(z.object({
        tenant: z.string().trim().toLowerCase().min(1).max(120),
        token: z.string().trim().min(20).max(200),
        password: z.string().min(1).max(128),
      }).strict(), request.body)
      if (!publicIpAllowed(reply, request, 'invite')) return reply
      const context = await deps.resolveTenantForLogin(input.tenant)
      if (!context) return reply.code(400).send({ error: 'Convite inválido ou expirado. Peça um novo convite ao gestor.' })
      const blocked = sendGate(reply, gateFor(context))
      if (blocked) return blocked
      const limit = loginLimiter.check(
        `equipe-invite:${context.tenantId}:${request.ip}:${input.token.slice(0, 12)}`, LOGIN_LIMIT, LOGIN_WINDOW_MS,
      )
      if (!limit.allowed) {
        return reply.header('retry-after', String(limit.retryAfterSeconds))
          .code(429).send({ error: 'Muitas tentativas. Aguarde e tente de novo.' })
      }
      const failures = getPasswordPolicyFailures(input.password)
      if (failures.length) {
        return reply.code(400).send({
          error: `A senha precisa atender a estes requisitos: ${failures.join(', ')}.`,
        })
      }
      const accepted = await deps.acceptEmployeeInvite(context, input.token, input.password)
      if (!accepted) {
        return reply.code(400).send({ error: 'Convite inválido ou expirado. Peça um novo convite ao gestor.' })
      }
      return { ok: true }
    } catch (error) {
      return sendDomainError(request, reply, error)
    }
  })

  app.patch('/api/equipe/employees/:id', handler(management, async (auth, request) => {
    const { id } = idParam.parse(request.params)
    const input = parseBody(z.object({
      name: z.string().trim().min(2).max(80).optional(),
      email: z.string().trim().toLowerCase().min(3).max(254).optional(),
      roleId: z.string().trim().min(1).max(120).optional(),
      schedule: scheduleSchema.optional(),
    }).strict().refine((value) => Object.keys(value).length > 0, { message: 'Nada para atualizar.' }), request.body)
    const result = updateEmployee(auth.actor, auth.aggregate.team, id, input, now().toISOString())
    await persist(auth, { ...auth.aggregate, team: result.state }, result.audit)
    return { employee: publicEmployee(result.state.employees.find((e) => e.id === id)!) }
  }))

  app.post('/api/equipe/employees/:id/deactivate', handler(management, async (auth, request) => {
    const { id } = idParam.parse(request.params)
    parseBody(emptyBody, request.body)
    const result = deactivateEmployee(auth.actor, auth.aggregate.team, id, now().toISOString())
    await persist(auth, { ...auth.aggregate, team: result.state }, result.audit)
    return { employee: publicEmployee(result.state.employees.find((e) => e.id === id)!) }
  }))

  app.post('/api/equipe/employees/:id/reactivate', handler(management, async (auth, request, reply) => {
    const { id } = idParam.parse(request.params)
    parseBody(emptyBody, request.body)
    const target = auth.aggregate.team.employees.find((e) => e.id === id)
    if (!target) return reply.code(404).send({ error: 'Funcionário não encontrado neste estabelecimento.' })
    // Convidado não "reativa": ativação exige aceite do convite + senha.
    if (target.status !== 'inactive') {
      return reply.code(409).send({ error: 'Só funcionário desativado pode ser reativado.' })
    }
    const result = reactivateEmployee(auth.actor, auth.aggregate.team, id, now().toISOString())
    await persist(auth, { ...auth.aggregate, team: result.state }, result.audit)
    return { employee: publicEmployee(result.state.employees.find((e) => e.id === id)!) }
  }))

  app.post('/api/equipe/employees/:id/revoke-sessions', handler(management, async (auth, request) => {
    const { id } = idParam.parse(request.params)
    parseBody(emptyBody, request.body)
    const result = revokeEmployeeSessions(auth.actor, auth.aggregate.team, id, now().toISOString())
    await persist(auth, { ...auth.aggregate, team: result.state }, result.audit)
    return { ok: true }
  }))

  // ----- Ponto operacional (não é relógio homologado) -----

  app.get('/api/equipe/ponto', handler(employeeOnly, async (auth) => ({
    aviso: PONTO_OPERACIONAL_AVISO,
    entries: visibleEntries(auth.actor, auth.aggregate.ponto),
    corrections: auth.aggregate.ponto.corrections.filter((correction) =>
      correction.employeeId === auth.actor.employeeId
      || can(auth.actor, 'timeclock.corrections.approve')),
    workedMinutes: workedMinutes(auth.aggregate.ponto, auth.actor.employeeId),
  })))

  app.post('/api/equipe/ponto', handler(employeeOnly, async (auth, request, reply) => {
    const input = parseBody(z.object({
      kind: z.enum(['clock_in', 'break_start', 'break_end', 'clock_out']),
      clientAt: z.iso.datetime(),
      source: z.enum(['online', 'offline']).default('online'),
      idempotencyKey: z.string().trim().min(1).max(120),
    }).strict(), request.body)
    // employeeId vem da sessão; online, o horário do servidor manda.
    const result = recordTimeEntry(auth.actor, auth.aggregate.team, auth.aggregate.ponto, {
      id: randomUUID(), employeeId: auth.actor.employeeId, ...input,
    }, now().toISOString())
    await persist(auth, { ...auth.aggregate, ponto: result.state }, result.audit)
    const entry = result.state.entries.find((e) =>
      e.employeeId === auth.actor.employeeId && e.idempotencyKey === input.idempotencyKey)
    return reply.code(result.duplicate ? 200 : 201).send({ entry, duplicate: result.duplicate ?? false, aviso: PONTO_OPERACIONAL_AVISO })
  }))

  app.post('/api/equipe/ponto/:id/confirm-offline', handler(employeeOnly, async (auth, request) => {
    const { id } = idParam.parse(request.params)
    parseBody(emptyBody, request.body)
    assertCan(auth.actor, 'timeclock.corrections.approve')
    const result = confirmOfflineEntry(auth.actor, auth.aggregate.team, auth.aggregate.ponto, id, now().toISOString())
    await persist(auth, { ...auth.aggregate, ponto: result.state }, result.audit)
    return { entry: result.state.entries.find((e) => e.id === id) }
  }))

  app.post('/api/equipe/ponto/:id/reject-offline', handler(employeeOnly, async (auth, request) => {
    const { id } = idParam.parse(request.params)
    parseBody(emptyBody, request.body)
    assertCan(auth.actor, 'timeclock.corrections.approve')
    const result = rejectOfflineEntry(auth.actor, auth.aggregate.team, auth.aggregate.ponto, id, now().toISOString())
    await persist(auth, { ...auth.aggregate, ponto: result.state }, result.audit)
    return { entry: result.state.entries.find((e) => e.id === id) }
  }))

  app.post('/api/equipe/ponto/correcoes', handler(employeeOnly, async (auth, request, reply) => {
    const input = parseBody(z.object({
      entryId: z.string().trim().min(1).max(120),
      proposedAt: z.iso.datetime(),
      reason: z.string().trim().min(3).max(300),
    }).strict(), request.body)
    const result = requestTimeCorrection(auth.actor, auth.aggregate.team, auth.aggregate.ponto, {
      id: randomUUID(), ...input,
    }, now().toISOString())
    await persist(auth, { ...auth.aggregate, ponto: result.state }, result.audit)
    return reply.code(201).send({ correction: result.state.corrections.at(-1) })
  }))

  app.post('/api/equipe/ponto/correcoes/:id/decide', handler(employeeOnly, async (auth, request) => {
    const { id } = idParam.parse(request.params)
    const input = parseBody(z.object({ approve: z.boolean() }).strict(), request.body)
    assertCan(auth.actor, 'timeclock.corrections.approve')
    const result = decideTimeCorrection(
      auth.actor, auth.aggregate.team, auth.aggregate.ponto, id, input.approve, now().toISOString(),
    )
    await persist(auth, { ...auth.aggregate, ponto: result.state }, result.audit)
    return { correction: result.state.corrections.find((c) => c.id === id) }
  }))

  // ----- Escalas e trocas -----

  app.get('/api/equipe/escalas', handler(employeeOnly, async (auth) => ({
    shifts: visibleShifts(auth.actor, auth.aggregate.ponto),
    swaps: auth.aggregate.ponto.swaps.filter((swap) =>
      swap.requesterId === auth.actor.employeeId
      || swap.targetId === auth.actor.employeeId
      || can(auth.actor, 'schedules.configure')),
  })))

  app.post('/api/equipe/escalas', handler(employeeOnly, async (auth, request, reply) => {
    const input = parseBody(z.object({
      employeeId: z.string().trim().min(1).max(120),
      date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
      start: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/),
      end: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/),
      kind: z.enum(['work', 'day_off']).optional(),
      note: z.string().trim().max(300).optional(),
    }).strict(), request.body)
    assertCan(auth.actor, 'schedules.configure')
    const result = createShift(auth.actor, auth.aggregate.team, auth.aggregate.ponto, {
      id: randomUUID(), ...input,
    }, now().toISOString())
    await persist(auth, { ...auth.aggregate, ponto: result.state }, result.audit)
    return reply.code(201).send({ shift: result.state.shifts.at(-1) })
  }))

  app.post('/api/equipe/escalas/:id/cancel', handler(employeeOnly, async (auth, request) => {
    const { id } = idParam.parse(request.params)
    parseBody(emptyBody, request.body)
    assertCan(auth.actor, 'schedules.configure')
    const result = cancelShift(auth.actor, auth.aggregate.team, auth.aggregate.ponto, id, now().toISOString())
    await persist(auth, { ...auth.aggregate, ponto: result.state }, result.audit)
    return { shift: result.state.shifts.find((s) => s.id === id) }
  }))

  app.post('/api/equipe/escalas/trocas', handler(employeeOnly, async (auth, request, reply) => {
    const input = parseBody(z.object({
      shiftId: z.string().trim().min(1).max(120),
      targetId: z.string().trim().min(1).max(120),
      targetShiftId: z.string().trim().min(1).max(120).optional(),
      reason: z.string().trim().min(3).max(300),
    }).strict(), request.body)
    const result = requestShiftSwap(auth.actor, auth.aggregate.team, auth.aggregate.ponto, {
      id: randomUUID(), ...input,
    }, now().toISOString())
    await persist(auth, { ...auth.aggregate, ponto: result.state }, result.audit)
    return reply.code(201).send({ swap: result.state.swaps.at(-1) })
  }))

  app.post('/api/equipe/escalas/trocas/:id/respond', handler(employeeOnly, async (auth, request) => {
    const { id } = idParam.parse(request.params)
    const input = parseBody(z.object({ accept: z.boolean() }).strict(), request.body)
    const result = respondShiftSwap(
      auth.actor, auth.aggregate.team, auth.aggregate.ponto, id, input.accept, now().toISOString(),
    )
    await persist(auth, { ...auth.aggregate, ponto: result.state }, result.audit)
    return { swap: result.state.swaps.find((s) => s.id === id) }
  }))

  app.post('/api/equipe/escalas/trocas/:id/decide', handler(employeeOnly, async (auth, request) => {
    const { id } = idParam.parse(request.params)
    const input = parseBody(z.object({ approve: z.boolean() }).strict(), request.body)
    assertCan(auth.actor, 'schedules.configure')
    const result = decideShiftSwap(
      auth.actor, auth.aggregate.team, auth.aggregate.ponto, id, input.approve, now().toISOString(),
    )
    await persist(auth, { ...auth.aggregate, ponto: result.state }, result.audit)
    return { swap: result.state.swaps.find((s) => s.id === id) }
  }))

  // ----- Tarefas -----

  app.get('/api/equipe/tarefas', handler(employeeOnly, async (auth) => ({
    tasks: visibleTasks(auth.actor, auth.aggregate.team, auth.aggregate.tarefas),
    summary: taskSummary(auth.actor, auth.aggregate.team, auth.aggregate.tarefas, now().toISOString()),
  })))

  app.post('/api/equipe/tarefas', handler(employeeOnly, async (auth, request, reply) => {
    const input = parseBody(z.object({
      title: z.string().trim().min(1).max(200),
      description: z.string().trim().max(2000).optional(),
      assignee: z.object({
        type: z.enum(['employee', 'role']),
        id: z.string().trim().min(1).max(120),
      }).strict(),
      priority: z.enum(['low', 'normal', 'high', 'urgent']).optional(),
      dueAt: z.iso.datetime(),
      requiresConfirmation: z.boolean().optional(),
    }).strict(), request.body)
    assertCan(auth.actor, 'tasks.assign')
    const result = createTask(auth.actor, auth.aggregate.team, auth.aggregate.tarefas, {
      id: randomUUID(), ...input,
    }, now().toISOString())
    await persist(auth, { ...auth.aggregate, tarefas: result.state }, result.audit)
    return reply.code(201).send({ task: result.state.tasks.at(-1) })
  }))

  const taskAction = (
    run: (auth: Authenticated, taskId: string, at: string) => ReturnType<typeof startTask>,
  ) => handler(employeeOnly, async (auth, request) => {
    const { id } = idParam.parse(request.params)
    parseBody(emptyBody, request.body)
    const result = run(auth, id, now().toISOString())
    await persist(auth, { ...auth.aggregate, tarefas: result.state }, result.audit)
    return { task: result.state.tasks.find((t) => t.id === id) }
  })

  app.post('/api/equipe/tarefas/:id/start', taskAction(
    (auth, id, at) => startTask(auth.actor, auth.aggregate.team, auth.aggregate.tarefas, id, at)))
  app.post('/api/equipe/tarefas/:id/complete', taskAction(
    (auth, id, at) => completeTask(auth.actor, auth.aggregate.team, auth.aggregate.tarefas, id, at)))
  app.post('/api/equipe/tarefas/:id/confirm', taskAction((auth, id, at) => {
    assertCan(auth.actor, 'tasks.assign')
    return confirmTask(auth.actor, auth.aggregate.team, auth.aggregate.tarefas, id, at)
  }))
  app.post('/api/equipe/tarefas/:id/cancel', taskAction((auth, id, at) => {
    assertCan(auth.actor, 'tasks.assign')
    return cancelTask(auth.actor, auth.aggregate.team, auth.aggregate.tarefas, id, at)
  }))

  app.post('/api/equipe/tarefas/:id/reject', handler(employeeOnly, async (auth, request) => {
    const { id } = idParam.parse(request.params)
    const input = parseBody(z.object({ note: z.string().trim().min(1).max(500) }).strict(), request.body)
    assertCan(auth.actor, 'tasks.assign')
    const result = rejectTaskCompletion(
      auth.actor, auth.aggregate.team, auth.aggregate.tarefas, id, input.note, now().toISOString(),
    )
    await persist(auth, { ...auth.aggregate, tarefas: result.state }, result.audit)
    return { task: result.state.tasks.find((t) => t.id === id) }
  }))

  // ----- Comunicados -----

  app.get('/api/equipe/comunicados', handler(employeeOnly, async (auth) => ({
    announcements: visibleAnnouncements(auth.actor, auth.aggregate.team, auth.aggregate.tarefas, now().toISOString()),
  })))

  app.post('/api/equipe/comunicados', handler(employeeOnly, async (auth, request, reply) => {
    const input = parseBody(z.object({
      title: z.string().trim().min(1).max(200),
      body: z.string().trim().min(1).max(5000),
      audience: z.object({
        type: z.enum(['all', 'role', 'employee']),
        id: z.string().trim().min(1).max(120).nullable(),
      }).strict(),
      requiresReadConfirmation: z.boolean().optional(),
      expiresAt: z.iso.datetime().nullable().optional(),
    }).strict(), request.body)
    assertCan(auth.actor, 'announcements.publish')
    const result = publishAnnouncement(auth.actor, auth.aggregate.team, auth.aggregate.tarefas, {
      id: randomUUID(), ...input,
    }, now().toISOString())
    await persist(auth, { ...auth.aggregate, tarefas: result.state }, result.audit)
    return reply.code(201).send({ announcement: result.state.announcements.at(-1) })
  }))

  app.post('/api/equipe/comunicados/:id/read', handler(employeeOnly, async (auth, request) => {
    const { id } = idParam.parse(request.params)
    parseBody(emptyBody, request.body)
    const result = markAnnouncementRead(
      auth.actor, auth.aggregate.team, auth.aggregate.tarefas, id, now().toISOString(),
    )
    await persist(auth, { ...auth.aggregate, tarefas: result.state }, result.audit)
    return { ok: true, duplicate: result.duplicate ?? false }
  }))

  app.get('/api/equipe/comunicados/:id/read-report', handler(employeeOnly, async (auth, request) => {
    const { id } = idParam.parse(request.params)
    assertCan(auth.actor, 'announcements.publish')
    return announcementReadReport(auth.actor, auth.aggregate.team, auth.aggregate.tarefas, id)
  }))

  // ----- Comissões (regras e resumos; lançamento é interno, ver helper) -----

  // Leitura das regras para a tela de Comissões: quem configura regra ou
  // vê relatório financeiro. Funcionário comum vê só a própria comissão
  // pelo portal/resumo, nunca a regra dos colegas.
  app.get('/api/equipe/comissoes/regras', handler(employeeOnly, async (auth, _request, reply) => {
    if (!can(auth.actor, 'commissions.configure') && !can(auth.actor, 'reports.financial.view')) {
      return reply.code(403).send({ error: 'Sem permissão para esta ação.' })
    }
    return { rules: auth.aggregate.comissoes.rules }
  }))

  app.post('/api/equipe/comissoes/regras', handler(employeeOnly, async (auth, request, reply) => {
    const input = parseBody(z.object({
      target: z.object({
        type: z.enum(['employee', 'role']),
        id: z.string().trim().min(1).max(120),
      }).strict(),
      kind: z.enum(['percent', 'fixed_per_sale']),
      percent: z.number().positive().max(100).optional(),
      fixedCents: z.number().int().positive().max(100_000_000).optional(),
      effectiveFrom: z.iso.datetime(),
      effectiveTo: z.iso.datetime().nullable().optional(),
    }).strict(), request.body)
    assertCan(auth.actor, 'commissions.configure')
    const result = createCommissionRule(auth.actor, auth.aggregate.team, auth.aggregate.comissoes, {
      id: randomUUID(), ...input,
    }, now().toISOString())
    await persist(auth, { ...auth.aggregate, comissoes: result.state }, result.audit)
    return reply.code(201).send({ rule: result.state.rules.at(-1) })
  }))

  app.post('/api/equipe/comissoes/regras/:id/deactivate', handler(employeeOnly, async (auth, request) => {
    const { id } = idParam.parse(request.params)
    parseBody(emptyBody, request.body)
    assertCan(auth.actor, 'commissions.configure')
    const result = deactivateCommissionRule(
      auth.actor, auth.aggregate.team, auth.aggregate.comissoes, id, now().toISOString(),
    )
    await persist(auth, { ...auth.aggregate, comissoes: result.state }, result.audit)
    return { rule: result.state.rules.find((r) => r.id === id), duplicate: result.duplicate ?? false }
  }))

  app.get('/api/equipe/comissoes/resumo', handler(employeeOnly, async (auth, request) => {
    const query = periodQuery.parse(request.query)
    // Própria comissão sempre; a de outra pessoa exige relatório
    // financeiro (assertCan dentro do domínio).
    return commissionSummary(
      auth.actor, auth.aggregate.team, auth.aggregate.comissoes,
      { from: query.from, to: query.to }, query.employeeId,
    )
  }))

  app.get('/api/equipe/comissoes/time', handler(employeeOnly, async (auth, request) => {
    const query = periodQuery.omit({ employeeId: true }).strict().parse(request.query)
    assertCan(auth.actor, 'reports.financial.view')
    return {
      summaries: teamCommissionSummary(
        auth.actor, auth.aggregate.team, auth.aggregate.comissoes,
        { from: query.from, to: query.to },
      ),
    }
  }))

  // ----- Desempenho -----

  function performanceFacts(auth: Authenticated) {
    // Fatos reais disponíveis no agregado: tarefas concluídas. Vendas,
    // atendimentos e minutos por período dependem da integração com
    // checkout/ponto persistido — entram vazios (zero/nulo), nunca
    // estimados, até essa integração existir.
    return {
      sales: [],
      attendances: [],
      tasks: auth.aggregate.tarefas.tasks,
      workedMinutes: [],
    }
  }

  app.get('/api/equipe/desempenho', handler(employeeOnly, async (auth, request) => {
    const query = periodQuery.parse(request.query)
    return performanceSummary(
      auth.actor, auth.aggregate.team, auth.aggregate.comissoes,
      performanceFacts(auth), { from: query.from, to: query.to }, query.employeeId,
    )
  }))

  app.get('/api/equipe/desempenho/time', handler(employeeOnly, async (auth, request) => {
    const query = periodQuery.omit({ employeeId: true }).strict().parse(request.query)
    assertCan(auth.actor, 'performance.view')
    return {
      summaries: teamPerformanceSummary(
        auth.actor, auth.aggregate.team, auth.aggregate.comissoes,
        performanceFacts(auth), { from: query.from, to: query.to },
      ),
    }
  }))
}

/** Alternativa para app.register(equipeRoutesPlugin, deps). */
export async function equipeRoutesPlugin(app: FastifyInstance, deps: EquipeRoutesDeps): Promise<void> {
  registerEquipeRoutes(app, deps)
}
