// Brubar Equipe — homologação local E2E de integração (sem banco/Neon/PC).
//
// Percorre a cadeia completa do funcionário usando as rotas Fastify reais
// (registerEquipeRoutes via app.inject), o domínio src/domain/equipe*.ts e
// o InMemoryEquipeRepository. Os mocks abaixo reproduzem fielmente o host
// de server/index.ts + PrismaEquipeRepository, que exigem banco do tenant:
//   - issueEmployeeInvite: só funcionário 'invited', guarda só o hash HMAC
//     do token + expiração de 7 dias, reemissão invalida o anterior e grava
//     auditoria (sobe a versão do agregado, como issueInvite no Prisma);
//   - acceptEmployeeInvite: token de uso único, ativa o funcionário, sobe
//     sessionVersion, grava a credencial e a auditoria employee.invite_accepted
//     (como acceptInvite no Prisma);
//   - verifyEmployeeCredentials: só funcionário ativo com a senha definida
//     no aceite (gerente semeado já tem credencial);
//   - checkout: espelha applyCheckoutCommissionWithClient (atribuição por
//     attendantName único normalizado entre ativos, helper real
//     applyEquipeSaleCommission, save com versão otimista; duplicado/sem
//     regra não grava nada).
// Gate em modo homologação local: Premium + FUTURE + allowFutureFeature
// fora de produção — o mesmo caminho de BRUBAR_EQUIPE_ALLOW_FUTURE=true.

import { createHmac } from 'node:crypto'
import Fastify, { type FastifyInstance } from 'fastify'
import { afterEach, describe, expect, it } from 'vitest'
import { SYSTEM_ROLES, type Actor } from '../src/domain/equipe.ts'
import {
  actorFromEmployee, createEmployee,
  type TeamState, type WorkSchedule,
} from '../src/domain/equipe-funcionarios.ts'
import {
  InMemoryEquipeRepository, applyEquipeSaleCommission, createEquipeAggregate,
  registerEquipeRoutes, type EquipeAggregate, type EquipeTenantContext,
} from './equipe-routes.ts'

const SECRET = 'segredo-de-teste-com-mais-de-32-caracteres'
const TENANT = 'tenant-e2e'
const SLUG = 'bar-homologacao'
const START = new Date('2026-12-29T20:00:00.000Z')
const WAITER_PASSWORD = 'SenhaForte1!'
const schedule: WorkSchedule = {
  dailyHours: 6, weeklyHours: 36, shiftStart: '17:00', shiftEnd: '23:00',
  breakMinutes: 30, daysOfWeek: [1, 2, 3, 4, 5, 6],
}
const role = (id: string) => SYSTEM_ROLES.find((r) => r.id === id)!
const ownerActor: Actor = { employeeId: 'own-1', role: role('owner'), active: true }
const inviteHash = (token: string) =>
  createHmac('sha256', SECRET).update(`equipe-invite:${token}`).digest('hex')
const normalizeName = (name: string) =>
  name.normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim().toLowerCase().replace(/\s+/g, ' ')

const apps: FastifyInstance[] = []
afterEach(async () => {
  await Promise.all(apps.splice(0).map((app) => app.close()))
})

function harness() {
  // Semente: dono + gerente + colega ativos. O funcionário da cadeia nasce
  // pelo convite, como em produção.
  const aggregate = createEquipeAggregate(TENANT)
  let team: TeamState = aggregate.team
  const addActive = (id: string, name: string, email: string, roleId: string) => {
    team = createEmployee(ownerActor, team, { id, name, email, roleId, schedule }, START.toISOString()).state
    team = activate(team, id)
  }
  addActive('own-1', 'Bruno Dono', 'dono@bar.com', 'owner')
  addActive('mgr-1', 'Maria Gerente', 'gerente@bar.com', 'manager')
  addActive('wai-2', 'Ana Garçonete', 'ana@bar.com', 'waiter')
  const repo = new InMemoryEquipeRepository([{ ...aggregate, team }])

  const context: EquipeTenantContext = {
    tenantId: TENANT, planName: 'Premium',
    featureStatus: 'FUTURE', subscriptionActive: true,
  }
  let currentNow = START
  const nowIso = () => currentNow.toISOString()

  // Credenciais do "banco do tenant" (host): e-mail -> senha definida.
  const credentials = new Map<string, string>([['gerente@bar.com', 'senha-gerente']])
  // Convites pendentes: employeeId -> hash + expiração (token cru nunca fica).
  const invites = new Map<string, { hash: string; expiresAt: string }>()
  let inviteCounter = 0

  const app = Fastify()
  apps.push(app)
  registerEquipeRoutes(app, {
    tokenSecret: SECRET,
    repository: repo,
    nodeEnv: 'development',
    allowFutureFeature: true,
    now: () => currentNow,
    resolveTenantContext: async () => context,
    resolveTenantForLogin: async (identifier) => (identifier === SLUG ? context : null),
    verifyEmployeeCredentials: async (_context, email, password) => {
      const employee = repo.snapshot(TENANT)?.team.employees.find((e) => e.email === email)
      if (!employee || employee.status !== 'active' || credentials.get(email) !== password) return null
      return { employeeId: employee.id, sessionVersion: employee.sessionVersion }
    },
    issueEmployeeInvite: async (_context, employee, actorEmployeeId) => {
      const current = repo.snapshot(TENANT)
      const target = current?.team.employees.find((e) => e.id === employee.id)
      if (!current || !target || target.status !== 'invited') return null
      inviteCounter += 1
      const inviteToken = `convite-e2e-${inviteCounter}-token-de-uso-unico`
      const inviteExpiresAt = new Date(currentNow.getTime() + 7 * 24 * 60 * 60 * 1000).toISOString()
      invites.set(employee.id, { hash: inviteHash(inviteToken), expiresAt: inviteExpiresAt })
      // Como no Prisma: emitir convite grava auditoria e sobe a versão.
      await repo.save(TENANT, current.version, current, {
        action: 'employee.invite_issued', actorEmployeeId,
        targetId: employee.id, at: nowIso(), details: { inviteExpiresAt },
      })
      return { inviteToken, inviteExpiresAt }
    },
    acceptEmployeeInvite: async (_context, token, password) => {
      const current = repo.snapshot(TENANT)
      if (!current) return false
      const hash = inviteHash(token)
      const found = [...invites.entries()].find(([, invite]) => invite.hash === hash)
      if (!found) return false
      const [employeeId, invite] = found
      const employee = current.team.employees.find((e) => e.id === employeeId)
      if (!employee || employee.status !== 'invited' || invite.expiresAt <= nowIso()) return false
      invites.delete(employeeId)
      credentials.set(employee.email, password)
      const next: EquipeAggregate = {
        ...current,
        team: {
          ...current.team,
          employees: current.team.employees.map((e) => e.id === employeeId
            ? { ...e, status: 'active' as const, sessionVersion: e.sessionVersion + 1, updatedAt: nowIso() }
            : e),
        },
      }
      await repo.save(TENANT, current.version, next, {
        action: 'employee.invite_accepted', actorEmployeeId: employeeId,
        targetId: employeeId, at: nowIso(), details: {},
      })
      return true
    },
  })

  /** Checkout pago (sync push) espelhando applyCheckoutCommissionWithClient. */
  async function checkout(order: { id: string; attendantName: string; totalCents: number; closedAt: string }) {
    if (!Number.isInteger(order.totalCents) || order.totalCents <= 0) {
      return { applied: false, reason: 'invalid-amount' as const }
    }
    const current = repo.snapshot(TENANT)
    if (!current) return { applied: false, reason: 'not-initialized' as const }
    const matches = current.team.employees.filter(
      (e) => e.status === 'active' && normalizeName(e.name) === normalizeName(order.attendantName),
    )
    if (matches.length !== 1) return { applied: false, reason: 'no-unique-employee' as const }
    const actor = actorFromEmployee(current.team, matches[0].id)
    if (!actor) return { applied: false, reason: 'no-unique-employee' as const }
    const result = applyEquipeSaleCommission(current, actor, {
      id: order.id, establishmentId: TENANT, employeeId: matches[0].id,
      amountCents: order.totalCents, status: 'paid', soldAt: order.closedAt,
    }, nowIso())
    if (result.duplicate) return { applied: false, reason: 'duplicate' as const }
    if (!result.entryId) return { applied: false, reason: 'no-rule' as const }
    await repo.save(TENANT, current.version, result.aggregate, result.audit)
    const entry = result.aggregate.comissoes.entries.find((e) => e.id === result.entryId)
    return {
      applied: true, entryId: result.entryId,
      employeeId: matches[0].id, amountCents: entry?.amountCents ?? 0,
    }
  }

  const bearerLogin = async (email: string, password: string) => {
    const response = await app.inject({
      method: 'POST', url: '/api/equipe/login',
      headers: { 'x-equipe-token-delivery': 'bearer' },
      payload: { tenant: SLUG, email, password },
    })
    expect(response.statusCode).toBe(200)
    return response.json().token as string
  }

  return {
    app, repo, checkout, bearerLogin,
    setNow: (date: Date) => { currentNow = date },
    advanceMinutes: (minutes: number) => {
      currentNow = new Date(currentNow.getTime() + minutes * 60_000)
    },
  }
}

const auth = (token: string) => ({ authorization: `Bearer ${token}` })

// Ativação de fixture: em produção quem ativa é o aceite do convite
// (senha definida); reactivateEmployee só vale para desativado.
const activate = (state: TeamState, id: string): TeamState => ({
  ...state,
  employees: state.employees.map((e) => (e.id === id ? { ...e, status: 'active' as const } : e)),
})

describe('E2E homologação: convite → aceite → portal → ponto → escala → tarefa → comunicado → comissão', () => {
  it('cadeia completa do funcionário novo até a comissão do checkout', async () => {
    const { app, repo, checkout, bearerLogin, advanceMinutes } = harness()
    const manager = await bearerLogin('gerente@bar.com', 'senha-gerente')

    // 1) Convite: gerente cadastra o garçom; nasce 'invited' com token único.
    const created = await app.inject({
      method: 'POST', url: '/api/equipe/employees', headers: auth(manager),
      payload: { name: 'Lucas Garçom', email: 'lucas@bar.com', roleId: 'waiter', schedule },
    })
    expect(created.statusCode).toBe(201)
    const employeeId = created.json().employee.id as string
    expect(created.json().employee).toMatchObject({ status: 'invited', email: 'lucas@bar.com' })
    const inviteToken = created.json().invite.inviteToken as string
    expect(inviteToken).toBeTruthy()
    expect(created.json().invite.inviteExpiresAt).toBe('2027-01-05T20:00:00.000Z')

    // Antes do aceite não há login (sem senha, status convidado).
    const earlyLogin = await app.inject({
      method: 'POST', url: '/api/equipe/login',
      payload: { tenant: SLUG, email: 'lucas@bar.com', password: WAITER_PASSWORD },
    })
    expect(earlyLogin.statusCode).toBe(401)

    // 2) Aceite: senha fraca e token errado falham sem consumir o convite.
    const weak = await app.inject({
      method: 'POST', url: '/api/equipe/convite/aceitar',
      payload: { tenant: SLUG, token: inviteToken, password: 'fraca' },
    })
    expect(weak.statusCode).toBe(400)
    const wrongToken = await app.inject({
      method: 'POST', url: '/api/equipe/convite/aceitar',
      payload: { tenant: SLUG, token: 'token-errado-abcdefghijklmnop', password: WAITER_PASSWORD },
    })
    expect(wrongToken.statusCode).toBe(400)

    const accepted = await app.inject({
      method: 'POST', url: '/api/equipe/convite/aceitar',
      payload: { tenant: SLUG, token: inviteToken, password: WAITER_PASSWORD },
    })
    expect(accepted.statusCode).toBe(200)
    expect(accepted.json()).toEqual({ ok: true })
    // Uso único: reusar o mesmo token falha.
    const reuse = await app.inject({
      method: 'POST', url: '/api/equipe/convite/aceitar',
      payload: { tenant: SLUG, token: inviteToken, password: WAITER_PASSWORD },
    })
    expect(reuse.statusCode).toBe(400)
    expect(repo.snapshot(TENANT)?.team.employees.find((e) => e.id === employeeId)?.status)
      .toBe('active')

    // 3) Login individual por cookie HttpOnly + CSRF (caminho do navegador).
    const login = await app.inject({
      method: 'POST', url: '/api/equipe/login',
      payload: { tenant: SLUG, email: 'lucas@bar.com', password: WAITER_PASSWORD },
    })
    expect(login.statusCode).toBe(200)
    expect(login.json().employee.id).toBe(employeeId)
    expect(login.json().sections.map((s: { key: string }) => s.key)).toContain('escala')
    const cookie = String(login.headers['set-cookie']).split(';')[0]
    const csrf = login.json().csrfToken as string
    const waiterCookie = { cookie, 'x-csrf-token': csrf }

    // 4) Portal inicial: só dados próprios (vazios), sem faturamento geral.
    const portal0 = await app.inject({ method: 'GET', url: '/api/equipe/portal', headers: { cookie } })
    expect(portal0.statusCode).toBe(200)
    expect(portal0.json()).toMatchObject({
      blocked: false,
      employee: { id: employeeId, name: 'Lucas Garçom', roleId: 'waiter' },
      timeEntries: [], tasks: [], announcements: [],
      performance: { establishmentRevenueCents: null, ownCashCents: null },
      commissions: { entries: [], totalCents: 0 },
    })
    expect(portal0.json().shifts).toEqual([])

    // 5) Ponto operacional: entrada → intervalo → saída, horário do servidor.
    const punch = async (kind: string, key: string) => {
      const response = await app.inject({
        method: 'POST', url: '/api/equipe/ponto', headers: waiterCookie,
        payload: { kind, clientAt: '2026-12-29T10:00:00.000Z', idempotencyKey: key },
      })
      expect(response.statusCode).toBe(201)
      return response.json()
    }
    const clockIn = await punch('clock_in', 'e2e-entrada')
    expect(clockIn.entry.serverAt).toBe(START.toISOString())
    expect(clockIn.aviso).toContain('Não é relógio eletrônico homologado')
    // Repetir a mesma chave é idempotente, não duplica a batida.
    const duplicatePunch = await app.inject({
      method: 'POST', url: '/api/equipe/ponto', headers: waiterCookie,
      payload: { kind: 'clock_in', clientAt: START.toISOString(), idempotencyKey: 'e2e-entrada' },
    })
    expect(duplicatePunch.statusCode).toBe(200)
    expect(duplicatePunch.json().duplicate).toBe(true)

    advanceMinutes(120)
    await punch('break_start', 'e2e-intervalo-inicio')
    advanceMinutes(30)
    await punch('break_end', 'e2e-intervalo-fim')
    advanceMinutes(210)
    await punch('clock_out', 'e2e-saida')

    const ponto = await app.inject({ method: 'GET', url: '/api/equipe/ponto', headers: { cookie } })
    expect(ponto.json().entries).toHaveLength(4)
    expect(ponto.json().entries.every((e: { employeeId: string }) => e.employeeId === employeeId)).toBe(true)
    expect(ponto.json().workedMinutes).toBe(330) // 6h de turno - 30min de intervalo

    // 6) Escala: gerente escala Lucas e Ana; Lucas só vê a própria.
    const shift = await app.inject({
      method: 'POST', url: '/api/equipe/escalas', headers: auth(manager),
      payload: { employeeId, date: '2026-12-30', start: '17:00', end: '23:00' },
    })
    expect(shift.statusCode).toBe(201)
    const colleagueShift = await app.inject({
      method: 'POST', url: '/api/equipe/escalas', headers: auth(manager),
      payload: { employeeId: 'wai-2', date: '2026-12-30', start: '17:00', end: '23:00' },
    })
    expect(colleagueShift.statusCode).toBe(201)
    // Garçom não monta escala.
    expect((await app.inject({
      method: 'POST', url: '/api/equipe/escalas', headers: waiterCookie,
      payload: { employeeId, date: '2026-12-31', start: '17:00', end: '23:00' },
    })).statusCode).toBe(403)

    const escalas = await app.inject({ method: 'GET', url: '/api/equipe/escalas', headers: { cookie } })
    expect(escalas.json().shifts).toHaveLength(1)
    expect(escalas.json().shifts[0]).toMatchObject({
      id: shift.json().shift.id, employeeId, date: '2026-12-30', status: 'scheduled',
    })

    // 7) Tarefas: uma pessoal com confirmação e uma do cargo garçom.
    const task = await app.inject({
      method: 'POST', url: '/api/equipe/tarefas', headers: auth(manager),
      payload: {
        title: 'Repor guardanapos', assignee: { type: 'employee', id: employeeId },
        dueAt: '2026-12-30T04:00:00.000Z', requiresConfirmation: true,
      },
    })
    expect(task.statusCode).toBe(201)
    const taskId = task.json().task.id as string
    const roleTask = await app.inject({
      method: 'POST', url: '/api/equipe/tarefas', headers: auth(manager),
      payload: {
        title: 'Conferir mesas do salão', assignee: { type: 'role', id: 'waiter' },
        dueAt: '2026-12-30T04:00:00.000Z',
      },
    })
    expect(roleTask.statusCode).toBe(201)

    const tarefas = await app.inject({ method: 'GET', url: '/api/equipe/tarefas', headers: { cookie } })
    expect(tarefas.json().tasks.map((t: { title: string }) => t.title).sort())
      .toEqual(['Conferir mesas do salão', 'Repor guardanapos'])

    expect((await app.inject({
      method: 'POST', url: `/api/equipe/tarefas/${taskId}/start`, headers: waiterCookie, payload: {},
    })).statusCode).toBe(200)
    const completed = await app.inject({
      method: 'POST', url: `/api/equipe/tarefas/${taskId}/complete`, headers: waiterCookie, payload: {},
    })
    expect(completed.json().task.status).toBe('awaiting_confirmation')
    // Quem concluiu não confirma a própria tarefa.
    expect((await app.inject({
      method: 'POST', url: `/api/equipe/tarefas/${taskId}/confirm`, headers: waiterCookie, payload: {},
    })).statusCode).toBe(403)
    const confirmed = await app.inject({
      method: 'POST', url: `/api/equipe/tarefas/${taskId}/confirm`, headers: auth(manager), payload: {},
    })
    expect(confirmed.json().task.status).toBe('completed')

    // 8) Comunicado para o cargo garçom + leitura confirmada.
    const announcement = await app.inject({
      method: 'POST', url: '/api/equipe/comunicados', headers: auth(manager),
      payload: {
        title: 'Reunião de equipe', body: 'Amanhã às 16h, antes do turno.',
        audience: { type: 'role', id: 'waiter' }, requiresReadConfirmation: true,
      },
    })
    expect(announcement.statusCode).toBe(201)
    const announcementId = announcement.json().announcement.id as string

    const comunicados = await app.inject({
      method: 'GET', url: '/api/equipe/comunicados', headers: { cookie },
    })
    expect(comunicados.json().announcements.map((a: { id: string }) => a.id))
      .toEqual([announcementId])
    const read = await app.inject({
      method: 'POST', url: `/api/equipe/comunicados/${announcementId}/read`,
      headers: waiterCookie, payload: {},
    })
    expect(read.json()).toMatchObject({ ok: true, duplicate: false })
    const readAgain = await app.inject({
      method: 'POST', url: `/api/equipe/comunicados/${announcementId}/read`,
      headers: waiterCookie, payload: {},
    })
    expect(readAgain.json()).toMatchObject({ ok: true, duplicate: true })
    const report = await app.inject({
      method: 'GET', url: `/api/equipe/comunicados/${announcementId}/read-report`,
      headers: auth(manager),
    })
    expect(report.json().read).toContain(employeeId)
    expect(report.json().pending).toContain('wai-2')

    // 9) Comissão: regra do gerente + venda paga no checkout (atendente único).
    const rule = await app.inject({
      method: 'POST', url: '/api/equipe/comissoes/regras', headers: auth(manager),
      payload: {
        target: { type: 'employee', id: employeeId }, kind: 'percent', percent: 10,
        effectiveFrom: '2026-12-01T00:00:00.000Z',
      },
    })
    expect(rule.statusCode).toBe(201)
    // Garçom não cria a própria regra.
    expect((await app.inject({
      method: 'POST', url: '/api/equipe/comissoes/regras', headers: waiterCookie,
      payload: {
        target: { type: 'employee', id: employeeId }, kind: 'percent', percent: 50,
        effectiveFrom: '2026-12-01T00:00:00.000Z',
      },
    })).statusCode).toBe(403)

    const order = {
      id: 'order-e2e-1', attendantName: 'lucas garcom',
      totalCents: 10000, closedAt: '2026-12-30T02:00:00.000Z',
    }
    const applied = await checkout(order)
    expect(applied).toEqual({
      applied: true, entryId: 'commission-order-e2e-1', employeeId, amountCents: 1000,
    })
    // Reenvio do mesmo checkout (sync repetido) não duplica a comissão.
    expect(await checkout(order)).toEqual({ applied: false, reason: 'duplicate' })
    expect(repo.snapshot(TENANT)?.comissoes.entries).toHaveLength(1)

    const period = 'from=2026-12-01T00:00:00.000Z&to=2027-01-01T00:00:00.000Z'
    const resumo = await app.inject({
      method: 'GET', url: `/api/equipe/comissoes/resumo?${period}`, headers: { cookie },
    })
    expect(resumo.statusCode).toBe(200)
    expect(resumo.json()).toMatchObject({
      employeeId, accruedCents: 1000, netCents: 1000, salesCount: 1,
    })

    // 10) Portal final reflete a cadeia inteira, só com dados do Lucas.
    const portal = await app.inject({ method: 'GET', url: '/api/equipe/portal', headers: { cookie } })
    expect(portal.statusCode).toBe(200)
    const body = portal.json()
    expect(body.timeEntries.map((e: { kind: string }) => e.kind).sort())
      .toEqual(['entrada', 'intervalo_fim', 'intervalo_inicio', 'saida'])
    expect(body.shifts).toEqual([expect.objectContaining({
      id: shift.json().shift.id, employeeId, date: '2026-12-30',
      start: '17:00', end: '23:00', kind: 'work', status: 'scheduled',
    })])
    expect(body.tasks.map((t: { title: string; status: string }) => [t.title, t.status]).sort())
      .toEqual([
        ['Conferir mesas do salão', 'aberta'],
        ['Repor guardanapos', 'concluida'],
      ])
    expect(body.announcements.map((a: { title: string }) => a.title))
      .toEqual(['Reunião de equipe'])
    expect(body.commissions).toMatchObject({ totalCents: 1000 })
    expect(body.commissions.entries).toHaveLength(1)
    expect(body.performance.establishmentRevenueCents).toBeNull()
    expect(JSON.stringify(body)).not.toContain('Ana Garçonete')

    // Auditoria registra a cadeia, na ordem, sem buracos.
    const actions = repo.snapshot(TENANT)!.audit.map((event) => event.action)
    for (const expected of [
      'employee.created', 'employee.invite_issued', 'employee.invite_accepted',
      'commission.accrued',
    ]) {
      expect(actions).toContain(expected)
    }
    expect(actions.indexOf('employee.created'))
      .toBeLessThan(actions.indexOf('employee.invite_accepted'))
    expect(actions.at(-1)).toBe('commission.accrued')
  })
})
