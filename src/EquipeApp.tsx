// Brubar Equipe (Premium) — telas de administração da equipe + portal.
//
// Ligação real (src/equipe-data.ts + src/equipe-api.ts): sem `data` via
// props, a tela sonda a sessão no servidor (GET /api/equipe/me; sem
// funcionário, GET /api/equipe/team para o proprietário bootstrap da
// loja) e carrega portal/ponto/escalas/tarefas/comunicados e, conforme
// o cargo, equipe/auditoria/comissões/desempenho. Sem nenhuma sessão,
// mostra login do funcionário e aceite de convite por token
// (POST /api/equipe/login e /api/equipe/convite/aceitar). Com `data`
// via props (teste/homologação visual), nada é buscado.
// Escrita: formulários e ações chamam /api/equipe/* pelo mesmo cliente
// (injetável via prop `api`), com carregando/erro/sucesso — sucesso só
// depois da confirmação do servidor, e os dados são recarregados.
// Quem decide permissão de verdade é o backend, a partir da sessão
// autenticada; esconder botão aqui é usabilidade, nunca segurança, e
// erro do servidor (401/403/409/…) é mostrado como veio. Seção que
// falhou ao carregar fica sem dado e com aviso — nunca zero inventado.
//
// Feature desligada por padrão: sem plano Premium + status AVAILABLE
// explícito, a tela é bloqueio (upgrade/em breve/indisponível), nenhum
// dado/formulário/login é renderizado e nenhuma requisição sai daqui.
// O catálogo mantém brubar_equipe como FUTURE até a homologação; ver
// resolveEquipeAccess em domain/equipe-acesso.ts. As rotas têm o mesmo
// gate no servidor (FUTURE em produção = 403 em toda rota).
//
// Ligação no App.tsx: view 'equipe', planName/featureStatus dos
// entitlements (padrão FUTURE), tenantSlug (slug público, para
// login/aceite), hostCsrfToken (CSRF da sessão da loja, para a gestão
// bootstrap) e onUpgrade para 'Minha assinatura'.
// Rota pública /equipe[/<slug>] (EquipePublicApp): employeeOnly, sem
// plano conhecido no cliente e sem sessão da loja — o gate Premium +
// FUTURE é confirmado pelo servidor no login/aceite e em toda rota;
// aqui nenhum dado aparece antes dessa confirmação.
// Fixtures de exemplo: src/equipe-fixtures.ts (só homologação/teste,
// nunca ligadas ao app).

import { useCallback, useEffect, useMemo, useState, type FormEvent, type ReactNode } from 'react'
import {
  CalendarDays, Check, ClipboardList, Clock3, Crown, LayoutDashboard, ListChecks,
  LoaderCircle, Lock, LogOut, Megaphone, RefreshCw, ScrollText, ShieldCheck, TrendingUp,
  TriangleAlert, UserRound, Users, Wallet,
} from 'lucide-react'
import { PERMISSIONS, can, type Actor, type PermissionCategory, type PermissionKey } from './domain/equipe'
import { resolveEquipeAccess } from './domain/equipe-acesso'
import type { EmployeeStatus, TeamAuditEvent, TeamState } from './domain/equipe-funcionarios'
import {
  PONTO_OPERACIONAL_AVISO, effectiveEntryAt, workedMinutes,
  type PontoEscalasState, type TimeEntryKind,
} from './domain/equipe-ponto-escalas'
import {
  isTaskOverdue,
  type TarefasComunicadosState, type TaskPriority, type TaskStatus,
} from './domain/equipe-tarefas-comunicados'
import type {
  CommissionSummary, ComissoesState, PerformanceSummary,
} from './domain/equipe-comissoes-desempenho'
import type { PortalResult } from './domain/equipe-portal'
import { getSubscriptionPlan, type PlanFeatureStatus } from './domain/subscription-plans'
import { createEquipeApi, executeEquipeAction, type EquipeApi, type EquipeSession } from './equipe-api'
import {
  OWNER_BOOTSTRAP_ACTOR, actorFromSession, loadEquipeWorkspace, loadOwnerWorkspace,
  probeEquipeSession, type EquipeLoadError,
} from './equipe-data'
import { getPasswordPolicyFailures } from './domain/password-policy'
import { EquipePortal } from './EquipePortal'
import { buildEquipeInviteLink, normalizeEquipeTenantSlug } from './equipe-public-route'
import './equipe.css'

export type EquipeSection =
  | 'visao-geral' | 'funcionarios' | 'cargos' | 'ponto' | 'escalas'
  | 'tarefas' | 'comunicados' | 'comissoes' | 'desempenho' | 'auditoria' | 'portal'

/**
 * Dados já resolvidos pelo backend; tudo opcional, ausência = seção sem
 * dado carregado (a tela mostra vazio/“—”, nunca número inventado).
 * Funcionário vem sem sessionVersion, que a API não expõe.
 */
export type EquipeAppData = {
  team?: Omit<TeamState, 'employees'> & {
    employees: Array<Omit<TeamState['employees'][number], 'sessionVersion'> & { sessionVersion?: number }>
  }
  ponto?: PontoEscalasState
  tarefas?: TarefasComunicadosState
  comissoes?: ComissoesState
  /** Resumos do período, calculados pelo domínio no backend. */
  commissionSummaries?: CommissionSummary[]
  performance?: PerformanceSummary[]
  audit?: TeamAuditEvent[]
  /** Rótulo do período dos resumos, ex.: "dezembro de 2026". */
  periodLabel?: string
}

export type EquipeAppProps = {
  planName?: string | null
  /** Status da feature brubar_equipe; ausente/desconhecido = FUTURE (desligado). */
  featureStatus?: PlanFeatureStatus | string | null
  data?: EquipeAppData
  /** Portal já montado por buildEmployeePortal() a partir da sessão. */
  portal?: PortalResult | null
  /** Ator da sessão, só para esconder seção sem permissão (apresentação). */
  actor?: Actor | null
  initialSection?: EquipeSection
  onSectionChange?: (section: EquipeSection) => void
  /** Leva para planos/upgrade. Sem isto, o bloqueio só orienta. */
  onUpgrade?: () => void
  /** Relógio injetável para "atrasada" ser testável. */
  now?: string
  /** Cliente /api/equipe/*; padrão: fetch com a sessão atual. */
  api?: EquipeApi
  /** x-csrf-token inicial, quando o host o tiver. */
  csrfToken?: string
  /** Slug público do estabelecimento, pré-preenche login/aceite. */
  tenantSlug?: string
  /** Token de convite recebido (link); padrão: ?convite= da URL. */
  initialInviteToken?: string
  /** CSRF da sessão da loja (gestão bootstrap do proprietário). */
  hostCsrfToken?: () => Promise<string | undefined>
  /** Chamado só após escrita confirmada pelo servidor. */
  onDataChanged?: () => void
  /**
   * Rota pública do funcionário: nunca usa sessão/CSRF da loja nem o
   * proprietário bootstrap, e não bloqueia por plano no cliente (o
   * plano do tenant só o servidor conhece antes do login). O gate
   * Premium + feature continua valendo em toda rota /api/equipe/*.
   */
  employeeOnly?: boolean
}

type SectionMeta = {
  key: EquipeSection
  label: string
  icon: ReactNode
  /** Qualquer uma destas permissões abre a seção (só apresentação). */
  permissions?: PermissionKey[]
}

const SECTIONS: SectionMeta[] = [
  { key: 'visao-geral', label: 'Visão geral', icon: <LayoutDashboard size={16} /> },
  { key: 'funcionarios', label: 'Funcionários', icon: <Users size={16} />, permissions: ['employees.manage'] },
  { key: 'cargos', label: 'Cargos e permissões', icon: <ShieldCheck size={16} />, permissions: ['roles.manage'] },
  { key: 'ponto', label: 'Ponto', icon: <Clock3 size={16} />, permissions: ['timeclock.corrections.approve', 'schedules.configure'] },
  { key: 'escalas', label: 'Escalas', icon: <CalendarDays size={16} />, permissions: ['schedules.configure'] },
  { key: 'tarefas', label: 'Tarefas', icon: <ListChecks size={16} />, permissions: ['tasks.assign'] },
  { key: 'comunicados', label: 'Comunicados', icon: <Megaphone size={16} />, permissions: ['announcements.publish'] },
  { key: 'comissoes', label: 'Comissões', icon: <Wallet size={16} />, permissions: ['reports.financial.view', 'commissions.configure'] },
  { key: 'desempenho', label: 'Desempenho', icon: <TrendingUp size={16} />, permissions: ['performance.view'] },
  { key: 'auditoria', label: 'Auditoria', icon: <ScrollText size={16} />, permissions: ['employees.manage'] },
  { key: 'portal', label: 'Portal do funcionário', icon: <UserRound size={16} /> },
]

const money = (cents: number) =>
  (cents / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })

function dateTime(iso: string | null | undefined): string {
  if (!iso) return '—'
  const ms = Date.parse(iso)
  if (!Number.isFinite(ms)) return '—'
  return new Date(ms).toLocaleString('pt-BR', {
    day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit',
  })
}

function dateOnly(isoDate: string): string {
  const [year, month, day] = isoDate.split('-')
  return year && month && day ? `${day}/${month}/${year}` : isoDate
}

function minutesLabel(minutes: number): string {
  const hours = Math.floor(minutes / 60)
  const rest = minutes % 60
  return hours > 0 ? `${hours}h${String(rest).padStart(2, '0')}` : `${rest} min`
}

const EMPLOYEE_STATUS: Record<EmployeeStatus, { label: string; tone: string }> = {
  active: { label: 'Ativo', tone: 'ok' },
  invited: { label: 'Convidado', tone: 'warn' },
  inactive: { label: 'Desligado', tone: 'bad' },
}

const ENTRY_KIND: Record<TimeEntryKind, string> = {
  clock_in: 'Entrada',
  break_start: 'Início do intervalo',
  break_end: 'Fim do intervalo',
  clock_out: 'Saída',
}

const TASK_STATUS: Record<TaskStatus, { label: string; tone: string }> = {
  pending: { label: 'Pendente', tone: 'warn' },
  in_progress: { label: 'Em andamento', tone: 'info' },
  awaiting_confirmation: { label: 'Aguardando confirmação', tone: 'warn' },
  completed: { label: 'Concluída', tone: 'ok' },
  cancelled: { label: 'Cancelada', tone: 'bad' },
}

const TASK_PRIORITY: Record<TaskPriority, string> = {
  low: 'Baixa', normal: 'Normal', high: 'Alta', urgent: 'Urgente',
}

const CATEGORY_LABEL: Record<PermissionCategory, string> = {
  operacional: 'Operacional',
  financeiro: 'Financeiro',
  administrativo: 'Administrativo',
}

const WEEKDAYS = ['dom', 'seg', 'ter', 'qua', 'qui', 'sex', 'sáb']

type Names = { employee: (id: string) => string; role: (id: string) => string }

function namesFrom(team?: EquipeAppData['team']): Names {
  const employees = new Map((team?.employees ?? []).map((e) => [e.id, e.name]))
  const roles = new Map((team?.roles ?? []).map((r) => [r.id, r.name]))
  return {
    employee: (id) => employees.get(id) ?? id,
    role: (id) => roles.get(id) ?? id,
  }
}

function Empty({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="equipe-empty">
      <ClipboardList size={22} />
      <strong>{title}</strong>
      <span>{children}</span>
    </div>
  )
}

function Badge({ tone = '', children }: { tone?: string; children: ReactNode }) {
  return <span className={`equipe-badge ${tone}`.trim()}>{children}</span>
}

function Panel({ title, subtitle, children }: { title: string; subtitle?: string; children: ReactNode }) {
  return (
    <section className="equipe-panel">
      <h3>{title}</h3>
      {subtitle && <p>{subtitle}</p>}
      {children}
    </section>
  )
}

// ---------- Escrita: estado compartilhado das ações ----------

/**
 * Contexto de escrita passado às seções. `run` marca carregando, chama a
 * API e só mostra sucesso + avisa o host depois do 2xx; em erro mostra a
 * mensagem do servidor e devolve false (formulário não é limpo).
 * `canDo` é só apresentação: sem ator conhecido mostra a ação e o
 * servidor decide; com ator, esconde o que o cargo não pode.
 */
type EquipeActions = {
  api: EquipeApi
  actor?: Actor | null
  busyKey: string | null
  run: (key: string, write: () => Promise<unknown>, successMessage: string, onResult?: (result: unknown) => void) => Promise<boolean>
  showError: (message: string) => void
  canDo: (permission: PermissionKey) => boolean
}

function ActionButton({ actions, actionKey, label, busyLabel = 'Salvando…', danger, ariaLabel, onClick }: {
  actions: EquipeActions
  actionKey: string
  label: string
  busyLabel?: string
  danger?: boolean
  /** Contexto para leitor de tela quando o rótulo se repete na lista. */
  ariaLabel?: string
  onClick: () => void
}) {
  const busy = actions.busyKey === actionKey
  return (
    <button
      type="button"
      className={`equipe-action-button${danger ? ' danger' : ''}`}
      disabled={actions.busyKey !== null}
      aria-busy={busy || undefined}
      aria-label={ariaLabel}
      onClick={onClick}
    >
      {busy ? busyLabel : label}
    </button>
  )
}

function SubmitButton({ actions, actionKey, label }: {
  actions: EquipeActions
  actionKey: string
  label: string
}) {
  const busy = actions.busyKey === actionKey
  return (
    <button
      type="submit"
      className="equipe-submit-button"
      disabled={actions.busyKey !== null}
      aria-busy={busy || undefined}
    >
      {busy ? 'Salvando…' : label}
    </button>
  )
}

/** datetime-local -> ISO; null quando vazio/inválido (erro local, sem API). */
function localDateTimeToIso(value: string): string | null {
  if (!value) return null
  const ms = Date.parse(value)
  return Number.isFinite(ms) ? new Date(ms).toISOString() : null
}

function idempotencyKey(): string {
  return typeof crypto !== 'undefined' && 'randomUUID' in crypto
    ? crypto.randomUUID()
    : `equipe-${Date.now()}-${Math.random().toString(36).slice(2)}`
}

// ---------- Bloqueios (não-Premium / FUTURE / DISABLED) ----------

const EQUIPE_BENEFITS = [
  'Cargos personalizados com permissões granulares',
  'Financeiro negado por padrão: garçom não vê faturamento geral',
  'Portal individual de cada funcionário',
  'Ponto operacional e escalas com troca de turno',
  'Tarefas, comunicados, comissões e desempenho',
]

function BlockedScreen({ access, planName, onUpgrade }: {
  access: 'upgrade' | 'em_breve' | 'indisponivel'
  planName?: string | null
  onUpgrade?: () => void
}) {
  const premium = getSubscriptionPlan('Premium')
  if (access === 'indisponivel') {
    return (
      <section className="equipe-blocked" aria-label="Brubar Equipe indisponível">
        <span className="equipe-blocked-icon"><Lock size={24} /></span>
        <p className="equipe-eyebrow">BRUBAR EQUIPE · PREMIUM</p>
        <h2>Recurso indisponível no momento</h2>
        <p>O Brubar Equipe está desativado para esta conta. Seus dados e histórico
          continuam preservados; fale com o suporte Brubar para mais informações.</p>
      </section>
    )
  }
  if (access === 'em_breve') {
    return (
      <section className="equipe-blocked" aria-label="Brubar Equipe em breve">
        <span className="equipe-blocked-icon"><Crown size={24} /></span>
        <p className="equipe-eyebrow">BRUBAR EQUIPE · PREMIUM</p>
        <h2>Em breve no seu Premium</h2>
        <p>Gestão de equipe, cargos, ponto e escalas está em preparação e homologação.
          O recurso continua desligado até a liberação oficial — nada muda na sua
          operação até lá.</p>
        <ul>
          {EQUIPE_BENEFITS.map((benefit) => (
            <li key={benefit}><Check size={15} /> {benefit}</li>
          ))}
        </ul>
      </section>
    )
  }
  return (
    <section className="equipe-blocked" aria-label="Brubar Equipe exclusivo do Premium">
      <span className="equipe-blocked-icon"><Crown size={24} /></span>
      <p className="equipe-eyebrow">BRUBAR EQUIPE · PREMIUM</p>
      <h2>Gestão de equipe é exclusiva do Premium</h2>
      <p>
        {planName ? <>Seu plano atual é o {planName}. </> : null}
        O Brubar Equipe está em preparação e será liberado para o plano Premium
        {premium ? <> ({money(premium.monthlyAmountCents)}/mês)</> : null}.
        Faça o upgrade para ter acesso quando o recurso for lançado — o acesso
        só é liberado após aprovação do Brubar.
      </p>
      <ul>
        {EQUIPE_BENEFITS.map((benefit) => (
          <li key={benefit}><Check size={15} /> {benefit}</li>
        ))}
      </ul>
      {onUpgrade
        ? (
          <button type="button" className="equipe-upgrade-button" onClick={onUpgrade}>
            <Crown size={16} /> Ver planos e solicitar upgrade
          </button>
        )
        : <p>Solicite o upgrade para o Premium em “Minha assinatura”.</p>}
    </section>
  )
}

function SemPermissao({ label }: { label: string }) {
  return (
    <Empty title={`Sem permissão para ${label.toLowerCase()}`}>
      Seu cargo não tem acesso a esta seção. Se você precisa dela para trabalhar,
      peça ao gestor do estabelecimento para revisar as permissões do seu cargo.
    </Empty>
  )
}

// ---------- Seções ----------

function VisaoGeral({ data, now, go, actions }: { data: EquipeAppData; now: string; go: (s: EquipeSection) => void; actions: EquipeActions }) {
  const { team, ponto, tarefas, commissionSummaries, periodLabel } = data
  if (!team && !ponto && !tarefas && !commissionSummaries) {
    return (
      <Empty title="Nenhum dado de equipe ainda">
        Quando o módulo for ligado à conta, funcionários, escalas, tarefas e
        comissões aparecem aqui. Nenhum número é estimado: sem registro, a
        tela mostra estado vazio.
      </Empty>
    )
  }
  const employees = team?.employees ?? []
  const active = employees.filter((e) => e.status === 'active').length
  const invited = employees.filter((e) => e.status === 'invited').length
  const tasks = tarefas?.tasks ?? []
  const openTasks = tasks.filter((t) => t.status === 'pending' || t.status === 'in_progress').length
  const overdue = tasks.filter((t) => isTaskOverdue(t, now)).length
  const pendingCorrections = (ponto?.corrections ?? []).filter((c) => c.status === 'pending').length
  const pendingOffline = (ponto?.entries ?? []).filter((e) => e.status === 'pending_offline').length
  const scheduled = (ponto?.shifts ?? []).filter((s) => s.status === 'scheduled').length
  const announcements = tarefas?.announcements.length ?? 0
  const netCommissions = commissionSummaries
    ? commissionSummaries.reduce((sum, s) => sum + s.netCents, 0)
    : null

  // Cartão só mostra número de seção que o ator pode abrir: visão geral
  // não pode vazar comissão/equipe para quem a seção bloquearia.
  const canSee = (permission: PermissionKey) => !actions.actor || can(actions.actor, permission)
  // Sem dado carregado da seção, o cartão mostra “—”: ausência de
  // registro carregado nunca vira zero (que pareceria métrica real).
  const semDado = 'Sem dados carregados desta seção'
  const cards: Array<{ section: EquipeSection; label: string; value: string; detail: ReactNode }> = [
    {
      section: 'funcionarios', label: 'Funcionários ativos',
      value: canSee('employees.manage') && team ? String(active) : '—',
      detail: !canSee('employees.manage') ? 'Sem permissão para esta seção' : !team ? semDado : invited > 0 ? `${invited} convite(s) pendente(s)` : 'Nenhum convite pendente',
    },
    {
      section: 'cargos', label: 'Cargos',
      value: canSee('roles.manage') && team ? String(team.roles.length) : '—',
      detail: team ? 'Permissão não listada é negada' : semDado,
    },
    {
      section: 'tarefas', label: 'Tarefas abertas',
      value: canSee('tasks.assign') && tarefas ? String(openTasks) : '—',
      detail: !tarefas ? semDado : overdue > 0
        ? <span className="equipe-card-alert">{overdue} atrasada(s)</span>
        : 'Nenhuma atrasada',
    },
    {
      section: 'ponto', label: 'Pendências de ponto',
      value: (canSee('timeclock.corrections.approve') || canSee('schedules.configure')) && ponto ? String(pendingCorrections + pendingOffline) : '—',
      detail: ponto ? `${pendingCorrections} correção(ões) · ${pendingOffline} offline aguardando` : semDado,
    },
    {
      section: 'escalas', label: 'Turnos escalados',
      value: canSee('schedules.configure') && ponto ? String(scheduled) : '—',
      detail: ponto ? 'Folgas e trocas na seção Escalas' : semDado,
    },
    {
      section: 'comunicados', label: 'Comunicados',
      value: canSee('announcements.publish') && tarefas ? String(announcements) : '—',
      detail: tarefas ? 'Publicados para a equipe' : semDado,
    },
    {
      section: 'comissoes', label: 'Comissões líquidas',
      value: netCommissions === null || !canSee('reports.financial.view') ? '—' : money(netCommissions),
      detail: !canSee('reports.financial.view')
        ? 'Sem permissão financeira'
        : netCommissions === null
        ? 'Sem resumo do período'
        : periodLabel ? `Período: ${periodLabel}` : 'Resumo do período informado',
    },
  ]
  return (
    <div className="equipe-cards">
      {cards.map((card) => (
        <button key={card.section} type="button" className="equipe-card" onClick={() => go(card.section)}>
          <span>{card.label}</span>
          <strong>{card.value}</strong>
          <small>{card.detail}</small>
        </button>
      ))}
    </div>
  )
}

function Funcionarios({ data, names, actions, tenantSlug }: { data: EquipeAppData; names: Names; actions: EquipeActions; tenantSlug?: string }) {
  const employees = data.team?.employees ?? []
  const roles = data.team?.roles ?? []
  const canManage = actions.canDo('employees.manage')
  const [editingId, setEditingId] = useState<string | null>(null)
  const [name, setName] = useState('')
  const [email, setEmail] = useState('')
  const [roleId, setRoleId] = useState('')
  const [shiftStart, setShiftStart] = useState('17:00')
  const [shiftEnd, setShiftEnd] = useState('23:00')
  const [dailyHours, setDailyHours] = useState('6')
  const [weeklyHours, setWeeklyHours] = useState('36')
  const [breakMinutes, setBreakMinutes] = useState('30')
  const [daysOfWeek, setDaysOfWeek] = useState<number[]>([1, 2, 3, 4, 5])
  // Token de convite devolvido uma única vez pelo servidor: sem mostrar
  // aqui, o gestor não tinha como repassar e o funcionário nunca ativava.
  const [invite, setInvite] = useState<{ employeeName: string; token: string; expiresAt: string } | null>(null)

  const resetForm = () => {
    setEditingId(null)
    setName('')
    setEmail('')
    setRoleId('')
  }

  const startEdit = (employee: (typeof employees)[number]) => {
    setEditingId(employee.id)
    setName(employee.name)
    setEmail(employee.email)
    setRoleId(employee.roleId)
    setShiftStart(employee.schedule.shiftStart)
    setShiftEnd(employee.schedule.shiftEnd)
    setDailyHours(String(employee.schedule.dailyHours))
    setWeeklyHours(String(employee.schedule.weeklyHours))
    setBreakMinutes(String(employee.schedule.breakMinutes))
    setDaysOfWeek([...employee.schedule.daysOfWeek])
  }

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    const daily = Number(dailyHours)
    const weekly = Number(weeklyHours)
    const breakMin = Number(breakMinutes)
    if (name.trim().length < 2 || !email.trim() || !roleId) {
      actions.showError('Preencha nome, e-mail e cargo do funcionário.')
      return
    }
    if (daysOfWeek.length === 0) {
      actions.showError('Selecione pelo menos um dia de trabalho.')
      return
    }
    if (!(daily > 0) || !(weekly > 0) || !(breakMin >= 0)) {
      actions.showError('Carga diária/semanal precisa ser maior que zero e o intervalo não pode ser negativo.')
      return
    }
    const input = {
      name: name.trim(),
      email: email.trim(),
      roleId,
      schedule: {
        dailyHours: daily, weeklyHours: weekly, shiftStart, shiftEnd,
        breakMinutes: breakMin, daysOfWeek: [...daysOfWeek].sort((a, b) => a - b),
      },
    }
    const captureInvite = (result: unknown) => {
      const body = result as { invite?: { inviteToken?: unknown; inviteExpiresAt?: unknown } | null }
      if (typeof body?.invite?.inviteToken === 'string') {
        setInvite({
          employeeName: input.name,
          token: body.invite.inviteToken,
          expiresAt: typeof body.invite.inviteExpiresAt === 'string' ? body.invite.inviteExpiresAt : '',
        })
      }
    }
    const ok = editingId
      ? await actions.run(`employee-update-${editingId}`,
        () => actions.api.updateEmployee(editingId, input),
        `Funcionário ${input.name} atualizado.`)
      : await actions.run('employee-create',
        () => actions.api.createEmployee(input),
        `Funcionário ${input.name} criado como convidado. Repasse o código de convite abaixo só para ele: o acesso abre após o aceite e a definição de senha.`,
        captureInvite)
    if (ok) resetForm()
  }

  return (
    <>
      {canManage && (
        <Panel
          title={editingId ? 'Editar funcionário' : 'Novo funcionário'}
          subtitle="Nasce como convidado, sem senha: o acesso só abre após o aceite do convite. Cargo define as permissões."
        >
          {roles.length === 0
            ? <p className="equipe-note">Nenhum cargo carregado ainda — sem cargo não dá para cadastrar funcionário. Recarregue a tela quando os dados da equipe estiverem disponíveis.</p>
            : (
              <form className="equipe-form" onSubmit={(event) => void submit(event)}>
                <label>Nome
                  <input value={name} onChange={(e) => setName(e.target.value)} required minLength={2} maxLength={80} autoComplete="off" />
                </label>
                <label>E-mail
                  <input type="email" value={email} onChange={(e) => setEmail(e.target.value)} required maxLength={254} autoComplete="off" />
                </label>
                <label>Cargo
                  <select value={roleId} onChange={(e) => setRoleId(e.target.value)} required>
                    <option value="">Selecione o cargo</option>
                    {roles
                      .filter((role) => !role.isOwner || !actions.actor || actions.actor.role.isOwner)
                      .map((role) => <option key={role.id} value={role.id}>{role.name}</option>)}
                  </select>
                </label>
                <label>Início do turno
                  <input type="time" value={shiftStart} onChange={(e) => setShiftStart(e.target.value)} required />
                </label>
                <label>Fim do turno
                  <input type="time" value={shiftEnd} onChange={(e) => setShiftEnd(e.target.value)} required />
                </label>
                <label>Carga diária (h)
                  <input type="number" min="0.5" max="16" step="0.5" value={dailyHours} onChange={(e) => setDailyHours(e.target.value)} required />
                </label>
                <label>Carga semanal (h)
                  <input type="number" min="1" max="60" step="1" value={weeklyHours} onChange={(e) => setWeeklyHours(e.target.value)} required />
                </label>
                <label>Intervalo (min)
                  <input type="number" min="0" max="720" step="5" value={breakMinutes} onChange={(e) => setBreakMinutes(e.target.value)} required />
                </label>
                <fieldset className="equipe-form-wide">
                  <legend>Dias de trabalho</legend>
                  <div className="equipe-checks">
                    {WEEKDAYS.map((label, day) => (
                      <label key={label} className="equipe-check">
                        <input
                          type="checkbox"
                          checked={daysOfWeek.includes(day)}
                          onChange={(e) => setDaysOfWeek((current) => e.target.checked
                            ? [...current, day]
                            : current.filter((d) => d !== day))}
                        /> {label}
                      </label>
                    ))}
                  </div>
                </fieldset>
                <div className="equipe-form-actions">
                  <SubmitButton actions={actions} actionKey={editingId ? `employee-update-${editingId}` : 'employee-create'} label={editingId ? 'Salvar alterações' : 'Criar funcionário'} />
                  {editingId && (
                    <button type="button" className="equipe-action-button" disabled={actions.busyKey !== null} onClick={resetForm}>
                      Cancelar edição
                    </button>
                  )}
                </div>
              </form>
            )}
        </Panel>
      )}
      {invite && (
        <Panel
          title={`Convite de ${invite.employeeName}`}
          subtitle="Link de uso único, mostrado uma só vez. Repasse só para o funcionário, por canal privado; quem tiver o link define a senha da conta."
        >
          <div className="equipe-form">
            <label className="equipe-form-wide">Link de convite (acesso do funcionário)
              <input
                value={buildEquipeInviteLink(
                  typeof window === 'undefined' ? '' : window.location.origin,
                  tenantSlug, invite.token)}
                readOnly autoComplete="off" onFocus={(e) => e.target.select()} />
            </label>
            <label className="equipe-form-wide">Código do convite (alternativa ao link)
              <input value={invite.token} readOnly autoComplete="off" onFocus={(e) => e.target.select()} />
            </label>
          </div>
          <p className="equipe-note">
            {invite.expiresAt ? `Expira em ${dateTime(invite.expiresAt)}. ` : ''}
            Se perder o código, use “Reemitir convite” na linha do funcionário — o código anterior deixa de valer.
          </p>
          <div className="equipe-form-actions">
            <button type="button" className="equipe-action-button" onClick={() => setInvite(null)}>
              Já repassei, ocultar código
            </button>
          </div>
        </Panel>
      )}
      {employees.length === 0
        ? <Empty title="Nenhum funcionário cadastrado">Convide a equipe para cada pessoa ter acesso próprio, com cargo e permissões definidos pelo gestor.</Empty>
        : (
          <Panel title="Funcionários" subtitle="Conta individual por pessoa. Desligar revoga o acesso e as sessões na hora.">
            <div className="equipe-table-wrap">
              <table className="equipe-table">
                <thead>
                  <tr><th scope="col">Funcionário</th><th scope="col">Cargo</th><th scope="col">Status</th><th scope="col">Turno</th><th scope="col">Carga</th>{canManage && <th scope="col">Ações</th>}</tr>
                </thead>
                <tbody>
                  {employees.map((employee) => {
                    const status = EMPLOYEE_STATUS[employee.status]
                    return (
                      <tr key={employee.id}>
                        <td>
                          <span className="equipe-cell-main">
                            <strong>{employee.name}</strong>
                            <small>{employee.email}</small>
                          </span>
                        </td>
                        <td>{names.role(employee.roleId)}</td>
                        <td><Badge tone={status.tone}>{status.label}</Badge></td>
                        <td>
                          {employee.schedule.shiftStart} às {employee.schedule.shiftEnd}
                          <span className="equipe-cell-main">
                            <small>{employee.schedule.daysOfWeek.map((d) => WEEKDAYS[d] ?? d).join(' · ')}</small>
                          </span>
                        </td>
                        <td>{employee.schedule.dailyHours}h/dia · {employee.schedule.weeklyHours}h/semana</td>
                        {canManage && (
                          <td>
                            <div className="equipe-row-actions">
                              {actions.actor?.employeeId !== employee.id
                                && !(roles.find((role) => role.id === employee.roleId)?.isOwner
                                  && actions.actor && !actions.actor.role.isOwner) && (
                                <ActionButton actions={actions} actionKey={`employee-edit-${employee.id}`} label="Editar" ariaLabel={`Editar ${employee.name}`} onClick={() => startEdit(employee)} />
                              )}
                              {employee.status === 'invited' && (
                                <ActionButton
                                  actions={actions}
                                  actionKey={`employee-invite-${employee.id}`}
                                  label="Reemitir convite"
                                  ariaLabel={`Reemitir convite de ${employee.name}`}
                                  onClick={() => void actions.run(`employee-invite-${employee.id}`,
                                    () => actions.api.issueEmployeeInvite(employee.id),
                                    `Novo convite de ${employee.name} emitido; o anterior deixou de valer.`,
                                    (result) => {
                                      const body = result as { invite?: { inviteToken?: unknown; inviteExpiresAt?: unknown } | null }
                                      if (typeof body?.invite?.inviteToken === 'string') {
                                        setInvite({
                                          employeeName: employee.name,
                                          token: body.invite.inviteToken,
                                          expiresAt: typeof body.invite.inviteExpiresAt === 'string' ? body.invite.inviteExpiresAt : '',
                                        })
                                      }
                                    })}
                                />
                              )}
                              {employee.status !== 'inactive' && (
                                <ActionButton
                                  actions={actions}
                                  actionKey={`employee-deactivate-${employee.id}`}
                                  label="Desativar"
                                  ariaLabel={`Desativar ${employee.name}`}
                                  danger
                                  onClick={() => {
                                    if (!window.confirm(`Desativar ${employee.name}? O acesso e as sessões são revogados na hora.`)) return
                                    void actions.run(`employee-deactivate-${employee.id}`,
                                      () => actions.api.deactivateEmployee(employee.id),
                                      `${employee.name} desativado; acesso revogado.`)
                                  }}
                                />
                              )}
                              {employee.status === 'inactive' && (
                                <ActionButton
                                  actions={actions}
                                  actionKey={`employee-reactivate-${employee.id}`}
                                  label="Reativar"
                                  ariaLabel={`Reativar ${employee.name}`}
                                  onClick={() => void actions.run(`employee-reactivate-${employee.id}`,
                                    () => actions.api.reactivateEmployee(employee.id),
                                    `${employee.name} reativado.`)}
                                />
                              )}
                              {employee.status === 'active' && (
                                <ActionButton
                                  actions={actions}
                                  actionKey={`employee-revoke-${employee.id}`}
                                  label="Revogar sessões"
                                  ariaLabel={`Revogar sessões de ${employee.name}`}
                                  onClick={() => void actions.run(`employee-revoke-${employee.id}`,
                                    () => actions.api.revokeEmployeeSessions(employee.id),
                                    `Sessões de ${employee.name} revogadas; será preciso entrar de novo.`)}
                                />
                              )}
                            </div>
                          </td>
                        )}
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
          </Panel>
        )}
    </>
  )
}

function Cargos({ data, actions }: { data: EquipeAppData; actions: EquipeActions }) {
  const roles = data.team?.roles ?? []
  const canManage = actions.canDo('roles.manage')
  const [editingId, setEditingId] = useState<string | null>(null)
  const [name, setName] = useState('')
  const [permissions, setPermissions] = useState<PermissionKey[]>([])
  const permissionByKey = new Map(PERMISSIONS.map((p) => [p.key, p]))
  const categories: PermissionCategory[] = ['operacional', 'financeiro', 'administrativo']

  const resetForm = () => {
    setEditingId(null)
    setName('')
    setPermissions([])
  }

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    if (name.trim().length < 2) {
      actions.showError('Dê um nome ao cargo (pelo menos 2 caracteres).')
      return
    }
    const input = { name: name.trim(), permissions }
    const ok = editingId
      ? await actions.run(`role-update-${editingId}`,
        () => actions.api.updateRole(editingId, input),
        `Cargo ${input.name} atualizado. Sessões de quem tem este cargo são revogadas para a permissão nova valer.`)
      : await actions.run('role-create',
        () => actions.api.createRole(input),
        `Cargo ${input.name} criado com ${permissions.length} permissão(ões).`)
    if (ok) resetForm()
  }

  return (
    <>
      <p className="equipe-note">
        Negação por padrão: permissão que não está listada no cargo é negada.
        Financeiro nunca vem por padrão — garçom vê o valor da comanda que atende,
        nunca o faturamento geral. Cargo de sistema não é editável; crie um
        personalizado a partir das permissões que a função precisa.
      </p>
      {canManage && (
        <Panel
          title={editingId ? 'Editar cargo personalizado' : 'Novo cargo personalizado'}
          subtitle="Marque só o que a função precisa. Sem marcação, o cargo não acessa nada além do próprio portal."
        >
          <form className="equipe-form" onSubmit={(event) => void submit(event)}>
            <label className="equipe-form-wide">Nome do cargo
              <input value={name} onChange={(e) => setName(e.target.value)} required minLength={2} maxLength={80} autoComplete="off" />
            </label>
            {categories.map((category) => (
              <fieldset key={category} className="equipe-form-wide">
                <legend>{CATEGORY_LABEL[category]}{category === 'financeiro' ? ' — conceda com cuidado' : ''}</legend>
                <div className="equipe-checks">
                  {PERMISSIONS.filter((p) => p.category === category).map((permission) => (
                    <label key={permission.key} className="equipe-check">
                      <input
                        type="checkbox"
                        checked={permissions.includes(permission.key)}
                        onChange={(e) => setPermissions((current) => e.target.checked
                          ? [...current, permission.key]
                          : current.filter((key) => key !== permission.key))}
                      /> {permission.name}
                    </label>
                  ))}
                </div>
              </fieldset>
            ))}
            <div className="equipe-form-actions">
              <SubmitButton actions={actions} actionKey={editingId ? `role-update-${editingId}` : 'role-create'} label={editingId ? 'Salvar cargo' : 'Criar cargo'} />
              {editingId && (
                <button type="button" className="equipe-action-button" disabled={actions.busyKey !== null} onClick={resetForm}>
                  Cancelar edição
                </button>
              )}
            </div>
          </form>
        </Panel>
      )}
      {roles.length === 0
        ? <Empty title="Nenhum cargo carregado">Cargos de sistema e personalizados aparecem aqui com as permissões de cada um.</Empty>
        : (
          <div className="equipe-roles">
            {roles.map((role) => (
              <article key={role.id} className="equipe-role">
                <div className="equipe-role-head">
                  <strong>{role.name}</strong>
                  {role.isOwner && <Badge tone="info">Proprietário</Badge>}
                  <Badge>{role.system ? 'Sistema' : 'Personalizado'}</Badge>
                  <span className="equipe-spacer" />
                  <small>{role.permissions.length} permissão(ões)</small>
                </div>
                {role.permissions.length === 0 && (
                  <span className="equipe-no-perm">Sem permissões: este cargo não acessa nada além do próprio portal.</span>
                )}
                {categories.map((category) => {
                  const granted = role.permissions
                    .map((key) => permissionByKey.get(key))
                    .filter((p): p is (typeof PERMISSIONS)[number] => p !== undefined && p.category === category)
                  if (granted.length === 0) return null
                  return (
                    <div key={category} className="equipe-perm-group">
                      <span>{CATEGORY_LABEL[category]}</span>
                      <div className="equipe-chips">
                        {granted.map((permission) => (
                          <span key={permission.key} className={`equipe-chip ${category}`}>{permission.name}</span>
                        ))}
                      </div>
                    </div>
                  )
                })}
                {canManage && !role.system && (
                  <div className="equipe-row-actions">
                    <ActionButton
                      actions={actions}
                      actionKey={`role-edit-${role.id}`}
                      label="Editar"
                      ariaLabel={`Editar cargo ${role.name}`}
                      onClick={() => {
                        setEditingId(role.id)
                        setName(role.name)
                        setPermissions([...role.permissions])
                      }}
                    />
                    <ActionButton
                      actions={actions}
                      actionKey={`role-delete-${role.id}`}
                      label="Excluir"
                      ariaLabel={`Excluir cargo ${role.name}`}
                      danger
                      onClick={() => {
                        if (!window.confirm(`Excluir o cargo ${role.name}? Se houver funcionário nele, o servidor recusa.`)) return
                        void actions.run(`role-delete-${role.id}`,
                          () => actions.api.deleteRole(role.id),
                          `Cargo ${role.name} excluído.`)
                      }}
                    />
                  </div>
                )}
              </article>
            ))}
          </div>
        )}
    </>
  )
}

function Ponto({ data, names, actions }: { data: EquipeAppData; names: Names; actions: EquipeActions }) {
  const ponto = data.ponto
  const entries = [...(ponto?.entries ?? [])]
    .sort((a, b) => effectiveEntryAt(b).localeCompare(effectiveEntryAt(a)))
  const corrections = [...(ponto?.corrections ?? [])]
    .sort((a, b) => b.requestedAt.localeCompare(a.requestedAt))
  const pendingCorrections = corrections.filter((c) => c.status === 'pending')
  const pendingOffline = entries.filter((e) => e.status === 'pending_offline')
  const employeeIdsWithEntries = [...new Set(entries.map((e) => e.employeeId))]
  const canApprove = actions.canDo('timeclock.corrections.approve')
  const [kind, setKind] = useState<TimeEntryKind>('clock_in')
  const [correctionEntryId, setCorrectionEntryId] = useState('')
  const [proposedAt, setProposedAt] = useState('')
  const [reason, setReason] = useState('')

  const register = async (event: FormEvent) => {
    event.preventDefault()
    await actions.run('ponto-register',
      () => actions.api.recordTimeEntry({
        kind,
        clientAt: new Date().toISOString(),
        source: 'online',
        idempotencyKey: idempotencyKey(),
      }),
      `Ponto registrado: ${ENTRY_KIND[kind].toLowerCase()}, com o horário do servidor.`)
  }

  const requestCorrection = async (event: FormEvent) => {
    event.preventDefault()
    const proposedIso = localDateTimeToIso(proposedAt)
    if (!correctionEntryId || !proposedIso || reason.trim().length < 3) {
      actions.showError('Escolha o registro, o horário proposto e explique o motivo (pelo menos 3 caracteres).')
      return
    }
    const ok = await actions.run('ponto-correction-request',
      () => actions.api.requestTimeCorrection({
        entryId: correctionEntryId, proposedAt: proposedIso, reason: reason.trim(),
      }),
      'Correção solicitada. Ela só vale depois da decisão do gestor; o registro original é preservado.')
    if (ok) {
      setCorrectionEntryId('')
      setProposedAt('')
      setReason('')
    }
  }

  return (
    <>
      <div className="equipe-alert" role="note">
        <TriangleAlert size={16} />
        <span><strong>Aviso:</strong> {PONTO_OPERACIONAL_AVISO} Serve para organizar
          a jornada da equipe dentro do Brubar; não apresente como conformidade
          trabalhista oficial.</span>
      </div>
      <Panel
        title="Registrar meu ponto"
        subtitle="Registro individual, com o horário do servidor. Só o próprio funcionário registra o seu ponto — gestor não registra por outra pessoa."
      >
        <form className="equipe-form" onSubmit={(event) => void register(event)}>
          <label>Tipo de registro
            <select value={kind} onChange={(e) => setKind(e.target.value as TimeEntryKind)}>
              {(Object.keys(ENTRY_KIND) as TimeEntryKind[]).map((value) => (
                <option key={value} value={value}>{ENTRY_KIND[value]}</option>
              ))}
            </select>
          </label>
          <div className="equipe-form-actions">
            <SubmitButton actions={actions} actionKey="ponto-register" label="Registrar ponto agora" />
          </div>
        </form>
      </Panel>
      {entries.length > 0 && (
        <Panel
          title="Solicitar correção de ponto"
          subtitle="A correção aprovada preserva o registro original; nada é apagado."
        >
          <form className="equipe-form" onSubmit={(event) => void requestCorrection(event)}>
            <label>Registro
              <select value={correctionEntryId} onChange={(e) => setCorrectionEntryId(e.target.value)} required>
                <option value="">Selecione o registro</option>
                {entries
                  .filter((entry) => !actions.actor || entry.employeeId === actions.actor.employeeId)
                  .map((entry) => (
                  <option key={entry.id} value={entry.id}>
                    {names.employee(entry.employeeId)} · {ENTRY_KIND[entry.kind]} · {dateTime(effectiveEntryAt(entry))}
                  </option>
                ))}
              </select>
            </label>
            <label>Horário proposto
              <input type="datetime-local" value={proposedAt} onChange={(e) => setProposedAt(e.target.value)} required />
            </label>
            <label className="equipe-form-wide">Motivo
              <input value={reason} onChange={(e) => setReason(e.target.value)} required minLength={3} maxLength={300} autoComplete="off" />
            </label>
            <div className="equipe-form-actions">
              <SubmitButton actions={actions} actionKey="ponto-correction-request" label="Solicitar correção" />
            </div>
          </form>
        </Panel>
      )}
      {entries.length === 0 && corrections.length === 0
        ? <Empty title="Nenhum registro de ponto">Entradas, intervalos e saídas registrados pela equipe aparecem aqui, com o horário do servidor.</Empty>
        : (
          <>
            {employeeIdsWithEntries.length > 0 && (
              <Panel title="Minutos confirmados registrados" subtitle="Só registros confirmados entram; ponto offline pendente fica fora até o gestor confirmar.">
                <div className="equipe-table-wrap">
                  <table className="equipe-table">
                    <thead><tr><th scope="col">Funcionário</th><th scope="col" className="equipe-num">Tempo confirmado</th></tr></thead>
                    <tbody>
                      {employeeIdsWithEntries.map((employeeId) => (
                        <tr key={employeeId}>
                          <td>{names.employee(employeeId)}</td>
                          <td className="equipe-num">{ponto ? minutesLabel(workedMinutes(ponto, employeeId)) : '—'}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </Panel>
            )}
            {pendingCorrections.length > 0 && (
              <Panel title="Correções aguardando decisão" subtitle="A correção aprovada preserva o registro original; nada é apagado.">
                <ul className="equipe-list">
                  {pendingCorrections.map((correction) => (
                    <li key={correction.id}>
                      <div className="equipe-list-head">
                        <strong>{names.employee(correction.employeeId)}</strong>
                        <Badge tone="warn">Pendente</Badge>
                        <span className="equipe-spacer" />
                        <small>Solicitada em {dateTime(correction.requestedAt)}</small>
                      </div>
                      <p>Horário proposto: {dateTime(correction.proposedAt)} · Motivo: {correction.reason}</p>
                      {canApprove && (
                        <div className="equipe-row-actions">
                          <ActionButton
                            actions={actions}
                            actionKey={`correction-approve-${correction.id}`}
                            label="Aprovar correção"
                            ariaLabel={`Aprovar correção de ${names.employee(correction.employeeId)}`}
                            onClick={() => void actions.run(`correction-approve-${correction.id}`,
                              () => actions.api.decideTimeCorrection(correction.id, true),
                              'Correção aprovada; registro original preservado.')}
                          />
                          <ActionButton
                            actions={actions}
                            actionKey={`correction-reject-${correction.id}`}
                            label="Rejeitar"
                            ariaLabel={`Rejeitar correção de ${names.employee(correction.employeeId)}`}
                            danger
                            onClick={() => void actions.run(`correction-reject-${correction.id}`,
                              () => actions.api.decideTimeCorrection(correction.id, false),
                              'Correção rejeitada; o registro original continua valendo.')}
                          />
                        </div>
                      )}
                    </li>
                  ))}
                </ul>
              </Panel>
            )}
            {pendingOffline.length > 0 && (
              <Panel title="Pontos offline aguardando confirmação" subtitle="Registro offline nunca se confirma sozinho: o gestor confirma ou rejeita.">
                <ul className="equipe-list">
                  {pendingOffline.map((entry) => (
                    <li key={entry.id}>
                      <div className="equipe-list-head">
                        <strong>{names.employee(entry.employeeId)}</strong>
                        <Badge tone="warn">Offline pendente</Badge>
                        <span className="equipe-spacer" />
                        <small>{ENTRY_KIND[entry.kind]} · {dateTime(effectiveEntryAt(entry))}</small>
                      </div>
                      {canApprove && (
                        <div className="equipe-row-actions">
                          <ActionButton
                            actions={actions}
                            actionKey={`offline-confirm-${entry.id}`}
                            label="Confirmar ponto offline"
                            ariaLabel={`Confirmar ponto offline de ${names.employee(entry.employeeId)}`}
                            onClick={() => void actions.run(`offline-confirm-${entry.id}`,
                              () => actions.api.confirmOfflineEntry(entry.id),
                              'Ponto offline confirmado.')}
                          />
                          <ActionButton
                            actions={actions}
                            actionKey={`offline-reject-${entry.id}`}
                            label="Rejeitar"
                            ariaLabel={`Rejeitar ponto offline de ${names.employee(entry.employeeId)}`}
                            danger
                            onClick={() => void actions.run(`offline-reject-${entry.id}`,
                              () => actions.api.rejectOfflineEntry(entry.id),
                              'Ponto offline rejeitado.')}
                          />
                        </div>
                      )}
                    </li>
                  ))}
                </ul>
              </Panel>
            )}
            <Panel title="Registros" subtitle="Horário do servidor manda; registro offline nasce pendente e nunca confirmado sozinho.">
              <div className="equipe-table-wrap">
                <table className="equipe-table">
                  <thead><tr><th scope="col">Funcionário</th><th scope="col">Tipo</th><th scope="col">Horário</th><th scope="col">Origem</th><th scope="col">Status</th></tr></thead>
                  <tbody>
                    {entries.map((entry) => (
                      <tr key={entry.id}>
                        <td>{names.employee(entry.employeeId)}</td>
                        <td>{ENTRY_KIND[entry.kind]}</td>
                        <td>
                          {dateTime(effectiveEntryAt(entry))}
                          {entry.correctedAt && (
                            <span className="equipe-cell-main"><small>corrigido; original preservado</small></span>
                          )}
                        </td>
                        <td>{entry.source === 'offline' ? 'Offline' : 'Online'}</td>
                        <td>
                          {entry.status === 'confirmed' && <Badge tone="ok">Confirmado</Badge>}
                          {entry.status === 'pending_offline' && <Badge tone="warn">Offline pendente</Badge>}
                          {entry.status === 'rejected' && <Badge tone="bad">Rejeitado</Badge>}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </Panel>
          </>
        )}
    </>
  )
}

function Escalas({ data, names, actions }: { data: EquipeAppData; names: Names; actions: EquipeActions }) {
  const shifts = [...(data.ponto?.shifts ?? [])]
    .sort((a, b) => `${a.date} ${a.start}`.localeCompare(`${b.date} ${b.start}`))
  const swaps = [...(data.ponto?.swaps ?? [])]
    .sort((a, b) => b.requestedAt.localeCompare(a.requestedAt))
  const employees = data.team?.employees ?? []
  const canConfigure = actions.canDo('schedules.configure')
  const [employeeId, setEmployeeId] = useState('')
  const [date, setDate] = useState('')
  const [start, setStart] = useState('17:00')
  const [end, setEnd] = useState('23:00')
  const [shiftKind, setShiftKind] = useState<'work' | 'day_off'>('work')
  const [note, setNote] = useState('')
  const [swapShiftId, setSwapShiftId] = useState('')
  const [swapTargetId, setSwapTargetId] = useState('')
  const [swapReason, setSwapReason] = useState('')
  const swapStatus: Record<string, { label: string; tone: string }> = {
    pending_target: { label: 'Aguardando o colega', tone: 'warn' },
    pending_manager: { label: 'Aguardando o gestor', tone: 'warn' },
    approved: { label: 'Aprovada', tone: 'ok' },
    rejected: { label: 'Rejeitada', tone: 'bad' },
    cancelled: { label: 'Cancelada', tone: 'bad' },
  }
  const scheduledWorkShifts = shifts.filter((s) => s.status === 'scheduled' && s.kind === 'work')

  const createShift = async (event: FormEvent) => {
    event.preventDefault()
    if (!employeeId || !date) {
      actions.showError('Escolha o funcionário e a data do turno.')
      return
    }
    const ok = await actions.run('shift-create',
      () => actions.api.createShift({
        employeeId, date, start, end, kind: shiftKind,
        ...(note.trim() ? { note: note.trim() } : {}),
      }),
      shiftKind === 'day_off'
        ? `Folga de ${names.employee(employeeId)} registrada em ${dateOnly(date)}.`
        : `Turno de ${names.employee(employeeId)} criado em ${dateOnly(date)}, ${start} às ${end}.`)
    if (ok) {
      setDate('')
      setNote('')
    }
  }

  const requestSwap = async (event: FormEvent) => {
    event.preventDefault()
    if (!swapShiftId || !swapTargetId || swapReason.trim().length < 3) {
      actions.showError('Escolha o turno, o colega e explique o motivo da troca (pelo menos 3 caracteres).')
      return
    }
    const ok = await actions.run('swap-request',
      () => actions.api.requestShiftSwap({
        shiftId: swapShiftId, targetId: swapTargetId, reason: swapReason.trim(),
      }),
      'Troca solicitada. Ela só vale com o aceite do colega e a aprovação do gestor.')
    if (ok) {
      setSwapShiftId('')
      setSwapTargetId('')
      setSwapReason('')
    }
  }

  return (
    <>
      {canConfigure && (
        <Panel
          title="Novo turno ou folga"
          subtitle="Conflito de horário e folga/trabalho no mesmo dia são barrados pelo servidor."
        >
          {employees.length === 0
            ? <p className="equipe-note">Nenhum funcionário carregado ainda — cadastre a equipe antes de montar a escala.</p>
            : (
              <form className="equipe-form" onSubmit={(event) => void createShift(event)}>
                <label>Funcionário
                  <select value={employeeId} onChange={(e) => setEmployeeId(e.target.value)} required>
                    <option value="">Selecione o funcionário</option>
                    {employees.map((employee) => (
                      <option key={employee.id} value={employee.id}>{employee.name}</option>
                    ))}
                  </select>
                </label>
                <label>Data
                  <input type="date" value={date} onChange={(e) => setDate(e.target.value)} required />
                </label>
                <label>Tipo
                  <select value={shiftKind} onChange={(e) => setShiftKind(e.target.value as 'work' | 'day_off')}>
                    <option value="work">Trabalho</option>
                    <option value="day_off">Folga</option>
                  </select>
                </label>
                <label>Início
                  <input type="time" value={start} onChange={(e) => setStart(e.target.value)} required />
                </label>
                <label>Fim
                  <input type="time" value={end} onChange={(e) => setEnd(e.target.value)} required />
                </label>
                <label>Observação
                  <input value={note} onChange={(e) => setNote(e.target.value)} maxLength={300} autoComplete="off" />
                </label>
                <div className="equipe-form-actions">
                  <SubmitButton actions={actions} actionKey="shift-create" label={shiftKind === 'day_off' ? 'Registrar folga' : 'Criar turno'} />
                </div>
              </form>
            )}
        </Panel>
      )}
      {scheduledWorkShifts.length > 0 && employees.length > 0 && (
        <Panel
          title="Solicitar troca de turno"
          subtitle="Troca só vale com aceite do colega e aprovação do gestor."
        >
          <form className="equipe-form" onSubmit={(event) => void requestSwap(event)}>
            <label>Meu turno
              <select value={swapShiftId} onChange={(e) => setSwapShiftId(e.target.value)} required>
                <option value="">Selecione o turno</option>
                {scheduledWorkShifts.map((shift) => (
                  <option key={shift.id} value={shift.id}>
                    {names.employee(shift.employeeId)} · {dateOnly(shift.date)} · {shift.start} às {shift.end}
                  </option>
                ))}
              </select>
            </label>
            <label>Colega
              <select value={swapTargetId} onChange={(e) => setSwapTargetId(e.target.value)} required>
                <option value="">Selecione o colega</option>
                {employees.map((employee) => (
                  <option key={employee.id} value={employee.id}>{employee.name}</option>
                ))}
              </select>
            </label>
            <label className="equipe-form-wide">Motivo
              <input value={swapReason} onChange={(e) => setSwapReason(e.target.value)} required minLength={3} maxLength={300} autoComplete="off" />
            </label>
            <div className="equipe-form-actions">
              <SubmitButton actions={actions} actionKey="swap-request" label="Solicitar troca" />
            </div>
          </form>
        </Panel>
      )}
      {shifts.length === 0 && swaps.length === 0
        ? <Empty title="Nenhuma escala montada">Turnos e folgas da equipe aparecem aqui. Conflito de horário e folga/trabalho no mesmo dia são barrados pelo sistema.</Empty>
        : (
          <>
            <Panel title="Turnos e folgas">
              {shifts.length === 0
                ? <p className="equipe-note">Nenhum turno escalado.</p>
                : (
                  <div className="equipe-table-wrap">
                    <table className="equipe-table">
                      <thead><tr><th scope="col">Data</th><th scope="col">Funcionário</th><th scope="col">Horário</th><th scope="col">Tipo</th><th scope="col">Status</th>{canConfigure && <th scope="col">Ações</th>}</tr></thead>
                      <tbody>
                        {shifts.map((shift) => (
                          <tr key={shift.id}>
                            <td>{dateOnly(shift.date)}</td>
                            <td>
                              {names.employee(shift.employeeId)}
                              {shift.note && <span className="equipe-cell-main"><small>{shift.note}</small></span>}
                            </td>
                            <td>{shift.kind === 'day_off' ? '—' : `${shift.start} às ${shift.end}`}</td>
                            <td>{shift.kind === 'day_off' ? <Badge>Folga</Badge> : <Badge tone="info">Trabalho</Badge>}</td>
                            <td>{shift.status === 'cancelled' ? <Badge tone="bad">Cancelado</Badge> : <Badge tone="ok">Escalado</Badge>}</td>
                            {canConfigure && (
                              <td>
                                {shift.status === 'scheduled' && (
                                  <ActionButton
                                    actions={actions}
                                    actionKey={`shift-cancel-${shift.id}`}
                                    label="Cancelar turno"
                                    ariaLabel={`Cancelar turno de ${names.employee(shift.employeeId)} em ${dateOnly(shift.date)}`}
                                    danger
                                    onClick={() => {
                                      if (!window.confirm(`Cancelar o turno de ${names.employee(shift.employeeId)} em ${dateOnly(shift.date)}?`)) return
                                      void actions.run(`shift-cancel-${shift.id}`,
                                        () => actions.api.cancelShift(shift.id),
                                        'Turno cancelado.')
                                    }}
                                  />
                                )}
                              </td>
                            )}
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
            </Panel>
            {swaps.length > 0 && (
              <Panel title="Trocas de turno" subtitle="Troca só vale com aceite do colega e aprovação do gestor.">
                <ul className="equipe-list">
                  {swaps.map((swap) => {
                    const status = swapStatus[swap.status] ?? { label: swap.status, tone: '' }
                    const isTarget = !actions.actor || actions.actor.employeeId === swap.targetId
                    return (
                      <li key={swap.id}>
                        <div className="equipe-list-head">
                          <strong>{names.employee(swap.requesterId)} → {names.employee(swap.targetId)}</strong>
                          <Badge tone={status.tone}>{status.label}</Badge>
                          <span className="equipe-spacer" />
                          <small>{dateTime(swap.requestedAt)}</small>
                        </div>
                        <p>Motivo: {swap.reason}</p>
                        <div className="equipe-row-actions">
                          {swap.status === 'pending_target' && isTarget && (
                            <>
                              <ActionButton
                                actions={actions}
                                actionKey={`swap-accept-${swap.id}`}
                                label="Aceitar troca"
                                ariaLabel={`Aceitar troca com ${names.employee(swap.requesterId)}`}
                                onClick={() => void actions.run(`swap-accept-${swap.id}`,
                                  () => actions.api.respondShiftSwap(swap.id, true),
                                  'Troca aceita; agora aguarda a aprovação do gestor.')}
                              />
                              <ActionButton
                                actions={actions}
                                actionKey={`swap-decline-${swap.id}`}
                                label="Recusar"
                                ariaLabel={`Recusar troca com ${names.employee(swap.requesterId)}`}
                                danger
                                onClick={() => void actions.run(`swap-decline-${swap.id}`,
                                  () => actions.api.respondShiftSwap(swap.id, false),
                                  'Troca recusada.')}
                              />
                            </>
                          )}
                          {swap.status === 'pending_manager' && canConfigure && (
                            <>
                              <ActionButton
                                actions={actions}
                                actionKey={`swap-approve-${swap.id}`}
                                label="Aprovar troca"
                                ariaLabel={`Aprovar troca entre ${names.employee(swap.requesterId)} e ${names.employee(swap.targetId)}`}
                                onClick={() => void actions.run(`swap-approve-${swap.id}`,
                                  () => actions.api.decideShiftSwap(swap.id, true),
                                  'Troca aprovada e aplicada à escala.')}
                              />
                              <ActionButton
                                actions={actions}
                                actionKey={`swap-reject-${swap.id}`}
                                label="Rejeitar"
                                ariaLabel={`Rejeitar troca entre ${names.employee(swap.requesterId)} e ${names.employee(swap.targetId)}`}
                                danger
                                onClick={() => void actions.run(`swap-reject-${swap.id}`,
                                  () => actions.api.decideShiftSwap(swap.id, false),
                                  'Troca rejeitada; a escala continua como estava.')}
                              />
                            </>
                          )}
                        </div>
                      </li>
                    )
                  })}
                </ul>
              </Panel>
            )}
          </>
        )}
    </>
  )
}

function Tarefas({ data, names, now, actions }: { data: EquipeAppData; names: Names; now: string; actions: EquipeActions }) {
  const tasks = [...(data.tarefas?.tasks ?? [])].sort((a, b) => a.dueAt.localeCompare(b.dueAt))
  const employees = data.team?.employees ?? []
  const roles = data.team?.roles ?? []
  const canAssign = actions.canDo('tasks.assign')
  const [title, setTitle] = useState('')
  const [description, setDescription] = useState('')
  const [assigneeType, setAssigneeType] = useState<'employee' | 'role'>('employee')
  const [assigneeId, setAssigneeId] = useState('')
  const [priority, setPriority] = useState<TaskPriority>('normal')
  const [dueAt, setDueAt] = useState('')
  const [requiresConfirmation, setRequiresConfirmation] = useState(false)
  const [rejectingId, setRejectingId] = useState<string | null>(null)
  const [rejectNote, setRejectNote] = useState('')

  const create = async (event: FormEvent) => {
    event.preventDefault()
    const dueIso = localDateTimeToIso(dueAt)
    if (!title.trim() || !assigneeId || !dueIso) {
      actions.showError('Preencha título, responsável e prazo da tarefa.')
      return
    }
    const ok = await actions.run('task-create',
      () => actions.api.createTask({
        title: title.trim(),
        ...(description.trim() ? { description: description.trim() } : {}),
        assignee: { type: assigneeType, id: assigneeId },
        priority,
        dueAt: dueIso,
        requiresConfirmation,
      }),
      `Tarefa “${title.trim()}” distribuída.`)
    if (ok) {
      setTitle('')
      setDescription('')
      setAssigneeId('')
      setDueAt('')
      setRequiresConfirmation(false)
    }
  }

  const reject = async (taskId: string) => {
    if (!rejectNote.trim()) {
      actions.showError('Explique por que a tarefa está sendo devolvida.')
      return
    }
    const ok = await actions.run(`task-reject-${taskId}`,
      () => actions.api.rejectTask(taskId, rejectNote.trim()),
      'Tarefa devolvida para quem executou, com o motivo registrado.')
    if (ok) {
      setRejectingId(null)
      setRejectNote('')
    }
  }

  return (
    <>
      {canAssign && (
        <Panel
          title="Nova tarefa"
          subtitle="Para uma pessoa ou para um cargo inteiro. Com confirmação, o gestor valida a conclusão."
        >
          {employees.length === 0 && roles.length === 0
            ? <p className="equipe-note">Nenhum funcionário ou cargo carregado ainda — sem responsável não dá para distribuir tarefa.</p>
            : (
              <form className="equipe-form" onSubmit={(event) => void create(event)}>
                <label className="equipe-form-wide">Título
                  <input value={title} onChange={(e) => setTitle(e.target.value)} required maxLength={200} autoComplete="off" />
                </label>
                <label className="equipe-form-wide">Descrição
                  <textarea value={description} onChange={(e) => setDescription(e.target.value)} maxLength={2000} rows={2} />
                </label>
                <label>Responsável é
                  <select
                    value={assigneeType}
                    onChange={(e) => {
                      setAssigneeType(e.target.value as 'employee' | 'role')
                      setAssigneeId('')
                    }}
                  >
                    <option value="employee">Um funcionário</option>
                    <option value="role">Um cargo</option>
                  </select>
                </label>
                <label>{assigneeType === 'employee' ? 'Funcionário' : 'Cargo'}
                  <select value={assigneeId} onChange={(e) => setAssigneeId(e.target.value)} required>
                    <option value="">Selecione</option>
                    {assigneeType === 'employee'
                      ? employees.map((employee) => (
                        <option key={employee.id} value={employee.id}>{employee.name}</option>
                      ))
                      : roles.map((role) => (
                        <option key={role.id} value={role.id}>{role.name}</option>
                      ))}
                  </select>
                </label>
                <label>Prioridade
                  <select value={priority} onChange={(e) => setPriority(e.target.value as TaskPriority)}>
                    {(Object.keys(TASK_PRIORITY) as TaskPriority[]).map((value) => (
                      <option key={value} value={value}>{TASK_PRIORITY[value]}</option>
                    ))}
                  </select>
                </label>
                <label>Prazo
                  <input type="datetime-local" value={dueAt} onChange={(e) => setDueAt(e.target.value)} required />
                </label>
                <label className="equipe-check equipe-form-wide">
                  <input
                    type="checkbox"
                    checked={requiresConfirmation}
                    onChange={(e) => setRequiresConfirmation(e.target.checked)}
                  /> Exigir confirmação do gestor ao concluir
                </label>
                <div className="equipe-form-actions">
                  <SubmitButton actions={actions} actionKey="task-create" label="Distribuir tarefa" />
                </div>
              </form>
            )}
        </Panel>
      )}
      {tasks.length === 0
        ? <Empty title="Nenhuma tarefa distribuída">Tarefas do salão, da cozinha e do fechamento aparecem aqui, com responsável, prazo e confirmação do gestor quando exigida.</Empty>
        : (
          <Panel title="Tarefas da equipe" subtitle="Só quem recebeu a tarefa conclui; quem confirma nunca é quem concluiu.">
            <ul className="equipe-list">
              {tasks.map((task) => {
                const status = TASK_STATUS[task.status]
                const overdue = isTaskOverdue(task, now)
                const assignee = task.assignee.type === 'employee'
                  ? names.employee(task.assignee.id)
                  : `Cargo: ${names.role(task.assignee.id)}`
                const open = task.status === 'pending' || task.status === 'in_progress'
                return (
                  <li key={task.id}>
                    <div className="equipe-list-head">
                      <strong>{task.title}</strong>
                      <Badge tone={status.tone}>{status.label}</Badge>
                      {overdue && <Badge tone="bad">Atrasada</Badge>}
                      <Badge>Prioridade {TASK_PRIORITY[task.priority].toLowerCase()}</Badge>
                      <span className="equipe-spacer" />
                      <small>Prazo: {dateTime(task.dueAt)}</small>
                    </div>
                    {task.description && <p>{task.description}</p>}
                    <small>
                      Responsável: {assignee}
                      {task.requiresConfirmation ? ' · exige confirmação do gestor' : ''}
                      {task.completedBy ? ` · concluída por ${names.employee(task.completedBy)}` : ''}
                      {task.rejectionNote ? ` · devolvida: ${task.rejectionNote}` : ''}
                    </small>
                    <div className="equipe-row-actions">
                      {task.status === 'pending' && (
                        <ActionButton
                          actions={actions}
                          actionKey={`task-start-${task.id}`}
                          label="Iniciar tarefa"
                          ariaLabel={`Iniciar tarefa ${task.title}`}
                          onClick={() => void actions.run(`task-start-${task.id}`,
                            () => actions.api.startTask(task.id),
                            `Tarefa “${task.title}” iniciada.`)}
                        />
                      )}
                      {open && (
                        <ActionButton
                          actions={actions}
                          actionKey={`task-complete-${task.id}`}
                          label="Concluir tarefa"
                          ariaLabel={`Concluir tarefa ${task.title}`}
                          onClick={() => void actions.run(`task-complete-${task.id}`,
                            () => actions.api.completeTask(task.id),
                            task.requiresConfirmation
                              ? `Tarefa “${task.title}” concluída e aguardando confirmação do gestor.`
                              : `Tarefa “${task.title}” concluída.`)}
                        />
                      )}
                      {task.status === 'awaiting_confirmation' && canAssign && (
                        <>
                          <ActionButton
                            actions={actions}
                            actionKey={`task-confirm-${task.id}`}
                            label="Confirmar conclusão"
                            ariaLabel={`Confirmar conclusão de ${task.title}`}
                            onClick={() => void actions.run(`task-confirm-${task.id}`,
                              () => actions.api.confirmTask(task.id),
                              `Conclusão de “${task.title}” confirmada.`)}
                          />
                          <ActionButton
                            actions={actions}
                            actionKey={`task-reject-open-${task.id}`}
                            label="Devolver"
                            ariaLabel={`Devolver tarefa ${task.title}`}
                            danger
                            onClick={() => {
                              setRejectingId(task.id)
                              setRejectNote('')
                            }}
                          />
                        </>
                      )}
                      {(open || task.status === 'awaiting_confirmation') && canAssign && (
                        <ActionButton
                          actions={actions}
                          actionKey={`task-cancel-${task.id}`}
                          label="Cancelar tarefa"
                          ariaLabel={`Cancelar tarefa ${task.title}`}
                          danger
                          onClick={() => {
                            if (!window.confirm(`Cancelar a tarefa “${task.title}”?`)) return
                            void actions.run(`task-cancel-${task.id}`,
                              () => actions.api.cancelTask(task.id),
                              `Tarefa “${task.title}” cancelada.`)
                          }}
                        />
                      )}
                    </div>
                    {rejectingId === task.id && (
                      <div className="equipe-inline-form">
                        <label>Motivo da devolução
                          <input
                            value={rejectNote}
                            onChange={(e) => setRejectNote(e.target.value)}
                            maxLength={500}
                            autoComplete="off"
                          />
                        </label>
                        <ActionButton
                          actions={actions}
                          actionKey={`task-reject-${task.id}`}
                          label="Devolver tarefa"
                          danger
                          onClick={() => void reject(task.id)}
                        />
                        <button
                          type="button"
                          className="equipe-action-button"
                          disabled={actions.busyKey !== null}
                          onClick={() => setRejectingId(null)}
                        >
                          Voltar
                        </button>
                      </div>
                    )}
                  </li>
                )
              })}
            </ul>
          </Panel>
        )}
    </>
  )
}

function Comunicados({ data, names, actions }: { data: EquipeAppData; names: Names; actions: EquipeActions }) {
  const announcements = [...(data.tarefas?.announcements ?? [])]
    .sort((a, b) => b.publishedAt.localeCompare(a.publishedAt))
  const employees = data.team?.employees ?? []
  const roles = data.team?.roles ?? []
  const canPublish = actions.canDo('announcements.publish')
  const [title, setTitle] = useState('')
  const [body, setBody] = useState('')
  const [audienceType, setAudienceType] = useState<'all' | 'role' | 'employee'>('all')
  const [audienceId, setAudienceId] = useState('')
  const [requiresReadConfirmation, setRequiresReadConfirmation] = useState(false)
  const [expiresAt, setExpiresAt] = useState('')

  const publish = async (event: FormEvent) => {
    event.preventDefault()
    if (!title.trim() || !body.trim()) {
      actions.showError('Preencha título e texto do comunicado.')
      return
    }
    if (audienceType !== 'all' && !audienceId) {
      actions.showError(audienceType === 'role'
        ? 'Escolha o cargo que recebe o comunicado.'
        : 'Escolha o funcionário que recebe o comunicado.')
      return
    }
    const expiresIso = expiresAt ? localDateTimeToIso(expiresAt) : null
    if (expiresAt && !expiresIso) {
      actions.showError('Data de expiração inválida.')
      return
    }
    const ok = await actions.run('announcement-create',
      () => actions.api.publishAnnouncement({
        title: title.trim(),
        body: body.trim(),
        audience: { type: audienceType, id: audienceType === 'all' ? null : audienceId },
        requiresReadConfirmation,
        expiresAt: expiresIso,
      }),
      `Comunicado “${title.trim()}” publicado.`)
    if (ok) {
      setTitle('')
      setBody('')
      setAudienceId('')
      setExpiresAt('')
      setRequiresReadConfirmation(false)
    }
  }

  return (
    <>
      {canPublish && (
        <Panel
          title="Novo comunicado"
          subtitle="Para toda a equipe, um cargo ou uma pessoa. Com confirmação de leitura, você acompanha quem já leu."
        >
          <form className="equipe-form" onSubmit={(event) => void publish(event)}>
            <label className="equipe-form-wide">Título
              <input value={title} onChange={(e) => setTitle(e.target.value)} required maxLength={200} autoComplete="off" />
            </label>
            <label className="equipe-form-wide">Texto
              <textarea value={body} onChange={(e) => setBody(e.target.value)} required maxLength={5000} rows={3} />
            </label>
            <label>Público
              <select
                value={audienceType}
                onChange={(e) => {
                  setAudienceType(e.target.value as 'all' | 'role' | 'employee')
                  setAudienceId('')
                }}
              >
                <option value="all">Toda a equipe</option>
                <option value="role">Um cargo</option>
                <option value="employee">Um funcionário</option>
              </select>
            </label>
            {audienceType !== 'all' && (
              <label>{audienceType === 'role' ? 'Cargo' : 'Funcionário'}
                <select value={audienceId} onChange={(e) => setAudienceId(e.target.value)} required>
                  <option value="">Selecione</option>
                  {audienceType === 'role'
                    ? roles.map((role) => (
                      <option key={role.id} value={role.id}>{role.name}</option>
                    ))
                    : employees.map((employee) => (
                      <option key={employee.id} value={employee.id}>{employee.name}</option>
                    ))}
                </select>
              </label>
            )}
            <label>Expira em (opcional)
              <input type="datetime-local" value={expiresAt} onChange={(e) => setExpiresAt(e.target.value)} />
            </label>
            <label className="equipe-check equipe-form-wide">
              <input
                type="checkbox"
                checked={requiresReadConfirmation}
                onChange={(e) => setRequiresReadConfirmation(e.target.checked)}
              /> Exigir confirmação de leitura
            </label>
            <div className="equipe-form-actions">
              <SubmitButton actions={actions} actionKey="announcement-create" label="Publicar comunicado" />
            </div>
          </form>
        </Panel>
      )}
      {announcements.length === 0
        ? <Empty title="Nenhum comunicado publicado">Avisos para toda a equipe, um cargo ou uma pessoa aparecem aqui, com confirmação de leitura quando exigida.</Empty>
        : (
          <Panel title="Comunicados">
            <ul className="equipe-list">
              {announcements.map((announcement) => {
                const audience = announcement.audience.type === 'all'
                  ? 'Toda a equipe'
                  : announcement.audience.type === 'role'
                    ? `Cargo: ${names.role(announcement.audience.id ?? '')}`
                    : names.employee(announcement.audience.id ?? '')
                const alreadyRead = actions.actor
                  ? announcement.reads.some((read) => read.employeeId === actions.actor?.employeeId)
                  : false
                return (
                  <li key={announcement.id}>
                    <div className="equipe-list-head">
                      <strong>{announcement.title}</strong>
                      <Badge tone="info">{audience}</Badge>
                      <span className="equipe-spacer" />
                      <small>{dateTime(announcement.publishedAt)}</small>
                    </div>
                    <p>{announcement.body}</p>
                    <small>
                      Publicado por {names.employee(announcement.publishedBy)}
                      {announcement.expiresAt ? ` · expira em ${dateTime(announcement.expiresAt)}` : ''}
                      {canPublish
                        ? announcement.requiresReadConfirmation
                          ? ` · leitura confirmada por ${announcement.reads.length} pessoa(s)`
                          : ` · ${announcement.reads.length} leitura(s) registrada(s)`
                        : ''}
                    </small>
                    <div className="equipe-row-actions">
                      {alreadyRead
                        ? <Badge tone="ok">Leitura registrada</Badge>
                        : (
                          <ActionButton
                            actions={actions}
                            actionKey={`announcement-read-${announcement.id}`}
                            label="Marcar como lido"
                            ariaLabel={`Marcar comunicado ${announcement.title} como lido`}
                            onClick={() => void actions.run(`announcement-read-${announcement.id}`,
                              () => actions.api.markAnnouncementRead(announcement.id),
                              'Leitura registrada.')}
                          />
                        )}
                    </div>
                  </li>
                )
              })}
            </ul>
          </Panel>
        )}
    </>
  )
}

function Comissoes({ data, names, actions }: { data: EquipeAppData; names: Names; actions: EquipeActions }) {
  const employees = data.team?.employees ?? []
  const roles = data.team?.roles ?? []
  const canManage = actions.canDo('commissions.configure')
  const [targetType, setTargetType] = useState<'employee' | 'role'>('role')
  const [targetId, setTargetId] = useState('')
  const [ruleKind, setRuleKind] = useState<'percent' | 'fixed_per_sale'>('percent')
  const [percent, setPercent] = useState('5')
  const [fixedReais, setFixedReais] = useState('')
  const [effectiveFrom, setEffectiveFrom] = useState('')
  const [effectiveTo, setEffectiveTo] = useState('')

  const createRule = async (event: FormEvent) => {
    event.preventDefault()
    const fromIso = localDateTimeToIso(effectiveFrom)
    const toIso = effectiveTo ? localDateTimeToIso(effectiveTo) : null
    if (!targetId || !fromIso || (effectiveTo && !toIso)) {
      actions.showError('Escolha para quem vale a regra e o início da vigência.')
      return
    }
    const percentValue = Number(percent)
    const fixedCents = Math.round(Number(fixedReais.replace(',', '.')) * 100)
    if (ruleKind === 'percent' && !(percentValue > 0 && percentValue <= 100)) {
      actions.showError('Percentual precisa ser maior que zero e no máximo 100.')
      return
    }
    if (ruleKind === 'fixed_per_sale' && !(fixedCents > 0)) {
      actions.showError('Informe o valor fixo por venda, maior que zero.')
      return
    }
    const ok = await actions.run('commission-rule-create',
      () => actions.api.createCommissionRule({
        target: { type: targetType, id: targetId },
        kind: ruleKind,
        ...(ruleKind === 'percent' ? { percent: percentValue } : { fixedCents }),
        effectiveFrom: fromIso,
        effectiveTo: toIso,
      }),
      'Regra de comissão criada. Ela vale para vendas pagas e atribuídas dentro da vigência.')
    if (ok) {
      setTargetId('')
      setFixedReais('')
      setEffectiveFrom('')
      setEffectiveTo('')
    }
  }

  const ruleForm = canManage ? (
    <Panel
      title="Nova regra de comissão"
      subtitle="Comissão só nasce de venda real paga e atribuída; estorno ou cancelamento revertem automaticamente. Regra nova não reescreve comissão já gerada."
    >
      {employees.length === 0 && roles.length === 0
        ? <p className="equipe-note">Nenhum funcionário ou cargo carregado ainda — sem alvo não dá para criar regra.</p>
        : (
          <form className="equipe-form" onSubmit={(event) => void createRule(event)}>
            <label>Vale para
              <select
                value={targetType}
                onChange={(e) => {
                  setTargetType(e.target.value as 'employee' | 'role')
                  setTargetId('')
                }}
              >
                <option value="role">Um cargo</option>
                <option value="employee">Um funcionário</option>
              </select>
            </label>
            <label>{targetType === 'role' ? 'Cargo' : 'Funcionário'}
              <select value={targetId} onChange={(e) => setTargetId(e.target.value)} required>
                <option value="">Selecione</option>
                {targetType === 'role'
                  ? roles.map((role) => (
                    <option key={role.id} value={role.id}>{role.name}</option>
                  ))
                  : employees.map((employee) => (
                    <option key={employee.id} value={employee.id}>{employee.name}</option>
                  ))}
              </select>
            </label>
            <label>Tipo
              <select value={ruleKind} onChange={(e) => setRuleKind(e.target.value as 'percent' | 'fixed_per_sale')}>
                <option value="percent">Percentual por venda</option>
                <option value="fixed_per_sale">Valor fixo por venda</option>
              </select>
            </label>
            {ruleKind === 'percent'
              ? (
                <label>Percentual (%)
                  <input type="number" min="0.1" max="100" step="0.1" value={percent} onChange={(e) => setPercent(e.target.value)} required />
                </label>
              )
              : (
                <label>Valor fixo por venda (R$)
                  <input type="number" min="0.01" step="0.01" value={fixedReais} onChange={(e) => setFixedReais(e.target.value)} required />
                </label>
              )}
            <label>Vigência a partir de
              <input type="datetime-local" value={effectiveFrom} onChange={(e) => setEffectiveFrom(e.target.value)} required />
            </label>
            <label>Vigência até (opcional)
              <input type="datetime-local" value={effectiveTo} onChange={(e) => setEffectiveTo(e.target.value)} />
            </label>
            <div className="equipe-form-actions">
              <SubmitButton actions={actions} actionKey="commission-rule-create" label="Criar regra de comissão" />
            </div>
          </form>
        )}
    </Panel>
  ) : null

  const rules = data.comissoes?.rules ?? []
  const entries = [...(data.comissoes?.entries ?? [])]
    .sort((a, b) => b.soldAt.localeCompare(a.soldAt))
  const summaries = data.commissionSummaries ?? []
  if (rules.length === 0 && entries.length === 0 && summaries.length === 0) {
    return (
      <>
        {ruleForm}
        <Empty title="Nenhuma regra de comissão">Comissão só nasce de venda real paga e atribuída ao funcionário; estorno ou cancelamento revertem automaticamente.</Empty>
      </>
    )
  }
  return (
    <>
      {ruleForm}
      {summaries.length > 0 && (
        <Panel
          title="Resumo por funcionário"
          subtitle={data.periodLabel ? `Período: ${data.periodLabel}. Valores reais das vendas atribuídas.` : 'Valores reais das vendas atribuídas no período informado.'}
        >
          <div className="equipe-table-wrap">
            <table className="equipe-table">
              <thead>
                <tr>
                  <th scope="col">Funcionário</th><th scope="col" className="equipe-num">Vendas com comissão</th>
                  <th scope="col" className="equipe-num">Acumulado</th><th scope="col" className="equipe-num">Revertido</th>
                  <th scope="col" className="equipe-num">Líquido</th>
                </tr>
              </thead>
              <tbody>
                {summaries.map((summary) => (
                  <tr key={summary.employeeId}>
                    <td>{names.employee(summary.employeeId)}</td>
                    <td className="equipe-num">{summary.salesCount}</td>
                    <td className="equipe-num">{money(summary.accruedCents)}</td>
                    <td className="equipe-num">{money(summary.reversedCents)}</td>
                    <td className="equipe-num"><strong>{money(summary.netCents)}</strong></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Panel>
      )}
      {rules.length > 0 && (
        <Panel title="Regras vigentes e históricas" subtitle="Regra nova não reescreve comissão já gerada; desativar preserva o histórico.">
          <ul className="equipe-list">
            {rules.map((rule) => (
              <li key={rule.id}>
                <div className="equipe-list-head">
                  <strong>
                    {rule.kind === 'percent'
                      ? `${rule.percent ?? 0}% por venda`
                      : `${money(rule.fixedCents ?? 0)} fixo por venda`}
                  </strong>
                  {rule.active ? <Badge tone="ok">Ativa</Badge> : <Badge tone="bad">Desativada</Badge>}
                  <span className="equipe-spacer" />
                  <small>
                    {rule.target.type === 'employee'
                      ? names.employee(rule.target.id)
                      : `Cargo: ${names.role(rule.target.id)}`}
                  </small>
                </div>
                <small>
                  Vigência: {dateTime(rule.effectiveFrom)}
                  {rule.effectiveTo ? ` até ${dateTime(rule.effectiveTo)}` : ' em aberto'}
                </small>
                {canManage && rule.active && (
                  <div className="equipe-row-actions">
                    <ActionButton
                      actions={actions}
                      actionKey={`commission-rule-deactivate-${rule.id}`}
                      label="Desativar regra"
                      ariaLabel="Desativar esta regra de comissão"
                      danger
                      onClick={() => {
                        if (!window.confirm('Desativar esta regra? O histórico de comissões já geradas é preservado.')) return
                        void actions.run(`commission-rule-deactivate-${rule.id}`,
                          () => actions.api.deactivateCommissionRule(rule.id),
                          'Regra desativada; histórico preservado.')
                      }}
                    />
                  </div>
                )}
              </li>
            ))}
          </ul>
        </Panel>
      )}
      {entries.length > 0 && (
        <Panel title="Lançamentos" subtitle="Cada lançamento aponta para a venda que o gerou.">
          <div className="equipe-table-wrap">
            <table className="equipe-table">
              <thead>
                <tr><th scope="col">Funcionário</th><th scope="col">Venda</th><th scope="col" className="equipe-num">Valor da venda</th><th scope="col" className="equipe-num">Comissão</th><th scope="col">Status</th></tr>
              </thead>
              <tbody>
                {entries.map((entry) => (
                  <tr key={entry.id}>
                    <td>{names.employee(entry.employeeId)}</td>
                    <td>{dateTime(entry.soldAt)}</td>
                    <td className="equipe-num">{money(entry.saleAmountCents)}</td>
                    <td className="equipe-num">{money(entry.amountCents)}</td>
                    <td>
                      {entry.status === 'accrued'
                        ? <Badge tone="ok">Acumulada</Badge>
                        : <Badge tone="bad">Revertida{entry.reversalReason === 'refunded' ? ' (estorno)' : entry.reversalReason === 'cancelled' ? ' (cancelamento)' : ''}</Badge>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Panel>
      )}
    </>
  )
}

function Desempenho({ data, names }: { data: EquipeAppData; names: Names }) {
  const performance = data.performance ?? []
  if (performance.length === 0) {
    return <Empty title="Sem dados de desempenho no período">Vendas, atendimentos, tarefas e tempo trabalhado vêm de registros reais. Sem registro, a tela não estima nada.</Empty>
  }
  const cell = (value: number | null, format: (n: number) => string) =>
    value === null ? '—' : format(value)
  return (
    <Panel
      title="Desempenho da equipe"
      subtitle={`${data.periodLabel ? `Período: ${data.periodLabel}. ` : ''}“—” significa sem permissão financeira ou sem venda no período, nunca estimativa.`}
    >
      <div className="equipe-table-wrap">
        <table className="equipe-table">
          <thead>
            <tr>
              <th scope="col">Funcionário</th><th scope="col" className="equipe-num">Vendas</th>
              <th scope="col" className="equipe-num">Valor vendido</th><th scope="col" className="equipe-num">Atendimentos</th>
              <th scope="col" className="equipe-num">Ticket médio</th><th scope="col" className="equipe-num">Tarefas concluídas</th>
              <th scope="col" className="equipe-num">Tempo trabalhado</th><th scope="col" className="equipe-num">Comissão líquida</th>
            </tr>
          </thead>
          <tbody>
            {performance.map((summary) => (
              <tr key={summary.employeeId}>
                <td>{names.employee(summary.employeeId)}</td>
                <td className="equipe-num">{summary.salesCount}</td>
                <td className="equipe-num">{cell(summary.salesAmountCents, money)}</td>
                <td className="equipe-num">{summary.attendancesCount}</td>
                <td className="equipe-num">{cell(summary.averageTicketCents, money)}</td>
                <td className="equipe-num">{summary.tasksCompleted} ({summary.tasksCompletedOnTime} no prazo)</td>
                <td className="equipe-num">{minutesLabel(summary.workedMinutes)}</td>
                <td className="equipe-num">{cell(summary.commissionNetCents, money)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Panel>
  )
}

function Auditoria({ data, names }: { data: EquipeAppData; names: Names }) {
  const events = [...(data.audit ?? [])].sort((a, b) => b.at.localeCompare(a.at))
  if (events.length === 0) {
    return <Empty title="Nenhum evento de auditoria">Criação de cargo, mudança de permissão, desligamento, correção de ponto e comissão geram registro aqui, com autor e horário.</Empty>
  }
  return (
    <Panel title="Auditoria" subtitle="Quem fez, o quê e quando. Registro de auditoria não é editável pela tela.">
      <div className="equipe-table-wrap">
        <table className="equipe-table">
          <thead><tr><th scope="col">Quando</th><th scope="col">Autor</th><th scope="col">Ação</th><th scope="col">Alvo</th><th scope="col">Detalhes</th></tr></thead>
          <tbody>
            {events.map((event, index) => {
              const details = Object.entries(event.details)
                .map(([key, value]) => `${key}: ${value === null ? '—' : String(value)}`)
                .join(' · ')
              return (
                <tr key={`${event.at}-${event.action}-${event.targetId}-${index}`}>
                  <td>{dateTime(event.at)}</td>
                  <td>{names.employee(event.actorEmployeeId)}</td>
                  <td><code>{event.action}</code></td>
                  <td>{names.employee(event.targetId) !== event.targetId
                    ? names.employee(event.targetId)
                    : names.role(event.targetId)}</td>
                  <td>{details || '—'}</td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
    </Panel>
  )
}

function Portal({ portal }: { portal?: PortalResult | null }) {
  if (!portal) {
    return (
      <Empty title="Portal monta a partir da sessão do funcionário">
        Entre com o login individual do funcionário para ver o portal dele:
        jornada, ponto, escala, tarefas, comunicados e os próprios números.
        Financeiro geral nunca entra no portal de quem não tem permissão.
      </Empty>
    )
  }
  return (
    <div className="equipe-portal-wrap">
      <EquipePortal portal={portal} />
    </div>
  )
}

// ---------- Login do funcionário / aceite de convite ----------

export type EquipeAuthPanelProps = {
  tenantSlug?: string
  initialInviteToken?: string
  /** Devolve a mensagem de erro, ou null em sucesso confirmado. */
  onLogin: (input: { tenant: string; email: string; password: string }) => Promise<string | null>
  onAcceptInvite: (input: { tenant: string; token: string; password: string }) => Promise<string | null>
}

/**
 * Login individual e aceite de convite por token. Sucesso só é
 * anunciado depois da confirmação do servidor (callbacks); senha nunca
 * fica guardada além do campo, e é limpa ao terminar a tentativa.
 */
export function EquipeAuthPanel({ tenantSlug = '', initialInviteToken = '', onLogin, onAcceptInvite }: EquipeAuthPanelProps) {
  const [tab, setTab] = useState<'login' | 'convite'>(initialInviteToken ? 'convite' : 'login')
  const [tenant, setTenant] = useState(normalizeEquipeTenantSlug(tenantSlug))
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [token, setToken] = useState(initialInviteToken)
  const [confirmPassword, setConfirmPassword] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')

  const switchTab = (next: 'login' | 'convite') => {
    setTab(next)
    setError('')
    setPassword('')
    setConfirmPassword('')
  }

  const submitLogin = async (event: FormEvent) => {
    event.preventDefault()
    if (!tenant.trim() || !email.trim() || !password) {
      setError('Informe o estabelecimento, seu e-mail e sua senha.')
      return
    }
    setBusy(true)
    setError('')
    setNotice('')
    const failure = await onLogin({ tenant: normalizeEquipeTenantSlug(tenant), email: email.trim().toLowerCase(), password })
    setBusy(false)
    setPassword('')
    if (failure) setError(failure)
  }

  const submitInvite = async (event: FormEvent) => {
    event.preventDefault()
    if (!tenant.trim() || !token.trim()) {
      setError('Informe o estabelecimento e o código do convite que o gestor repassou.')
      return
    }
    if (password !== confirmPassword) {
      setError('A confirmação não é igual à senha.')
      return
    }
    const failures = getPasswordPolicyFailures(password)
    if (failures.length > 0) {
      setError(`A senha precisa atender a estes requisitos: ${failures.join(', ')}.`)
      return
    }
    setBusy(true)
    setError('')
    setNotice('')
    const failure = await onAcceptInvite({ tenant: normalizeEquipeTenantSlug(tenant), token: token.trim(), password })
    setBusy(false)
    setPassword('')
    setConfirmPassword('')
    if (failure) {
      setError(failure)
      return
    }
    setToken('')
    setTab('login')
    setNotice('Convite aceito e senha definida. Agora entre com seu e-mail e a senha que você criou.')
  }

  return (
    <section className="equipe-panel equipe-auth" aria-label="Acesso do funcionário">
      <h3>Acesso do funcionário</h3>
      <p>Cada funcionário entra com a própria conta. Recebeu um código de
        convite do gestor? Aceite o convite e defina sua senha.</p>
      <div className="equipe-auth-tabs" role="tablist" aria-label="Login ou convite">
        <button type="button" role="tab" aria-selected={tab === 'login'}
          className={tab === 'login' ? 'active' : ''} onClick={() => switchTab('login')}>
          Já tenho senha
        </button>
        <button type="button" role="tab" aria-selected={tab === 'convite'}
          className={tab === 'convite' ? 'active' : ''} onClick={() => switchTab('convite')}>
          Aceitar convite
        </button>
      </div>
      {error && (
        <div className="equipe-feedback error" role="alert">
          <TriangleAlert size={15} /> <span>{error}</span>
        </div>
      )}
      {notice && (
        <div className="equipe-feedback ok" role="status">
          <Check size={15} /> <span>{notice}</span>
        </div>
      )}
      {tab === 'login' ? (
        <form className="equipe-form" onSubmit={(event) => void submitLogin(event)}>
          <label>Estabelecimento (código da loja)
            <input value={tenant} onChange={(e) => setTenant(e.target.value)}
              required maxLength={120} autoComplete="organization" placeholder="ex.: bar-do-bruno" />
          </label>
          <label>Seu e-mail
            <input type="email" value={email} onChange={(e) => setEmail(e.target.value)}
              required maxLength={254} autoComplete="username" />
          </label>
          <label>Senha
            <input type="password" value={password} onChange={(e) => setPassword(e.target.value)}
              required maxLength={256} autoComplete="current-password" />
          </label>
          <div className="equipe-form-actions">
            <button type="submit" className="equipe-submit-button" disabled={busy} aria-busy={busy || undefined}>
              {busy ? 'Entrando…' : 'Entrar como funcionário'}
            </button>
          </div>
        </form>
      ) : (
        <form className="equipe-form" onSubmit={(event) => void submitInvite(event)}>
          <label>Estabelecimento (código da loja)
            <input value={tenant} onChange={(e) => setTenant(e.target.value)}
              required maxLength={120} autoComplete="organization" placeholder="ex.: bar-do-bruno" />
          </label>
          <label className="equipe-form-wide">Código do convite
            <input value={token} onChange={(e) => setToken(e.target.value)}
              required maxLength={200} autoComplete="off" />
          </label>
          <label>Crie sua senha
            <input type="password" value={password} onChange={(e) => setPassword(e.target.value)}
              required maxLength={128} autoComplete="new-password" />
          </label>
          <label>Repita a senha
            <input type="password" value={confirmPassword} onChange={(e) => setConfirmPassword(e.target.value)}
              required maxLength={128} autoComplete="new-password" />
          </label>
          <p className="equipe-note equipe-form-wide">
            A senha precisa de pelo menos 8 caracteres, com letra maiúscula,
            número e caractere especial. O código vale uma única vez.
          </p>
          <div className="equipe-form-actions">
            <button type="submit" className="equipe-submit-button" disabled={busy} aria-busy={busy || undefined}>
              {busy ? 'Aceitando…' : 'Aceitar convite e definir senha'}
            </button>
          </div>
        </form>
      )}
    </section>
  )
}

// ---------- Componente principal ----------

type EquipePhase =
  | { kind: 'loading' }
  | { kind: 'error'; message: string }
  | { kind: 'login'; error?: string }
  | { kind: 'owner' }
  | { kind: 'employee'; session: EquipeSession; actor: Actor }

function inviteTokenFromUrl(): string {
  if (typeof window === 'undefined') return ''
  try {
    return new URLSearchParams(window.location.search).get('convite') ?? ''
  } catch {
    return ''
  }
}

export function EquipeApp({
  planName,
  featureStatus,
  data: dataProp,
  portal: portalProp,
  actor: actorProp,
  initialSection = 'visao-geral',
  onSectionChange,
  onUpgrade,
  now,
  api,
  csrfToken,
  tenantSlug,
  initialInviteToken,
  hostCsrfToken,
  onDataChanged,
  employeeOnly = false,
}: EquipeAppProps) {
  const [section, setSection] = useState<EquipeSection>(initialSection)
  const [busyKey, setBusyKey] = useState<string | null>(null)
  const [actionError, setActionError] = useState('')
  const [actionNotice, setActionNotice] = useState('')
  // employeeOnly (rota pública): sem plano no cliente, quem libera é o
  // servidor; 'available' aqui é só apresentação da tela de acesso.
  const access = employeeOnly ? 'available' : resolveEquipeAccess(planName, featureStatus)
  const equipeApi = useMemo(
    () => api ?? createEquipeApi({ csrfToken }),
    [api, csrfToken],
  )
  // Com `data` via props o host manda (teste/homologação): nada é
  // buscado. Sem `data`, a tela sonda a sessão e carrega do servidor.
  const hostControlled = dataProp !== undefined
  const [phase, setPhase] = useState<EquipePhase>({ kind: 'loading' })
  const [loadedData, setLoadedData] = useState<EquipeAppData>({})
  const [loadedPortal, setLoadedPortal] = useState<PortalResult | null>(null)
  const [loadErrors, setLoadErrors] = useState<EquipeLoadError[]>([])
  const [reloading, setReloading] = useState(false)
  const [showAuth, setShowAuth] = useState(false)
  const inviteToken = initialInviteToken ?? inviteTokenFromUrl()

  const applyWorkspace = useCallback((workspace: {
    data: EquipeAppData; portal: PortalResult | null; errors: EquipeLoadError[]
  }) => {
    setLoadedData(workspace.data)
    setLoadedPortal(workspace.portal)
    setLoadErrors(workspace.errors)
  }, [])

  const probeAndLoad = useCallback(async (showLoading = true) => {
    if (showLoading) {
      setPhase({ kind: 'loading' })
      setActionError('')
    }
    try {
      const probe = await probeEquipeSession(equipeApi, { allowOwnerBootstrap: !employeeOnly })
      if (probe.kind === 'login') {
        setPhase({ kind: 'login', error: probe.error })
        return
      }
      if (probe.kind === 'owner') {
        applyWorkspace(await loadOwnerWorkspace(equipeApi, probe.team))
        setPhase({ kind: 'owner' })
        return
      }
      applyWorkspace(await loadEquipeWorkspace(
        equipeApi, probe.actor, now ?? new Date().toISOString()))
      setPhase({ kind: 'employee', session: probe.session, actor: probe.actor })
    } catch (error) {
      // Gate/assinatura/servidor/rede: erro real, não tela de login.
      setPhase({
        kind: 'error',
        message: error instanceof Error
          ? error.message
          : 'Não foi possível carregar o Brubar Equipe.',
      })
    }
  }, [equipeApi, applyWorkspace, now, employeeOnly])

  useEffect(() => {
    // Bloqueado (não-Premium/FUTURE/DISABLED): nenhuma requisição sai.
    if (access !== 'available' || hostControlled) return
    void probeAndLoad(false)
  }, [access, hostControlled, probeAndLoad])

  useEffect(() => {
    // Token de convite na URL não fica no histórico nem em screenshot:
    // depois de lido, sai da barra de endereço.
    if (typeof window === 'undefined' || !window.location.search.includes('convite=')) return
    const url = new URL(window.location.href)
    url.searchParams.delete('convite')
    window.history.replaceState(null, '', url.toString())
  }, [])

  const reload = useCallback(async () => {
    if (hostControlled) return
    setReloading(true)
    try {
      if (phase.kind === 'employee') {
        applyWorkspace(await loadEquipeWorkspace(
          equipeApi, phase.actor, now ?? new Date().toISOString()))
      } else if (phase.kind === 'owner') {
        const probe = await probeEquipeSession(equipeApi, { allowOwnerBootstrap: !employeeOnly })
        if (probe.kind === 'owner') {
          // employeeOnly nunca chega aqui: a sonda não consulta a loja.
          if (!employeeOnly) applyWorkspace(await loadOwnerWorkspace(equipeApi, probe.team))
        } else if (probe.kind === 'employee') {
          applyWorkspace(await loadEquipeWorkspace(
            equipeApi, probe.actor, now ?? new Date().toISOString()))
          setPhase({ kind: 'employee', session: probe.session, actor: probe.actor })
        } else {
          setPhase({ kind: 'login', error: probe.error })
        }
      }
    } catch (error) {
      // Mantém o dado anterior visível, mas avisa que pode estar velho.
      setActionError(error instanceof Error
        ? `Não foi possível atualizar: ${error.message}`
        : 'Não foi possível atualizar os dados.')
    } finally {
      setReloading(false)
    }
  }, [hostControlled, phase, equipeApi, applyWorkspace, now, employeeOnly])

  const handleLogin = useCallback(async (input: { tenant: string; email: string; password: string }) => {
    try {
      const session = await equipeApi.loginEmployee(input)
      if (!session?.employee?.id || !session.role?.id) {
        return 'O servidor respondeu de forma inesperada ao entrar. Tente de novo.'
      }
      if (session.csrfToken) equipeApi.setCsrfToken(session.csrfToken)
      const actor = actorFromSession(session)
      applyWorkspace(await loadEquipeWorkspace(
        equipeApi, actor, now ?? new Date().toISOString()))
      setPhase({ kind: 'employee', session, actor })
      setShowAuth(false)
      setActionError('')
      setActionNotice(`Olá, ${session.employee.name}! Você entrou como ${session.role.name}.`)
      return null
    } catch (error) {
      return error instanceof Error ? error.message : 'Não foi possível entrar.'
    }
  }, [equipeApi, applyWorkspace, now])

  const handleAcceptInvite = useCallback(async (input: { tenant: string; token: string; password: string }) => {
    try {
      await equipeApi.acceptInvite(input)
      return null
    } catch (error) {
      return error instanceof Error ? error.message : 'Não foi possível aceitar o convite.'
    }
  }, [equipeApi])

  const handleLogout = useCallback(async () => {
    setActionError('')
    try {
      await equipeApi.logoutEmployee()
    } catch (error) {
      setActionError(error instanceof Error
        ? `Não foi possível sair: ${error.message}`
        : 'Não foi possível sair.')
      return
    }
    equipeApi.setCsrfToken(undefined)
    setActionNotice('Você saiu do acesso de funcionário.')
    await probeAndLoad()
  }, [equipeApi, probeAndLoad])

  // Bloqueio antes de qualquer dado ou formulário: não-Premium/FUTURE/
  // DISABLED não renderiza seção/login e nenhuma requisição é feita.
  if (access !== 'available') {
    return (
      <div className="equipe-app">
        <BlockedScreen access={access} planName={planName} onUpgrade={onUpgrade} />
      </div>
    )
  }

  const data = hostControlled ? dataProp : loadedData
  const portal = hostControlled ? portalProp : loadedPortal
  const actor = hostControlled
    ? actorProp
    : phase.kind === 'employee'
      ? phase.actor
      : phase.kind === 'owner'
        ? OWNER_BOOTSTRAP_ACTOR
        : null

  const actions: EquipeActions = {
    api: equipeApi,
    actor,
    busyKey,
    canDo: (permission) => !actor || can(actor, permission),
    showError: (message) => {
      setActionNotice('')
      setActionError(message)
    },
    run: async (key, write, successMessage, onResult) => {
      if (busyKey !== null) return false
      setBusyKey(key)
      setActionError('')
      setActionNotice('')
      // Gestão bootstrap autentica pelo cookie da loja: CSRF é o da
      // loja, buscado do host na hora (pode ter girado desde o login).
      if (!hostControlled && !employeeOnly && phase.kind === 'owner' && hostCsrfToken) {
        const hostToken = await hostCsrfToken().catch(() => undefined)
        if (hostToken) equipeApi.setCsrfToken(hostToken)
      }
      const outcome = await executeEquipeAction(write, (result) => {
        onResult?.(result)
        onDataChanged?.()
      })
      setBusyKey(null)
      if (!outcome.ok) {
        // Erro do servidor/rede: mostra como veio, sem sucesso fingido.
        setActionError(outcome.error)
        return false
      }
      setActionNotice(successMessage)
      if (!hostControlled) void reload()
      return true
    },
  }

  const names = namesFrom(data.team)
  const effectiveNow = now ?? new Date().toISOString()
  const go = (next: EquipeSection) => {
    setSection(next)
    onSectionChange?.(next)
  }
  const sectionAllowed = (meta: SectionMeta) =>
    !actor || !meta.permissions || meta.permissions.some((permission) => can(actor, permission))
  const current = SECTIONS.find((meta) => meta.key === section) ?? SECTIONS[0]

  const authPanel = (
    <EquipeAuthPanel
      tenantSlug={tenantSlug}
      initialInviteToken={inviteToken}
      onLogin={handleLogin}
      onAcceptInvite={handleAcceptInvite}
    />
  )

  return (
    <div className="equipe-app">
      <header className="equipe-head">
        <p className="equipe-eyebrow">BRUBAR EQUIPE · PREMIUM</p>
        <h2>{employeeOnly ? 'Meu acesso de funcionário' : 'Gestão da equipe'}</h2>
        <p>{employeeOnly
          ? 'Portal, ponto, escalas, tarefas e comunicados da sua conta individual — o servidor confirma o estabelecimento e as permissões do seu cargo.'
          : 'Funcionários, cargos, ponto, escalas, tarefas, comunicados, comissões e desempenho — cada pessoa com acesso próprio e permissão definida pelo gestor.'}</p>
      </header>

      {!hostControlled && phase.kind === 'employee' && (
        <div className="equipe-session-bar" role="status">
          <span><UserRound size={15} /> {phase.session.employee.name} · {phase.session.role.name}</span>
          <span className="equipe-spacer" />
          <button type="button" className="equipe-action-button" disabled={reloading}
            aria-busy={reloading || undefined} onClick={() => void reload()}>
            <RefreshCw size={14} /> {reloading ? 'Atualizando…' : 'Atualizar dados'}
          </button>
          <button type="button" className="equipe-action-button" onClick={() => void handleLogout()}>
            <LogOut size={14} /> Sair
          </button>
        </div>
      )}
      {!hostControlled && phase.kind === 'owner' && (
        <div className="equipe-session-bar" role="status">
          <span><Crown size={15} /> Proprietário (conta da loja) — gestão inicial</span>
          <span className="equipe-spacer" />
          <button type="button" className="equipe-action-button" disabled={reloading}
            aria-busy={reloading || undefined} onClick={() => void reload()}>
            <RefreshCw size={14} /> {reloading ? 'Atualizando…' : 'Atualizar dados'}
          </button>
          <button type="button" className="equipe-action-button"
            aria-expanded={showAuth} onClick={() => setShowAuth((value) => !value)}>
            <UserRound size={14} /> Entrar como funcionário
          </button>
        </div>
      )}

      {actionError && (
        <div className="equipe-feedback error" role="alert">
          <TriangleAlert size={15} /> <span>{actionError}</span>
        </div>
      )}
      {actionNotice && (
        <div className="equipe-feedback ok" role="status">
          <Check size={15} /> <span>{actionNotice}</span>
        </div>
      )}

      {!hostControlled && phase.kind === 'loading' ? (
        <div className="equipe-empty" role="status" aria-busy="true">
          <LoaderCircle size={22} className="equipe-spin" />
          <strong>Carregando dados da equipe…</strong>
          <span>Buscando sessão, portal e registros reais no servidor.</span>
        </div>
      ) : !hostControlled && phase.kind === 'error' ? (
        <div className="equipe-panel">
          <div className="equipe-feedback error" role="alert">
            <TriangleAlert size={15} /> <span>{phase.message}</span>
          </div>
          <p className="equipe-note">Nenhum dado foi exibido porque o servidor
            não confirmou o acesso. Confira a conexão e tente de novo.</p>
          <button type="button" className="equipe-submit-button" onClick={() => void probeAndLoad()}>
            Tentar de novo
          </button>
        </div>
      ) : !hostControlled && phase.kind === 'login' ? (
        <>
          {phase.error && (
            <div className="equipe-feedback error" role="alert">
              <TriangleAlert size={15} /> <span>{phase.error}</span>
            </div>
          )}
          {authPanel}
        </>
      ) : (
        <>
          {!hostControlled && phase.kind === 'owner' && (
            <>
              <div className="equipe-alert" role="note">
                <TriangleAlert size={16} />
                <span>Você está na gestão inicial pela conta da loja: funcionários,
                  cargos e auditoria. Portal, ponto, escalas, tarefas, comunicados,
                  comissões e desempenho abrem com o <strong>login individual do
                  funcionário</strong> — crie o funcionário, repasse o código de
                  convite e ele aceita definindo a própria senha.</span>
              </div>
              {showAuth && authPanel}
            </>
          )}
          {!hostControlled && loadErrors.length > 0 && (
            <div className="equipe-feedback error" role="alert">
              <TriangleAlert size={15} />
              <span>
                Algumas seções não carregaram e estão sem dado (não é zero):{' '}
                {loadErrors.map((loadError) => `${loadError.section} — ${loadError.message}`).join(' · ')}
              </span>
            </div>
          )}
          <div className="equipe-layout">
            <nav className="equipe-nav" aria-label="Seções do Brubar Equipe">
              {SECTIONS.map((meta) => (
                <button
                  key={meta.key}
                  type="button"
                  className={section === meta.key ? 'active' : ''}
                  aria-current={section === meta.key ? 'page' : undefined}
                  onClick={() => go(meta.key)}
                >
                  {meta.icon} {meta.label}
                  {!sectionAllowed(meta) && <Lock size={13} className="equipe-nav-lock" />}
                </button>
              ))}
            </nav>
            <div className="equipe-content">
              {!sectionAllowed(current)
                ? <SemPermissao label={current.label} />
                : section === 'visao-geral' ? <VisaoGeral data={data} now={effectiveNow} go={go} actions={actions} />
                : section === 'funcionarios' ? <Funcionarios data={data} names={names} actions={actions} tenantSlug={tenantSlug} />
                : section === 'cargos' ? <Cargos data={data} actions={actions} />
                : section === 'ponto' ? <Ponto data={data} names={names} actions={actions} />
                : section === 'escalas' ? <Escalas data={data} names={names} actions={actions} />
                : section === 'tarefas' ? <Tarefas data={data} names={names} now={effectiveNow} actions={actions} />
                : section === 'comunicados' ? <Comunicados data={data} names={names} actions={actions} />
                : section === 'comissoes' ? <Comissoes data={data} names={names} actions={actions} />
                : section === 'desempenho' ? <Desempenho data={data} names={names} />
                : section === 'auditoria' ? <Auditoria data={data} names={names} />
                : <Portal portal={portal} />}
            </div>
          </div>
        </>
      )}
    </div>
  )
}

export default EquipeApp
