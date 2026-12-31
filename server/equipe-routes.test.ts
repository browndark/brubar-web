import Fastify, { type FastifyInstance } from 'fastify'
import { afterEach, describe, expect, it } from 'vitest'
import { SYSTEM_ROLES, type Actor } from '../src/domain/equipe.ts'
import {
  createEmployee, type TeamState, type WorkSchedule,
} from '../src/domain/equipe-funcionarios.ts'
import {
  EquipeConcurrencyError, InMemoryEquipeRepository, applyEquipeSaleCommission, createEmployeeToken,
  createEquipeAggregate, equipeFeatureGate, registerEquipeRoutes,
  verifyEmployeeToken, type EquipeAggregate, type EquipeRoutesDeps,
  type EquipeTenantContext,
} from './equipe-routes.ts'

const SECRET = 'segredo-de-teste-com-mais-de-32-caracteres'
const NOW = new Date('2026-12-29T22:00:00.000Z')
const schedule: WorkSchedule = {
  dailyHours: 6, weeklyHours: 36, shiftStart: '17:00', shiftEnd: '23:00',
  breakMinutes: 30, daysOfWeek: [1, 2, 3, 4, 5, 6],
}
const role = (id: string) => SYSTEM_ROLES.find((r) => r.id === id)!
const ownerActor: Actor = { employeeId: 'own-1', role: role('owner'), active: true }

function seedAggregate(): EquipeAggregate {
  const aggregate = createEquipeAggregate('tenant-1')
  let team: TeamState = aggregate.team
  const add = (id: string, name: string, email: string, roleId: string, active = true) => {
    team = createEmployee(ownerActor, team, { id, name, email, roleId, schedule }, NOW.toISOString()).state
    if (active) team = activate(team, id)
  }
  add('own-1', 'Bruno Dono', 'dono@bar.com', 'owner')
  add('mgr-1', 'Maria Gerente', 'gerente@bar.com', 'manager')
  add('wai-1', 'Lucas Garçom', 'lucas@bar.com', 'waiter')
  add('wai-2', 'Ana Garçonete', 'ana@bar.com', 'waiter')
  add('cas-1', 'Caio Caixa', 'caixa@bar.com', 'cashier')
  add('inv-1', 'Igor Convidado', 'igor@bar.com', 'waiter', false)
  add('inv-own', 'Olga Dona Convidada', 'olga@bar.com', 'owner', false)
  return { ...aggregate, team }
}

const PASSWORDS: Record<string, string> = {
  'dono@bar.com': 'senha-dono', 'gerente@bar.com': 'senha-gerente',
  'lucas@bar.com': 'senha-lucas', 'ana@bar.com': 'senha-ana',
  'caixa@bar.com': 'senha-caixa', 'igor@bar.com': 'senha-igor',
}

type Harness = {
  app: FastifyInstance
  repo: InMemoryEquipeRepository
  context: EquipeTenantContext
  setNow: (date: Date) => void
  login: (email: string) => Promise<string>
}

const apps: FastifyInstance[] = []
afterEach(async () => {
  await Promise.all(apps.splice(0).map((app) => app.close()))
})

function harness(overrides: Partial<EquipeRoutesDeps> = {}): Harness {
  const repo = new InMemoryEquipeRepository([seedAggregate()])
  const context: EquipeTenantContext = {
    tenantId: 'tenant-1', planName: 'Premium',
    featureStatus: 'AVAILABLE', subscriptionActive: true,
  }
  let currentNow = NOW
  const app = Fastify()
  apps.push(app)
  registerEquipeRoutes(app, {
    tokenSecret: SECRET,
    repository: repo,
    nodeEnv: 'test',
    now: () => currentNow,
    resolveTenantContext: async () => context,
    resolveTenantForLogin: async (identifier) => (identifier === 'bar-do-bruno' ? context : null),
    resolveBootstrapOwner: async (request) => {
      const kind = request.headers['x-test-owner']
      if (kind === 'owner') return { employeeId: 'bootstrap-owner', role: role('owner'), active: true }
      if (kind === 'manager') return { employeeId: 'bootstrap-manager', role: role('manager'), active: true }
      return null
    },
    verifyEmployeeCredentials: async (_context, email, password) => {
      const employee = repo.snapshot('tenant-1')?.team.employees.find((e) => e.email === email)
      if (!employee || PASSWORDS[email] !== password) return null
      return { employeeId: employee.id, sessionVersion: employee.sessionVersion }
    },
    ...overrides,
  })
  const login = async (email: string) => {
    const response = await app.inject({
      method: 'POST', url: '/api/equipe/login',
      headers: { 'x-equipe-token-delivery': 'bearer' },
      payload: { tenant: 'bar-do-bruno', email, password: PASSWORDS[email] },
    })
    expect(response.statusCode).toBe(200)
    return response.json().token as string
  }
  return { app, repo, context, setNow: (date) => { currentNow = date }, login }
}

const auth = (token: string) => ({ authorization: `Bearer ${token}` })

// Ativação de fixture: em produção quem ativa é o aceite do convite
// (senha definida); reactivateEmployee só vale para desativado.
const activate = (state: TeamState, id: string): TeamState => ({
  ...state,
  employees: state.employees.map((e) => (e.id === id ? { ...e, status: 'active' as const } : e)),
})

describe('gate de entitlement (Premium + FUTURE)', () => {
  it('Premium + AVAILABLE libera; Pro e DISABLED bloqueiam', () => {
    expect(equipeFeatureGate({ planName: 'Premium', featureStatus: 'AVAILABLE' }).allowed).toBe(true)
    expect(equipeFeatureGate({ planName: 'Pro', featureStatus: 'AVAILABLE' }))
      .toMatchObject({ allowed: false, status: 403, code: 'FEATURE_NOT_ENTITLED' })
    expect(equipeFeatureGate({ planName: 'Premium', featureStatus: 'DISABLED', nodeEnv: 'development', allowFutureFeature: true }))
      .toMatchObject({ allowed: false, code: 'FEATURE_NOT_AVAILABLE' })
    expect(equipeFeatureGate({ planName: 'Premium', featureStatus: 'AVAILABLE', subscriptionActive: false }))
      .toMatchObject({ allowed: false, status: 402 })
  })

  it('FUTURE bloqueia em produção mesmo com flag; fora dela só com flag', () => {
    expect(equipeFeatureGate({ planName: 'Premium', featureStatus: 'FUTURE', nodeEnv: 'production', allowFutureFeature: true }).allowed).toBe(false)
    expect(equipeFeatureGate({ planName: 'Premium', featureStatus: 'FUTURE', nodeEnv: 'development' }).allowed).toBe(false)
    expect(equipeFeatureGate({ planName: 'Premium', featureStatus: 'FUTURE', nodeEnv: 'development', allowFutureFeature: true }).allowed).toBe(true)
    expect(equipeFeatureGate({ planName: 'Pro', featureStatus: 'FUTURE', nodeEnv: 'development', allowFutureFeature: true }).allowed).toBe(false)
    expect(equipeFeatureGate({ planName: 'Premium', nodeEnv: 'development' }).allowed).toBe(false)
  })

  it('rota responde 403 FEATURE_NOT_AVAILABLE com FUTURE em produção', async () => {
    const { app, context, login } = harness({ nodeEnv: 'production', allowFutureFeature: true })
    const token = await login('lucas@bar.com')
    context.featureStatus = 'FUTURE'
    const response = await app.inject({ method: 'GET', url: '/api/equipe/me', headers: auth(token) })
    expect(response.statusCode).toBe(403)
    expect(response.json()).toMatchObject({ code: 'FEATURE_NOT_AVAILABLE', feature: 'brubar_equipe' })
  })

  it('homologação local: FUTURE + flag fora de produção abre só Premium', async () => {
    const { app, context, login } = harness({ nodeEnv: 'development', allowFutureFeature: true })
    context.featureStatus = 'FUTURE'
    const token = await login('lucas@bar.com')
    const ok = await app.inject({ method: 'GET', url: '/api/equipe/me', headers: auth(token) })
    expect(ok.statusCode).toBe(200)
    context.planName = 'Pro'
    const blocked = await app.inject({ method: 'GET', url: '/api/equipe/me', headers: auth(token) })
    expect(blocked.statusCode).toBe(403)
    expect(blocked.json().code).toBe('FEATURE_NOT_ENTITLED')
  })

  it('sem segredo válido, rota falha fechada com 503', async () => {
    const { app } = harness({ tokenSecret: 'curto' })
    const response = await app.inject({ method: 'GET', url: '/api/equipe/me' })
    expect(response.statusCode).toBe(503)
    expect(response.json().code).toBe('EQUIPE_NOT_CONFIGURED')
  })
})

describe('login individual do funcionário', () => {
  it('cookie HttpOnly + CSRF; mutação por cookie sem CSRF é 403', async () => {
    const { app } = harness()
    const login = await app.inject({
      method: 'POST', url: '/api/equipe/login',
      payload: { tenant: 'bar-do-bruno', email: 'lucas@bar.com', password: 'senha-lucas' },
    })
    expect(login.statusCode).toBe(200)
    expect(login.json().token).toBeUndefined()
    const setCookie = String(login.headers['set-cookie'])
    expect(setCookie).toContain('HttpOnly')
    expect(setCookie).toContain('Path=/api/equipe')
    const cookie = setCookie.split(';')[0]
    const csrf = login.json().csrfToken as string

    const me = await app.inject({ method: 'GET', url: '/api/equipe/me', headers: { cookie } })
    expect(me.statusCode).toBe(200)
    expect(me.json().employee.email).toBe('lucas@bar.com')
    expect(me.json().employee.sessionVersion).toBeUndefined()

    const payload = { kind: 'clock_in', clientAt: NOW.toISOString(), idempotencyKey: 'k1' }
    const semCsrf = await app.inject({ method: 'POST', url: '/api/equipe/ponto', headers: { cookie }, payload })
    expect(semCsrf.statusCode).toBe(403)
    const comCsrf = await app.inject({
      method: 'POST', url: '/api/equipe/ponto',
      headers: { cookie, 'x-csrf-token': csrf }, payload,
    })
    expect(comCsrf.statusCode).toBe(201)
  })

  it('falha genérica: senha errada, e-mail inexistente, convidado e tenant errado iguais', async () => {
    const { app } = harness()
    const attempts = [
      { tenant: 'bar-do-bruno', email: 'lucas@bar.com', password: 'errada' },
      { tenant: 'bar-do-bruno', email: 'ninguem@bar.com', password: 'senha-lucas' },
      { tenant: 'bar-do-bruno', email: 'igor@bar.com', password: 'senha-igor' },
      { tenant: 'outro-bar', email: 'lucas@bar.com', password: 'senha-lucas' },
    ]
    for (const payload of attempts) {
      const response = await app.inject({ method: 'POST', url: '/api/equipe/login', payload })
      expect(response.statusCode).toBe(401)
      expect(response.json()).toEqual({ error: 'E-mail ou senha inválidos.' })
    }
  })

  it('rate limit de login responde 429', async () => {
    const { app } = harness()
    let status = 0
    for (let i = 0; i < 11; i += 1) {
      const response = await app.inject({
        method: 'POST', url: '/api/equipe/login',
        payload: { tenant: 'bar-do-bruno', email: 'lucas@bar.com', password: 'errada' },
      })
      status = response.statusCode
    }
    expect(status).toBe(429)
  })

  it('token adulterado, expirado e de outro tenant são 401', async () => {
    const { app, login, setNow } = harness()
    const token = await login('lucas@bar.com')
    const [payload, signature] = token.split('.')
    const tampered = `${payload}.${signature.slice(0, -2)}aa`
    expect((await app.inject({ method: 'GET', url: '/api/equipe/me', headers: auth(tampered) })).statusCode).toBe(401)

    const otherTenant = createEmployeeToken(SECRET, {
      tenantId: 'tenant-2', employeeId: 'wai-1', sessionVersion: 2,
    }, { now: NOW.getTime() }).token
    expect((await app.inject({ method: 'GET', url: '/api/equipe/me', headers: auth(otherTenant) })).statusCode).toBe(401)

    setNow(new Date(NOW.getTime() + 13 * 60 * 60 * 1000))
    expect((await app.inject({ method: 'GET', url: '/api/equipe/me', headers: auth(token) })).statusCode).toBe(401)
    expect(verifyEmployeeToken('outro-segredo-com-mais-de-32-caracteres', token, NOW.getTime())).toBeUndefined()
  })

  it('logout revoga a sessão (versão sobe, token antigo morre)', async () => {
    const { app, login } = harness()
    const token = await login('lucas@bar.com')
    const logout = await app.inject({ method: 'POST', url: '/api/equipe/logout', headers: auth(token), payload: {} })
    expect(logout.statusCode).toBe(200)
    expect((await app.inject({ method: 'GET', url: '/api/equipe/me', headers: auth(token) })).statusCode).toBe(401)
  })
})

describe('RBAC nas rotas (assertCan + domínio)', () => {
  it('garçom não lista equipe, não cria funcionário nem vê comissão do time', async () => {
    const { app, login } = harness()
    const waiter = await login('lucas@bar.com')
    expect((await app.inject({ method: 'GET', url: '/api/equipe/team', headers: auth(waiter) })).statusCode).toBe(403)
    const create = await app.inject({
      method: 'POST', url: '/api/equipe/employees', headers: auth(waiter),
      payload: { name: 'Novo', email: 'novo@bar.com', roleId: 'waiter', schedule },
    })
    expect(create.statusCode).toBe(403)
    const period = 'from=2026-12-01T00:00:00.000Z&to=2027-01-01T00:00:00.000Z'
    expect((await app.inject({ method: 'GET', url: `/api/equipe/comissoes/time?${period}`, headers: auth(waiter) })).statusCode).toBe(403)
    expect((await app.inject({ method: 'GET', url: `/api/equipe/comissoes/resumo?${period}`, headers: auth(waiter) })).statusCode).toBe(200)
    expect((await app.inject({ method: 'GET', url: `/api/equipe/comissoes/resumo?${period}&employeeId=wai-2`, headers: auth(waiter) })).statusCode).toBe(403)
    expect((await app.inject({ method: 'GET', url: `/api/equipe/desempenho?${period}&employeeId=wai-2`, headers: auth(waiter) })).statusCode).toBe(403)
  })

  it('gerente cria funcionário convidado com auditoria; e-mail duplicado é 409', async () => {
    const { app, repo, login } = harness()
    const manager = await login('gerente@bar.com')
    const payload = { name: 'Novo Garçom', email: 'novo@bar.com', roleId: 'waiter', schedule }
    const created = await app.inject({ method: 'POST', url: '/api/equipe/employees', headers: auth(manager), payload })
    expect(created.statusCode).toBe(201)
    expect(created.json().employee.status).toBe('invited')
    const snapshot = repo.snapshot('tenant-1')!
    expect(snapshot.version).toBe(1)
    expect(snapshot.audit.at(-1)).toMatchObject({ action: 'employee.created', actorEmployeeId: 'mgr-1' })
    const duplicate = await app.inject({ method: 'POST', url: '/api/equipe/employees', headers: auth(manager), payload })
    expect(duplicate.statusCode).toBe(409)
  })

  it('gerente não concede permissão acima da própria; permissão inventada é 400', async () => {
    const { app, login } = harness()
    const manager = await login('gerente@bar.com')
    const escalation = await app.inject({
      method: 'POST', url: '/api/equipe/roles', headers: auth(manager),
      payload: { name: 'Quase Dono', permissions: ['tables.view', 'prices.change'] },
    })
    expect(escalation.statusCode).toBe(403)
    const invented = await app.inject({
      method: 'POST', url: '/api/equipe/roles', headers: auth(manager),
      payload: { name: 'Inventado', permissions: ['admin.godmode'] },
    })
    expect(invented.statusCode).toBe(400)
  })

  it('campo extra de escalonamento (establishmentId/employeeId/status) é 400', async () => {
    const { app, login } = harness()
    const manager = await login('gerente@bar.com')
    const response = await app.inject({
      method: 'POST', url: '/api/equipe/employees', headers: auth(manager),
      payload: {
        name: 'Invasor', email: 'invasor@bar.com', roleId: 'owner', schedule,
        establishmentId: 'tenant-2', status: 'active',
      },
    })
    expect(response.statusCode).toBe(400)
    const waiter = await login('lucas@bar.com')
    const ponto = await app.inject({
      method: 'POST', url: '/api/equipe/ponto', headers: auth(waiter),
      payload: { kind: 'clock_in', clientAt: NOW.toISOString(), idempotencyKey: 'x', employeeId: 'wai-2' },
    })
    expect(ponto.statusCode).toBe(400)
  })

  it('bootstrap owner gerencia, mas não registra ponto nem abre portal; não-dono é 401', async () => {
    const { app } = harness()
    const team = await app.inject({ method: 'GET', url: '/api/equipe/team', headers: { 'x-test-owner': 'owner' } })
    expect(team.statusCode).toBe(200)
    const created = await app.inject({
      method: 'POST', url: '/api/equipe/employees', headers: { 'x-test-owner': 'owner' },
      payload: { name: 'Primeiro', email: 'primeiro@bar.com', roleId: 'manager', schedule },
    })
    expect(created.statusCode).toBe(201)
    const ponto = await app.inject({
      method: 'POST', url: '/api/equipe/ponto', headers: { 'x-test-owner': 'owner' },
      payload: { kind: 'clock_in', clientAt: NOW.toISOString(), idempotencyKey: 'boot' },
    })
    expect(ponto.statusCode).toBe(401)
    expect((await app.inject({ method: 'GET', url: '/api/equipe/portal', headers: { 'x-test-owner': 'owner' } })).statusCode).toBe(401)
    expect((await app.inject({ method: 'GET', url: '/api/equipe/team', headers: { 'x-test-owner': 'manager' } })).statusCode).toBe(401)
  })

  it('desativar e revogar sessões matam o token na hora', async () => {
    const { app, login } = harness()
    const manager = await login('gerente@bar.com')
    const waiter = await login('lucas@bar.com')
    const revoked = await app.inject({
      method: 'POST', url: '/api/equipe/employees/wai-1/revoke-sessions',
      headers: auth(manager), payload: {},
    })
    expect(revoked.statusCode).toBe(200)
    expect((await app.inject({ method: 'GET', url: '/api/equipe/me', headers: auth(waiter) })).statusCode).toBe(401)

    const waiter2 = await login('ana@bar.com')
    const deactivated = await app.inject({
      method: 'POST', url: '/api/equipe/employees/wai-2/deactivate',
      headers: auth(manager), payload: {},
    })
    expect(deactivated.statusCode).toBe(200)
    expect((await app.inject({ method: 'GET', url: '/api/equipe/me', headers: auth(waiter2) })).statusCode).toBe(401)
    // Convidado não reativa sem aceite/senha.
    const reactivateInvited = await app.inject({
      method: 'POST', url: '/api/equipe/employees/inv-1/reactivate',
      headers: auth(manager), payload: {},
    })
    expect(reactivateInvited.statusCode).toBe(409)
  })

  it('conflito de versão do repositório vira 409', async () => {
    const repo = new InMemoryEquipeRepository([seedAggregate()])
    const second = harness({
      repository: {
        load: (tenantId) => repo.load(tenantId),
        save: async () => { throw new EquipeConcurrencyError() },
      },
    })
    const manager = await second.login('gerente@bar.com')
    const response = await second.app.inject({
      method: 'POST', url: '/api/equipe/employees', headers: auth(manager),
      payload: { name: 'Conflito', email: 'conflito@bar.com', roleId: 'waiter', schedule },
    })
    expect(response.statusCode).toBe(409)
    expect(response.json().code).toBe('EQUIPE_CONFLICT')
  })
})

describe('ponto, escalas, tarefas e comunicados', () => {
  it('ponto online usa horário do servidor, é idempotente e valida sequência', async () => {
    const { app, login } = harness()
    const waiter = await login('lucas@bar.com')
    const payload = { kind: 'clock_in', clientAt: '2026-12-29T10:00:00.000Z', idempotencyKey: 'p1' }
    const first = await app.inject({ method: 'POST', url: '/api/equipe/ponto', headers: auth(waiter), payload })
    expect(first.statusCode).toBe(201)
    expect(first.json().entry.serverAt).toBe(NOW.toISOString())
    expect(first.json().aviso).toContain('Não é relógio eletrônico homologado')
    const duplicate = await app.inject({ method: 'POST', url: '/api/equipe/ponto', headers: auth(waiter), payload })
    expect(duplicate.statusCode).toBe(200)
    expect(duplicate.json().duplicate).toBe(true)
    const invalid = await app.inject({
      method: 'POST', url: '/api/equipe/ponto', headers: auth(waiter),
      payload: { kind: 'break_end', clientAt: NOW.toISOString(), idempotencyKey: 'p2' },
    })
    expect(invalid.statusCode).toBe(400)
    const list = await app.inject({ method: 'GET', url: '/api/equipe/ponto', headers: auth(waiter) })
    expect(list.json().entries).toHaveLength(1)
    expect(list.json().entries[0].employeeId).toBe('wai-1')
  })

  it('correção de ponto: funcionário pede, gerente aprova, ninguém aprova a própria', async () => {
    const { app, login } = harness()
    const waiter = await login('lucas@bar.com')
    const manager = await login('gerente@bar.com')
    const entry = (await app.inject({
      method: 'POST', url: '/api/equipe/ponto', headers: auth(waiter),
      payload: { kind: 'clock_in', clientAt: NOW.toISOString(), idempotencyKey: 'c1' },
    })).json().entry
    const correction = await app.inject({
      method: 'POST', url: '/api/equipe/ponto/correcoes', headers: auth(waiter),
      payload: { entryId: entry.id, proposedAt: '2026-12-29T21:30:00.000Z', reason: 'Esqueci de bater na chegada' },
    })
    expect(correction.statusCode).toBe(201)
    const correctionId = correction.json().correction.id
    const selfApprove = await app.inject({
      method: 'POST', url: `/api/equipe/ponto/correcoes/${correctionId}/decide`,
      headers: auth(waiter), payload: { approve: true },
    })
    expect(selfApprove.statusCode).toBe(403)
    const approved = await app.inject({
      method: 'POST', url: `/api/equipe/ponto/correcoes/${correctionId}/decide`,
      headers: auth(manager), payload: { approve: true },
    })
    expect(approved.statusCode).toBe(200)
    expect(approved.json().correction.status).toBe('approved')
  })

  it('escala exige schedules.configure e conflito é 409; troca completa o ciclo', async () => {
    const { app, login } = harness()
    const waiter = await login('lucas@bar.com')
    const manager = await login('gerente@bar.com')
    const shiftPayload = { employeeId: 'wai-1', date: '2026-12-30', start: '17:00', end: '23:00' }
    expect((await app.inject({ method: 'POST', url: '/api/equipe/escalas', headers: auth(waiter), payload: shiftPayload })).statusCode).toBe(403)
    const shift = await app.inject({ method: 'POST', url: '/api/equipe/escalas', headers: auth(manager), payload: shiftPayload })
    expect(shift.statusCode).toBe(201)
    const conflict = await app.inject({ method: 'POST', url: '/api/equipe/escalas', headers: auth(manager), payload: shiftPayload })
    expect(conflict.statusCode).toBe(409)

    const swap = await app.inject({
      method: 'POST', url: '/api/equipe/escalas/trocas', headers: auth(waiter),
      payload: { shiftId: shift.json().shift.id, targetId: 'wai-2', reason: 'Compromisso familiar' },
    })
    expect(swap.statusCode).toBe(201)
    const ana = await login('ana@bar.com')
    const responded = await app.inject({
      method: 'POST', url: `/api/equipe/escalas/trocas/${swap.json().swap.id}/respond`,
      headers: auth(ana), payload: { accept: true },
    })
    expect(responded.json().swap.status).toBe('pending_manager')
    const decided = await app.inject({
      method: 'POST', url: `/api/equipe/escalas/trocas/${swap.json().swap.id}/decide`,
      headers: auth(manager), payload: { approve: true },
    })
    expect(decided.json().swap.status).toBe('approved')
  })

  it('tarefa: gerente atribui, garçom conclui, gerente confirma; comunicado com leitura', async () => {
    const { app, login } = harness()
    const manager = await login('gerente@bar.com')
    const waiter = await login('lucas@bar.com')
    const task = await app.inject({
      method: 'POST', url: '/api/equipe/tarefas', headers: auth(manager),
      payload: {
        title: 'Repor guardanapos', assignee: { type: 'employee', id: 'wai-1' },
        dueAt: '2026-12-30T02:00:00.000Z', requiresConfirmation: true,
      },
    })
    expect(task.statusCode).toBe(201)
    const taskId = task.json().task.id
    const ana = await login('ana@bar.com')
    expect((await app.inject({ method: 'POST', url: `/api/equipe/tarefas/${taskId}/start`, headers: auth(ana), payload: {} })).statusCode).toBe(403)
    expect((await app.inject({ method: 'POST', url: `/api/equipe/tarefas/${taskId}/start`, headers: auth(waiter), payload: {} })).statusCode).toBe(200)
    const completed = await app.inject({ method: 'POST', url: `/api/equipe/tarefas/${taskId}/complete`, headers: auth(waiter), payload: {} })
    expect(completed.json().task.status).toBe('awaiting_confirmation')
    const confirmed = await app.inject({ method: 'POST', url: `/api/equipe/tarefas/${taskId}/confirm`, headers: auth(manager), payload: {} })
    expect(confirmed.json().task.status).toBe('completed')

    const announcement = await app.inject({
      method: 'POST', url: '/api/equipe/comunicados', headers: auth(manager),
      payload: { title: 'Reunião', body: 'Amanhã às 16h', audience: { type: 'all', id: null } },
    })
    expect(announcement.statusCode).toBe(201)
    const announcementId = announcement.json().announcement.id
    expect((await app.inject({ method: 'POST', url: '/api/equipe/comunicados', headers: auth(waiter), payload: { title: 'X', body: 'Y', audience: { type: 'all', id: null } } })).statusCode).toBe(403)
    const read = await app.inject({ method: 'POST', url: `/api/equipe/comunicados/${announcementId}/read`, headers: auth(waiter), payload: {} })
    expect(read.json()).toMatchObject({ ok: true, duplicate: false })
    const report = await app.inject({ method: 'GET', url: `/api/equipe/comunicados/${announcementId}/read-report`, headers: auth(manager) })
    expect(report.json().read).toContain('wai-1')
    expect(report.json().pending).toContain('wai-2')
  })

  it('portal do garçom só traz dados próprios e faturamento nulo', async () => {
    const { app, login } = harness()
    const waiter = await login('lucas@bar.com')
    await app.inject({
      method: 'POST', url: '/api/equipe/ponto', headers: auth(waiter),
      payload: { kind: 'clock_in', clientAt: NOW.toISOString(), idempotencyKey: 'portal-1' },
    })
    const portal = await app.inject({ method: 'GET', url: '/api/equipe/portal', headers: auth(waiter) })
    expect(portal.statusCode).toBe(200)
    expect(portal.json().employee.id).toBe('wai-1')
    expect(portal.json().timeEntries).toHaveLength(1)
    expect(portal.json().performance.establishmentRevenueCents).toBeNull()
  })

  it('regra de comissão por rota; lançamento só pelo helper interno do checkout', async () => {
    const { app, repo, login } = harness()
    const manager = await login('gerente@bar.com')
    const waiter = await login('lucas@bar.com')
    const rule = await app.inject({
      method: 'POST', url: '/api/equipe/comissoes/regras', headers: auth(manager),
      payload: {
        target: { type: 'employee', id: 'wai-1' }, kind: 'percent', percent: 5,
        effectiveFrom: '2026-12-01T00:00:00.000Z',
      },
    })
    expect(rule.statusCode).toBe(201)
    expect((await app.inject({
      method: 'POST', url: '/api/equipe/comissoes/regras', headers: auth(waiter),
      payload: { target: { type: 'employee', id: 'wai-1' }, kind: 'percent', percent: 50, effectiveFrom: '2026-12-01T00:00:00.000Z' },
    })).statusCode).toBe(403)
    // Não existe rota para o cliente inventar venda/comissão.
    expect((await app.inject({ method: 'POST', url: '/api/equipe/comissoes/lancar', headers: auth(waiter), payload: {} })).statusCode).toBe(404)

    const aggregate = repo.snapshot('tenant-1')!
    const managerActor: Actor = { employeeId: 'mgr-1', role: role('manager'), active: true }
    const applied = applyEquipeSaleCommission(aggregate, managerActor, {
      id: 'sale-1', establishmentId: 'tenant-1', employeeId: 'wai-1',
      amountCents: 10000, status: 'paid', soldAt: NOW.toISOString(),
    }, NOW.toISOString())
    expect(applied.entryId).toBe('commission-sale-1')
    expect(applied.aggregate.comissoes.entries[0].amountCents).toBe(500)
  })
})

describe('convite do funcionário (emissão + aceite com senha)', () => {
  function inviteHarness() {
    const issued: { employeeId: string; token: string }[] = []
    const harnessResult = harness({
      issueEmployeeInvite: async (_context, employee) => {
        const token = `token-convite-${employee.id}-${issued.length + 1}-abcdefghij`
        issued.push({ employeeId: employee.id, token })
        return { inviteToken: token, inviteExpiresAt: '2027-01-05T22:00:00.000Z' }
      },
      acceptEmployeeInvite: async (_context, token, password) =>
        issued.some((entry) => entry.token === token) && password.length >= 8,
    })
    return { ...harnessResult, issued }
  }

  it('criar funcionário devolve o convite uma vez; reemissão só para convidado', async () => {
    const { app, login } = inviteHarness()
    const manager = await login('gerente@bar.com')
    const created = await app.inject({
      method: 'POST', url: '/api/equipe/employees', headers: auth(manager),
      payload: { name: 'Novo Garçom', email: 'novo@bar.com', roleId: 'waiter', schedule },
    })
    expect(created.statusCode).toBe(201)
    expect(created.json().invite.inviteToken).toContain('token-convite-')
    const employeeId = created.json().employee.id as string

    const reissued = await app.inject({
      method: 'POST', url: `/api/equipe/employees/${employeeId}/invite`,
      headers: auth(manager), payload: {},
    })
    expect(reissued.statusCode).toBe(200)
    expect(reissued.json().invite.inviteToken).toContain('-2-')

    // Funcionário ativo não recebe convite; garçom não emite.
    const waiter = await login('lucas@bar.com')
    expect((await app.inject({
      method: 'POST', url: '/api/equipe/employees/wai-1/invite',
      headers: auth(manager), payload: {},
    })).statusCode).toBe(409)
    expect((await app.inject({
      method: 'POST', url: `/api/equipe/employees/${employeeId}/invite`,
      headers: auth(waiter), payload: {},
    })).statusCode).toBe(403)
  })

  it('aceite exige gate, política de senha e token válido com erro genérico', async () => {
    const { app, context, issued } = inviteHarness()
    const managerToken = await (async () => {
      const login = await app.inject({
        method: 'POST', url: '/api/equipe/login',
        headers: { 'x-equipe-token-delivery': 'bearer' },
        payload: { tenant: 'bar-do-bruno', email: 'gerente@bar.com', password: PASSWORDS['gerente@bar.com'] },
      })
      return login.json().token as string
    })()
    await app.inject({
      method: 'POST', url: '/api/equipe/employees', headers: auth(managerToken),
      payload: { name: 'Novo Garçom', email: 'novo@bar.com', roleId: 'waiter', schedule },
    })
    const token = issued[0].token

    const weak = await app.inject({
      method: 'POST', url: '/api/equipe/convite/aceitar',
      payload: { tenant: 'bar-do-bruno', token, password: 'fraca' },
    })
    expect(weak.statusCode).toBe(400)
    expect(weak.json().error).toContain('senha')

    const wrongToken = await app.inject({
      method: 'POST', url: '/api/equipe/convite/aceitar',
      payload: { tenant: 'bar-do-bruno', token: 'token-errado-abcdefghijklmnop', password: 'SenhaForte1!' },
    })
    expect(wrongToken.statusCode).toBe(400)
    expect(wrongToken.json().error).toContain('Convite inválido ou expirado')

    const accepted = await app.inject({
      method: 'POST', url: '/api/equipe/convite/aceitar',
      payload: { tenant: 'bar-do-bruno', token, password: 'SenhaForte1!' },
    })
    expect(accepted.statusCode).toBe(200)
    expect(accepted.json()).toEqual({ ok: true })

    context.featureStatus = 'FUTURE'
    const blocked = await app.inject({
      method: 'POST', url: '/api/equipe/convite/aceitar',
      payload: { tenant: 'bar-do-bruno', token, password: 'SenhaForte1!' },
    })
    expect(blocked.statusCode).toBe(403)
    expect(blocked.json().code).toBe('FEATURE_NOT_AVAILABLE')
  })
})

describe('auditoria 2026-12-29 — escalonamento, senha, cache e abuso', () => {
  it('gerente não reemite convite de proprietário nem edita o dono; dono emite', async () => {
    let issuedFor = ''
    const { app, login } = harness({
      issueEmployeeInvite: async (_context, employee) => {
        issuedFor = employee.id
        return { inviteToken: 'token-convite-teste-123456', inviteExpiresAt: NOW.toISOString() }
      },
    })
    const manager = await login('gerente@bar.com')
    const blocked = await app.inject({
      method: 'POST', url: '/api/equipe/employees/inv-own/invite',
      headers: auth(manager), payload: {},
    })
    expect(blocked.statusCode).toBe(403)
    expect(issuedFor).toBe('')
    const editOwner = await app.inject({
      method: 'PATCH', url: '/api/equipe/employees/own-1',
      headers: auth(manager), payload: { email: 'invasor@bar.com' },
    })
    expect(editOwner.statusCode).toBe(403)
    const owner = await login('dono@bar.com')
    const allowed = await app.inject({
      method: 'POST', url: '/api/equipe/employees/inv-own/invite',
      headers: auth(owner), payload: {},
    })
    expect(allowed.statusCode).toBe(200)
    expect(issuedFor).toBe('inv-own')
  })

  it('troca da própria senha exige atual, política e revoga sessões; resposta é no-store', async () => {
    const changed: string[] = []
    const { app, login } = harness({
      changeEmployeePassword: async (_context, employee, current, next) => {
        if (PASSWORDS[employee.email] !== current) return false
        changed.push(next)
        return true
      },
    })
    const waiter = await login('lucas@bar.com')
    const wrong = await app.inject({
      method: 'POST', url: '/api/equipe/me/password', headers: auth(waiter),
      payload: { currentPassword: 'errada', newPassword: 'NovaSenha1!' },
    })
    expect(wrong.statusCode).toBe(401)
    const weak = await app.inject({
      method: 'POST', url: '/api/equipe/me/password', headers: auth(waiter),
      payload: { currentPassword: PASSWORDS['lucas@bar.com'], newPassword: 'fraca' },
    })
    expect(weak.statusCode).toBe(400)
    const ok = await app.inject({
      method: 'POST', url: '/api/equipe/me/password', headers: auth(waiter),
      payload: { currentPassword: PASSWORDS['lucas@bar.com'], newPassword: 'NovaSenha1!' },
    })
    expect(ok.statusCode).toBe(200)
    expect(ok.json()).toMatchObject({ ok: true, sessionsRevoked: true })
    expect(ok.headers['cache-control']).toBe('no-store')
    expect(changed).toEqual(['NovaSenha1!'])
    const me = await app.inject({ method: 'GET', url: '/api/equipe/me', headers: auth(waiter) })
    expect(me.headers['cache-control']).toBe('no-store')
  })

  it('mutação autenticada em excesso responde 429 com retry-after', async () => {
    const { InMemoryRateLimiter } = await import('./rate-limit.ts')
    const limiter = new InMemoryRateLimiter(() => NOW.getTime())
    for (let i = 0; i < 300; i += 1) limiter.check('equipe-mutation:tenant-1:wai-1', 300, 15 * 60_000)
    const { app, login } = harness({ mutationRateLimiter: limiter })
    const waiter = await login('lucas@bar.com')
    const blocked = await app.inject({
      method: 'POST', url: '/api/equipe/ponto', headers: auth(waiter),
      payload: {
        kind: 'clock_in', clientAt: NOW.toISOString(), source: 'online',
        idempotencyKey: 'carga-1',
      },
    })
    expect(blocked.statusCode).toBe(429)
    expect(blocked.headers['retry-after']).toBeTruthy()
  })
})

describe('leitura para as telas (me/CSRF, auditoria, regras)', () => {
  it('GET /me por cookie devolve o CSRF: recarregar a página não quebra mutação', async () => {
    const { app } = harness()
    const login = await app.inject({
      method: 'POST', url: '/api/equipe/login',
      payload: { tenant: 'bar-do-bruno', email: 'lucas@bar.com', password: 'senha-lucas' },
    })
    const cookie = String(login.headers['set-cookie']).split(';')[0]
    const me = await app.inject({ method: 'GET', url: '/api/equipe/me', headers: { cookie } })
    expect(me.statusCode).toBe(200)
    expect(me.json().csrfToken).toBe(login.json().csrfToken)
    const ponto = await app.inject({
      method: 'POST', url: '/api/equipe/ponto',
      headers: { cookie, 'x-csrf-token': me.json().csrfToken },
      payload: { kind: 'clock_in', clientAt: NOW.toISOString(), idempotencyKey: 'reload-1' },
    })
    expect(ponto.statusCode).toBe(201)
  })

  it('auditoria: gerente e bootstrap owner leem; garçom não', async () => {
    const { app, login } = harness()
    const manager = await login('gerente@bar.com')
    const waiter = await login('lucas@bar.com')

    const ok = await app.inject({ method: 'GET', url: '/api/equipe/auditoria', headers: auth(manager) })
    expect(ok.statusCode).toBe(200)
    expect(Array.isArray(ok.json().events)).toBe(true)
    expect(ok.json().total).toBe(ok.json().events.length)

    const bootstrap = await app.inject({
      method: 'GET', url: '/api/equipe/auditoria', headers: { 'x-test-owner': 'owner' },
    })
    expect(bootstrap.statusCode).toBe(200)

    const denied = await app.inject({ method: 'GET', url: '/api/equipe/auditoria', headers: auth(waiter) })
    expect(denied.statusCode).toBe(403)

    const anonymous = await app.inject({ method: 'GET', url: '/api/equipe/auditoria' })
    expect(anonymous.statusCode).toBe(401)
  })

  it('regras de comissão: quem configura/vê financeiro lê; garçom não', async () => {
    const { app, login } = harness()
    const manager = await login('gerente@bar.com')
    const waiter = await login('lucas@bar.com')

    const created = await app.inject({
      method: 'POST', url: '/api/equipe/comissoes/regras', headers: auth(manager),
      payload: {
        target: { type: 'role', id: 'waiter' }, kind: 'percent', percent: 5,
        effectiveFrom: '2026-12-01T00:00:00.000Z',
      },
    })
    expect(created.statusCode).toBe(201)

    const ok = await app.inject({ method: 'GET', url: '/api/equipe/comissoes/regras', headers: auth(manager) })
    expect(ok.statusCode).toBe(200)
    expect(ok.json().rules).toHaveLength(1)
    expect(ok.json().rules[0]).toMatchObject({ kind: 'percent', percent: 5, active: true })

    const denied = await app.inject({ method: 'GET', url: '/api/equipe/comissoes/regras', headers: auth(waiter) })
    expect(denied.statusCode).toBe(403)
    expect(denied.json().rules).toBeUndefined()
  })
})

describe('rota pública do funcionário — origem, rate por IP e isolamento', () => {
  it('login/aceite de origem estranha bloqueiam; origem web configurada passa', async () => {
    const { app } = harness({ publicAllowedOrigins: ['https://app.brubar.example'] })
    const payload = { tenant: 'bar-do-bruno', email: 'lucas@bar.com', password: 'senha-lucas' }
    const evil = await app.inject({
      method: 'POST', url: '/api/equipe/login',
      headers: { origin: 'https://evil.example' }, payload,
    })
    expect(evil.statusCode).toBe(403)
    expect(evil.json().code).toBe('ORIGIN_NOT_ALLOWED')
    expect(evil.headers['set-cookie']).toBeUndefined()

    const evilInvite = await app.inject({
      method: 'POST', url: '/api/equipe/convite/aceitar',
      headers: { origin: 'https://evil.example' },
      payload: { tenant: 'bar-do-bruno', token: 'token-convite-abcdefghij', password: 'SenhaForte1!' },
    })
    expect(evilInvite.statusCode).toBe(403)
    expect(evilInvite.json().code).toBe('ORIGIN_NOT_ALLOWED')

    // Web em outro domínio (lista do CORS) e slug em maiúsculas: entra.
    const ok = await app.inject({
      method: 'POST', url: '/api/equipe/login',
      headers: { origin: 'https://app.brubar.example' },
      payload: { ...payload, tenant: 'BAR-DO-BRUNO' },
    })
    expect(ok.statusCode).toBe(200)
    expect(String(ok.headers['set-cookie'])).toContain('brubar_equipe_session=')
  })

  it('rate por IP conta slug inexistente e rotação de e-mail', async () => {
    const { app } = harness()
    let lastStatus = 0
    for (let i = 0; i < 41; i += 1) {
      const response = await app.inject({
        method: 'POST', url: '/api/equipe/login',
        payload: { tenant: `slug-${i}`, email: `user${i}@bar.com`, password: 'errada' },
      })
      lastStatus = response.statusCode
      if (i < 40) expect(response.statusCode).toBe(401)
    }
    expect(lastStatus).toBe(429)
  })

  it('credencial/convite de um tenant não abrem outro tenant', async () => {
    const other: EquipeTenantContext = {
      tenantId: 'tenant-2', planName: 'Premium',
      featureStatus: 'AVAILABLE', subscriptionActive: true,
    }
    const seen: string[] = []
    const { app, context } = harness({
      resolveTenantForLogin: async (identifier) => {
        if (identifier === 'bar-do-bruno') return context
        if (identifier === 'outro-bar') return other
        return null
      },
      acceptEmployeeInvite: async (ctx, token) => {
        seen.push(ctx.tenantId)
        // Token só existe no tenant-1 (hash gravado no banco dele).
        return ctx.tenantId === 'tenant-1' && token === 'token-convite-tenant-1-abcdefghij'
      },
    })
    // Senha certa do tenant-1 informada no slug do tenant-2: genérico.
    const crossLogin = await app.inject({
      method: 'POST', url: '/api/equipe/login',
      payload: { tenant: 'outro-bar', email: 'lucas@bar.com', password: 'senha-lucas' },
    })
    expect(crossLogin.statusCode).toBe(401)
    expect(crossLogin.headers['set-cookie']).toBeUndefined()

    const crossInvite = await app.inject({
      method: 'POST', url: '/api/equipe/convite/aceitar',
      payload: {
        tenant: 'outro-bar', token: 'token-convite-tenant-1-abcdefghij',
        password: 'SenhaForte1!',
      },
    })
    expect(crossInvite.statusCode).toBe(400)
    expect(seen).toEqual(['tenant-2'])
  })

  it('logout em produção limpa o cookie com Secure', async () => {
    const { app, login } = harness({ nodeEnv: 'production' })
    const token = await login('lucas@bar.com')
    const logout = await app.inject({
      method: 'POST', url: '/api/equipe/logout', headers: auth(token), payload: {},
    })
    expect(logout.statusCode).toBe(200)
    const cleared = String(logout.headers['set-cookie'])
    expect(cleared).toContain('Max-Age=0')
    expect(cleared).toContain('Secure')
    expect(cleared).toContain('HttpOnly')
  })
})
