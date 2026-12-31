import { describe, expect, it, vi } from 'vitest'
import {
  createEquipeApi, executeEquipeAction, EquipeApiError,
} from './equipe-api'

type Call = { url: string; init: RequestInit }

function fakeFetch(response: () => Response | Promise<Response>) {
  const calls: Call[] = []
  const fetchFn = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
    calls.push({ url: String(url), init: init ?? {} })
    return response()
  })
  return { calls, fetchFn: fetchFn as unknown as typeof fetch }
}

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), {
  status, headers: { 'content-type': 'application/json' },
})

const schedule = {
  dailyHours: 6, weeklyHours: 36, shiftStart: '17:00', shiftEnd: '23:00',
  breakMinutes: 30, daysOfWeek: [1, 2, 3, 4, 5],
}

describe('equipe-api — escrita em /api/equipe/*', () => {
  it('criar funcionário/cargo/tarefa/comunicado/ponto bate nas rotas certas com sessão e CSRF', async () => {
    const { calls, fetchFn } = fakeFetch(() => json(201, { ok: true }))
    const api = createEquipeApi({ baseUrl: 'http://api.local/', csrfToken: 'csrf-123', fetchFn })

    await api.createEmployee({ name: 'Ana', email: 'ana@exemplo.local', roleId: 'waiter', schedule })
    await api.createRole({ name: 'Caixa noite', permissions: ['tables.view'] })
    await api.recordTimeEntry({
      kind: 'clock_in', clientAt: '2026-12-29T20:00:00.000Z', source: 'online', idempotencyKey: 'k-1',
    })
    await api.createTask({
      title: 'Conferir mesas', assignee: { type: 'employee', id: 'func-1' },
      dueAt: '2026-12-29T22:00:00.000Z',
    })
    await api.publishAnnouncement({
      title: 'Aviso', body: 'Texto', audience: { type: 'all', id: null },
    })

    expect(calls.map((c) => `${c.init.method} ${c.url}`)).toEqual([
      'POST http://api.local/api/equipe/employees',
      'POST http://api.local/api/equipe/roles',
      'POST http://api.local/api/equipe/ponto',
      'POST http://api.local/api/equipe/tarefas',
      'POST http://api.local/api/equipe/comunicados',
    ])
    for (const call of calls) {
      expect(call.init.credentials).toBe('include')
      expect(new Headers(call.init.headers).get('x-csrf-token')).toBe('csrf-123')
      expect(new Headers(call.init.headers).get('content-type')).toBe('application/json')
    }
    expect(JSON.parse(String(calls[0].init.body))).toMatchObject({ name: 'Ana', roleId: 'waiter' })
    expect(JSON.parse(String(calls[4].init.body)).audience).toEqual({ type: 'all', id: null })
  })

  it('ações por id escapam o id e mandam corpo {} quando não há payload', async () => {
    const { calls, fetchFn } = fakeFetch(() => json(200, { ok: true }))
    const api = createEquipeApi({ baseUrl: '', fetchFn })

    await api.deactivateEmployee('func/1')
    await api.decideTimeCorrection('corr-1', true)
    await api.deleteRole('cargo 1')
    await api.deactivateCommissionRule('regra-1')
    await api.issueEmployeeInvite('func-1')
    await api.changeOwnPassword('Atual1!', 'NovaSenha1!')

    expect(calls.map((c) => `${c.init.method} ${c.url}`)).toEqual([
      'POST /api/equipe/employees/func%2F1/deactivate',
      'POST /api/equipe/ponto/correcoes/corr-1/decide',
      'DELETE /api/equipe/roles/cargo%201',
      'POST /api/equipe/comissoes/regras/regra-1/deactivate',
      'POST /api/equipe/employees/func-1/invite',
      'POST /api/equipe/me/password',
    ])
    expect(calls[0].init.body).toBe('{}')
    expect(JSON.parse(String(calls[1].init.body))).toEqual({ approve: true })
    expect(calls[2].init.body).toBeUndefined()
  })

  it('erro do servidor vira EquipeApiError com mensagem, status e código — sem sucesso', async () => {
    const { fetchFn } = fakeFetch(() => json(403, {
      error: 'Brubar Equipe é exclusivo do plano Premium.',
      code: 'FEATURE_NOT_ENTITLED',
    }))
    const api = createEquipeApi({ baseUrl: '', fetchFn })
    const onSuccess = vi.fn()

    const outcome = await executeEquipeAction(
      () => api.createEmployee({ name: 'Ana', email: 'ana@exemplo.local', roleId: 'waiter', schedule }),
      onSuccess,
    )

    expect(outcome).toEqual({
      ok: false,
      error: 'Brubar Equipe é exclusivo do plano Premium.',
      status: 403,
      code: 'FEATURE_NOT_ENTITLED',
    })
    expect(onSuccess).not.toHaveBeenCalled()
  })

  it('detalhes de validação (400) entram na mensagem', async () => {
    const { fetchFn } = fakeFetch(() => json(400, {
      error: 'Dados inválidos.',
      details: [{ path: 'email', message: 'Invalid email' }],
    }))
    const api = createEquipeApi({ baseUrl: '', fetchFn })
    await expect(api.createRole({ name: 'X', permissions: [] }))
      .rejects.toMatchObject({ status: 400, message: 'Dados inválidos. (email: Invalid email)' })
  })

  it('falha de rede e 404 sem JSON não fingem sucesso', async () => {
    const network = createEquipeApi({
      baseUrl: '',
      fetchFn: (async () => { throw new TypeError('fetch failed') }) as unknown as typeof fetch,
    })
    const outcome = await executeEquipeAction(() => network.publishAnnouncement({
      title: 'Aviso', body: 'Texto', audience: { type: 'all', id: null },
    }))
    expect(outcome.ok).toBe(false)
    if (!outcome.ok) {
      expect(outcome.error).toContain('nada foi salvo')
      expect(outcome.code).toBe('NETWORK_ERROR')
    }

    const { fetchFn } = fakeFetch(() => new Response('Not Found', { status: 404 }))
    const api = createEquipeApi({ baseUrl: '', fetchFn })
    await expect(api.createTask({
      title: 'T', assignee: { type: 'role', id: 'waiter' }, dueAt: '2026-12-29T22:00:00.000Z',
    })).rejects.toBeInstanceOf(EquipeApiError)
  })

  it('sucesso só chama onSuccess depois do 2xx', async () => {
    const { fetchFn } = fakeFetch(() => json(201, { employee: { id: 'func-9' } }))
    const api = createEquipeApi({ baseUrl: '', fetchFn })
    const onSuccess = vi.fn()
    const outcome = await executeEquipeAction(
      () => api.createEmployee({ name: 'Ana', email: 'ana@exemplo.local', roleId: 'waiter', schedule }),
      onSuccess,
    )
    expect(outcome.ok).toBe(true)
    expect(onSuccess).toHaveBeenCalledTimes(1)
  })
})

describe('equipe-api — login, convite e leitura', () => {
  it('login/aceite/me/portal/leituras batem nas rotas certas', async () => {
    const { calls, fetchFn } = fakeFetch(() => json(200, { ok: true }))
    const api = createEquipeApi({ baseUrl: '', fetchFn })
    const period = { from: '2026-12-01T03:00:00.000Z', to: '2027-01-01T03:00:00.000Z' }

    await api.loginEmployee({ tenant: 'bar-do-bruno', email: 'ana@exemplo.local', password: 'Senha1!' })
    await api.acceptInvite({ tenant: 'bar-do-bruno', token: 'token-convite-123456', password: 'Senha1!' })
    await api.getMe()
    await api.getPortal()
    await api.getTeam()
    await api.getPonto()
    await api.getEscalas()
    await api.getTarefas()
    await api.getComunicados()
    await api.getAuditoria()
    await api.getCommissionRules()
    await api.getTeamCommissionSummaries(period)
    await api.getOwnCommissionSummary(period)
    await api.getTeamPerformance(period)
    await api.logoutEmployee()

    expect(calls.map((c) => `${c.init.method} ${c.url}`)).toEqual([
      'POST /api/equipe/login',
      'POST /api/equipe/convite/aceitar',
      'GET /api/equipe/me',
      'GET /api/equipe/portal',
      'GET /api/equipe/team',
      'GET /api/equipe/ponto',
      'GET /api/equipe/escalas',
      'GET /api/equipe/tarefas',
      'GET /api/equipe/comunicados',
      'GET /api/equipe/auditoria',
      'GET /api/equipe/comissoes/regras',
      'GET /api/equipe/comissoes/time?from=2026-12-01T03%3A00%3A00.000Z&to=2027-01-01T03%3A00%3A00.000Z',
      'GET /api/equipe/comissoes/resumo?from=2026-12-01T03%3A00%3A00.000Z&to=2027-01-01T03%3A00%3A00.000Z',
      'GET /api/equipe/desempenho/time?from=2026-12-01T03%3A00%3A00.000Z&to=2027-01-01T03%3A00%3A00.000Z',
      'POST /api/equipe/logout',
    ])
    expect(JSON.parse(String(calls[0].init.body))).toEqual({
      tenant: 'bar-do-bruno', email: 'ana@exemplo.local', password: 'Senha1!',
    })
    expect(JSON.parse(String(calls[1].init.body))).toEqual({
      tenant: 'bar-do-bruno', token: 'token-convite-123456', password: 'Senha1!',
    })
    // Leitura vai sem corpo e sem content-type.
    for (const call of calls.filter((c) => c.init.method === 'GET')) {
      expect(call.init.body).toBeUndefined()
      expect(new Headers(call.init.headers).get('content-type')).toBeNull()
      expect(call.init.credentials).toBe('include')
    }
  })

  it('setCsrfToken troca o CSRF ativo (loja -> funcionário -> nenhum)', async () => {
    const { calls, fetchFn } = fakeFetch(() => json(200, { ok: true }))
    const api = createEquipeApi({ baseUrl: '', csrfToken: 'csrf-loja', fetchFn })

    await api.createRole({ name: 'Caixa noite', permissions: [] })
    api.setCsrfToken('csrf-funcionario')
    await api.recordTimeEntry({
      kind: 'clock_in', clientAt: '2026-12-29T20:00:00.000Z', source: 'online', idempotencyKey: 'k-2',
    })
    api.setCsrfToken(undefined)
    await api.logoutEmployee()

    expect(calls.map((c) => new Headers(c.init.headers).get('x-csrf-token')))
      .toEqual(['csrf-loja', 'csrf-funcionario', null])
  })

  it('login recusado (401) e gate FUTURE (403) viram erro, sem sessão fingida', async () => {
    const recusado = createEquipeApi({
      baseUrl: '',
      fetchFn: fakeFetch(() => json(401, { error: 'E-mail ou senha inválidos.' })).fetchFn,
    })
    await expect(recusado.loginEmployee({ tenant: 'bar', email: 'a@b.local', password: 'x' }))
      .rejects.toMatchObject({ status: 401, message: 'E-mail ou senha inválidos.' })

    const gate = createEquipeApi({
      baseUrl: '',
      fetchFn: fakeFetch(() => json(403, {
        error: 'Brubar Equipe ainda não foi liberado (em breve).', code: 'FEATURE_NOT_AVAILABLE',
      })).fetchFn,
    })
    await expect(gate.getMe())
      .rejects.toMatchObject({ status: 403, code: 'FEATURE_NOT_AVAILABLE' })
  })
})
