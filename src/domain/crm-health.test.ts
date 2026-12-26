import { describe, expect, it } from 'vitest'
import { buildClientHealthAlerts, summarizeBackups, type HealthTenant } from './crm-health'

const base: HealthTenant = {
  id: 't1', businessName: 'Bar Teste', planName: 'Pro', subscriptionStatus: 'ACTIVE',
  trialEndsAt: null, nextDueAt: '2027-01-20T00:00:00Z', databaseStatus: 'ACTIVE', archivedAt: null,
  onboardingStatus: 'READY', onboardingError: null,
}
const now = new Date('2026-12-26T12:00:00Z')

describe('buildClientHealthAlerts', () => {
  it('cliente saudável não gera alerta', () => {
    expect(buildClientHealthAlerts([base], now)).toEqual([])
  })

  it('teste acabando e atraso viram alerta ordenado por gravidade', () => {
    const alerts = buildClientHealthAlerts([
      { ...base, id: 'a', businessName: 'A', subscriptionStatus: 'TRIAL', trialEndsAt: '2026-12-28T12:00:00Z', nextDueAt: null },
      { ...base, id: 'b', businessName: 'B', subscriptionStatus: 'PAST_DUE', nextDueAt: '2026-12-20T00:00:00Z' },
    ], now)
    expect(alerts[0].severity).toBe('critical')
    expect(alerts[0].businessName).toBe('B')
    expect(alerts[1].title).toBe('Teste acabando')
  })

  it('ignora arquivado e cancelado, acusa banco não vinculado', () => {
    const alerts = buildClientHealthAlerts([
      { ...base, id: 'x', archivedAt: '2026-12-01T00:00:00Z', subscriptionStatus: 'PAST_DUE' },
      { ...base, id: 'y', databaseStatus: 'PENDING' },
    ], now)
    expect(alerts).toHaveLength(1)
    expect(alerts[0].title).toBe('Banco não vinculado')
  })
})

describe('summarizeBackups', () => {
  it('sem nenhum backup é never', () => {
    expect(summarizeBackups([], now).health).toBe('never')
  })

  it('último sucesso recente é ok; antigo é stale; falha depois do sucesso é failing', () => {
    const run = (status: string, startedAt: string) => ({
      id: startedAt, scope: 'ADMINISTRATIVE', tenantId: null, status, encrypted: true,
      sizeBytes: 1024, startedAt, completedAt: startedAt, expiresAt: null, errorMessage: null,
    })
    expect(summarizeBackups([run('SUCCEEDED', '2026-12-26T06:00:00Z')], now).health).toBe('ok')
    expect(summarizeBackups([run('SUCCEEDED', '2026-12-20T06:00:00Z')], now).health).toBe('stale')
    expect(summarizeBackups([run('FAILED', '2026-12-26T06:00:00Z'), run('SUCCEEDED', '2026-12-25T06:00:00Z')], now).health).toBe('failing')
  })
})

import { filterSystemLogs, summarizeSystemLogs } from './crm-health'

describe('filterSystemLogs', () => {
  const logs = [
    { level: 'INFO' as const, category: 'sync', message: 'Sincronizado', details: null },
    { level: 'ERROR' as const, category: 'sync', message: 'Falha ao enviar pedido', details: 'timeout' },
    { level: 'WARN' as const, category: 'rede', message: 'Internet caiu', details: null },
  ]
  it('filtra por nível e busca', () => {
    expect(filterSystemLogs(logs, 'ERROR', '')).toHaveLength(1)
    expect(filterSystemLogs(logs, 'ALL', 'pedido')).toHaveLength(1)
    expect(filterSystemLogs(logs, 'ALL', 'timeout')).toHaveLength(1)
    expect(summarizeSystemLogs(logs)).toEqual({ total: 3, errors: 1, warnings: 1 })
  })
})
