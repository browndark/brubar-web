import { describe, expect, it, vi } from 'vitest'
import { SYSTEM_ROLES, type Actor } from './domain/equipe'
import { EquipeApiError, type EquipeApi, type EquipeSession } from './equipe-api'
import {
  actorFromSession, equipeCurrentPeriod, loadEquipeWorkspace, probeEquipeSession,
} from './equipe-data'

const NOW = '2026-12-29T21:00:00.000Z'
const role = (id: string) => SYSTEM_ROLES.find((r) => r.id === id)!
const actor = (roleId: string): Actor => ({ employeeId: 'func-1', role: role(roleId), active: true })

const session: EquipeSession = {
  employee: {
    id: 'func-1', establishmentId: 'tenant-1', name: 'Ana Exemplo',
    email: 'ana@exemplo.local', roleId: 'manager', status: 'active',
    schedule: {
      dailyHours: 6, weeklyHours: 36, shiftStart: '17:00', shiftEnd: '23:00',
      breakMinutes: 30, daysOfWeek: [1, 2, 3, 4, 5],
    },
    createdAt: NOW, updatedAt: NOW, deactivatedAt: null,
  },
  role: { id: 'manager', name: 'Gerente', permissions: ['employees.manage', 'permissao.inventada' as never] },
  sections: [],
  csrfToken: 'csrf-funcionario',
}

function fakeApi(overrides: Partial<EquipeApi> = {}): EquipeApi {
  const base = {
    setCsrfToken: vi.fn(),
    getMe: vi.fn(async () => session),
    getTeam: vi.fn(async () => ({ roles: [], employees: [] })),
    getPortal: vi.fn(async () => ({ blocked: true, reason: 'sem_acesso', sections: [] })),
    getPonto: vi.fn(async () => ({ aviso: 'aviso', entries: [], corrections: [], workedMinutes: 0 })),
    getEscalas: vi.fn(async () => ({ shifts: [], swaps: [] })),
    getTarefas: vi.fn(async () => ({ tasks: [], summary: {} })),
    getComunicados: vi.fn(async () => ({ announcements: [] })),
    getAuditoria: vi.fn(async () => ({ events: [] })),
    getCommissionRules: vi.fn(async () => ({ rules: [] })),
    getTeamCommissionSummaries: vi.fn(async () => ({ summaries: [] })),
    getTeamPerformance: vi.fn(async () => ({ summaries: [] })),
  }
  return { ...base, ...overrides } as unknown as EquipeApi
}

const unauthorized = () => new EquipeApiError('Sua sessão expirou. Entre novamente.', 401)

describe('probeEquipeSession — modo vem do servidor', () => {
  it('funcionário logado: ator da sessão, CSRF aplicado, permissão inventada cai', async () => {
    const api = fakeApi()
    const probe = await probeEquipeSession(api)
    expect(probe.kind).toBe('employee')
    if (probe.kind === 'employee') {
      expect(probe.actor.employeeId).toBe('func-1')
      expect(probe.actor.role.permissions).toEqual(['employees.manage'])
    }
    expect(api.setCsrfToken).toHaveBeenCalledWith('csrf-funcionario')
    expect(api.getTeam).not.toHaveBeenCalled()
  })

  it('sem funcionário, com loja: proprietário bootstrap', async () => {
    const api = fakeApi({
      getMe: vi.fn(async () => { throw unauthorized() }),
      getTeam: vi.fn(async () => ({
        roles: [{ id: 'waiter', name: 'Garçom', permissions: [], establishmentId: null }],
        employees: [],
      })),
    })
    const probe = await probeEquipeSession(api)
    expect(probe.kind).toBe('owner')
    if (probe.kind === 'owner') expect(probe.team.roles).toHaveLength(1)
  })

  it('sem nenhuma sessão: login', async () => {
    const api = fakeApi({
      getMe: vi.fn(async () => { throw unauthorized() }),
      getTeam: vi.fn(async () => { throw unauthorized() }),
    })
    expect(await probeEquipeSession(api)).toEqual({ kind: 'login' })
  })

  it('rota pública: sem funcionário é login direto, sem sondar a loja', async () => {
    const api = fakeApi({
      getMe: vi.fn(async () => { throw unauthorized() }),
      // Mesmo com sessão da loja válida, o bootstrap não é consultado.
      getTeam: vi.fn(async () => ({ roles: [], employees: [] })),
    })
    expect(await probeEquipeSession(api, { allowOwnerBootstrap: false }))
      .toEqual({ kind: 'login' })
    expect(api.getTeam).not.toHaveBeenCalled()
  })

  it('gate FUTURE (403) no /me não vira tela de login: sobe o erro', async () => {
    const api = fakeApi({
      getMe: vi.fn(async () => {
        throw new EquipeApiError('Brubar Equipe ainda não foi liberado (em breve).', 403, 'FEATURE_NOT_AVAILABLE')
      }),
    })
    await expect(probeEquipeSession(api)).rejects.toMatchObject({ status: 403, code: 'FEATURE_NOT_AVAILABLE' })
    expect(api.getTeam).not.toHaveBeenCalled()
  })

  it('loja com erro não-401: login com o erro visível', async () => {
    const api = fakeApi({
      getMe: vi.fn(async () => { throw unauthorized() }),
      getTeam: vi.fn(async () => { throw new EquipeApiError('Falha na API (500).', 500) }),
    })
    const probe = await probeEquipeSession(api)
    expect(probe.kind).toBe('login')
    if (probe.kind === 'login') expect(probe.error).toContain('500')
  })
})

describe('loadEquipeWorkspace — só o que o cargo abre, erro sem zero inventado', () => {
  it('gerente carrega equipe, auditoria, comissões e desempenho do mês', async () => {
    const api = fakeApi()
    const workspace = await loadEquipeWorkspace(api, actor('manager'), NOW)
    expect(workspace.errors).toEqual([])
    expect(api.getTeam).toHaveBeenCalledTimes(1)
    expect(api.getAuditoria).toHaveBeenCalledTimes(1)
    expect(api.getCommissionRules).toHaveBeenCalledTimes(1)
    expect(api.getTeamCommissionSummaries).toHaveBeenCalledTimes(1)
    expect(api.getTeamPerformance).toHaveBeenCalledTimes(1)
    expect(workspace.data.periodLabel).toContain('2026')
    expect(workspace.portal).toMatchObject({ blocked: true })
  })

  it('garçom não busca equipe/auditoria/comissões/desempenho', async () => {
    const api = fakeApi()
    const workspace = await loadEquipeWorkspace(api, actor('waiter'), NOW)
    expect(workspace.errors).toEqual([])
    expect(api.getTeam).not.toHaveBeenCalled()
    expect(api.getAuditoria).not.toHaveBeenCalled()
    expect(api.getCommissionRules).not.toHaveBeenCalled()
    expect(api.getTeamCommissionSummaries).not.toHaveBeenCalled()
    expect(api.getTeamPerformance).not.toHaveBeenCalled()
    expect(workspace.data.team).toBeUndefined()
    expect(workspace.data.commissionSummaries).toBeUndefined()
    // O que é dele carrega: portal, ponto, escalas, tarefas, comunicados.
    expect(api.getPortal).toHaveBeenCalledTimes(1)
    expect(api.getPonto).toHaveBeenCalledTimes(1)
    expect(workspace.data.ponto).toBeDefined()
    expect(workspace.data.tarefas).toBeDefined()
  })

  it('falha numa seção entra em errors e a seção fica sem dado', async () => {
    const api = fakeApi({
      getPonto: vi.fn(async () => { throw new EquipeApiError('Falha na API (500).', 500) }),
    })
    const workspace = await loadEquipeWorkspace(api, actor('waiter'), NOW)
    expect(workspace.errors).toEqual([
      { section: 'ponto', message: 'Falha na API (500).', status: 500 },
    ])
    // Escalas carregaram, mas nenhuma batida foi inventada.
    expect(workspace.data.ponto?.entries).toEqual([])
    expect(workspace.data.tarefas).toBeDefined()
  })

  it('resposta malformada vira erro da seção, não dado vazio disfarçado', async () => {
    const api = fakeApi({
      getTarefas: vi.fn(async () => ({ tasks: 'não-é-lista' }) as never),
    })
    const workspace = await loadEquipeWorkspace(api, actor('waiter'), NOW)
    expect(workspace.errors).toHaveLength(1)
    expect(workspace.errors[0].section).toBe('tarefas')
    expect(workspace.errors[0].message).toContain('inesperada')
  })
})

describe('período e ator', () => {
  it('período é o mês corrente local com rótulo', () => {
    const { period, label } = equipeCurrentPeriod('2026-12-29T21:00:00.000Z')
    const from = new Date(period.from)
    const to = new Date(period.to)
    expect(from.getDate()).toBe(1)
    expect(to.getTime()).toBeGreaterThan(from.getTime())
    expect(label).toContain('2026')
  })

  it('ator inativo quando funcionário não está ativo', () => {
    const inactive = actorFromSession({
      ...session,
      employee: { ...session.employee, status: 'inactive' },
    })
    expect(inactive.active).toBe(false)
  })
})
