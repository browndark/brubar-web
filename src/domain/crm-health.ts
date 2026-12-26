export type HealthTenant = {
  id: string
  businessName: string
  planName: string
  subscriptionStatus: 'TRIAL' | 'ACTIVE' | 'PAST_DUE' | 'SUSPENDED' | 'CANCELED'
  trialEndsAt: string | null
  nextDueAt: string | null
  databaseStatus: string
  archivedAt: string | null
  onboardingStatus?: string
  onboardingError?: string | null
}

export type HealthAlert = {
  tenantId: string
  businessName: string
  severity: 'critical' | 'warning' | 'info'
  title: string
  detail: string
}

const DAY = 24 * 60 * 60 * 1000

export function buildClientHealthAlerts(tenants: HealthTenant[], now = new Date()): HealthAlert[] {
  const alerts: HealthAlert[] = []
  for (const tenant of tenants) {
    if (tenant.archivedAt || tenant.subscriptionStatus === 'CANCELED') continue
    const push = (severity: HealthAlert['severity'], title: string, detail: string) =>
      alerts.push({ tenantId: tenant.id, businessName: tenant.businessName, severity, title, detail })

    if (tenant.databaseStatus !== 'ACTIVE') {
      push('critical', 'Banco não vinculado', `Status do banco: ${tenant.databaseStatus}. O cliente não opera sem banco próprio.`)
    }
    if (tenant.onboardingError) {
      push('critical', 'Erro no onboarding', tenant.onboardingError)
    } else if (tenant.onboardingStatus && tenant.onboardingStatus !== 'READY') {
      push('warning', 'Onboarding incompleto', `Etapa atual: ${tenant.onboardingStatus}.`)
    }
    if (tenant.subscriptionStatus === 'PAST_DUE') {
      push('critical', 'Assinatura em atraso', `Plano ${tenant.planName} vencido${tenant.nextDueAt ? ` em ${new Date(tenant.nextDueAt).toLocaleDateString('pt-BR')}` : ''}. Cobrar antes de suspender.`)
    }
    if (tenant.subscriptionStatus === 'SUSPENDED') {
      push('critical', 'Assinatura suspensa', 'Cliente sem acesso. Confirmar pagamento ou cancelamento.')
    }
    if (tenant.subscriptionStatus === 'TRIAL' && tenant.trialEndsAt) {
      const days = Math.ceil((new Date(tenant.trialEndsAt).getTime() - now.getTime()) / DAY)
      if (days < 0) push('critical', 'Teste vencido', `O teste terminou há ${Math.abs(days)} dia(s) e não virou assinatura.`)
      else if (days <= 3) push('warning', 'Teste acabando', `Faltam ${days} dia(s) de teste no plano ${tenant.planName}. Hora de ligar e fechar.`)
    }
    if (tenant.subscriptionStatus === 'ACTIVE' && tenant.nextDueAt) {
      const days = Math.ceil((new Date(tenant.nextDueAt).getTime() - now.getTime()) / DAY)
      if (days < 0) push('critical', 'Vencimento passou', `Venceu há ${Math.abs(days)} dia(s) e o status ainda está ativo.`)
      else if (days <= 5) push('info', 'Vencimento próximo', `Vence em ${days} dia(s). Confirmar o pagamento.`)
    }
  }
  const rank = { critical: 0, warning: 1, info: 2 }
  return alerts.sort((a, b) => rank[a.severity] - rank[b.severity] || a.businessName.localeCompare(b.businessName))
}

export type BackupRun = {
  id: string
  scope: string
  tenantId: string | null
  status: string
  encrypted: boolean
  sizeBytes: number | null
  startedAt: string
  completedAt: string | null
  expiresAt: string | null
  errorMessage: string | null
}

export function summarizeBackups(runs: BackupRun[], now = new Date()) {
  const succeeded = runs.filter((run) => run.status === 'SUCCEEDED' || run.status === 'COMPLETED' || run.status === 'SUCCESS')
  const failed = runs.filter((run) => run.status === 'FAILURE' || run.status === 'FAILED' || run.status === 'ERROR')
  const lastSuccess = succeeded[0] ?? null
  const lastRun = runs[0] ?? null
  const hoursSinceSuccess = lastSuccess
    ? Math.floor((now.getTime() - new Date(lastSuccess.completedAt ?? lastSuccess.startedAt).getTime()) / (60 * 60 * 1000))
    : null
  const health: 'ok' | 'stale' | 'never' | 'failing' = !lastSuccess
    ? 'never'
    : lastRun && failed.includes(lastRun)
      ? 'failing'
      : hoursSinceSuccess !== null && hoursSinceSuccess > 48
        ? 'stale'
        : 'ok'
  return { total: runs.length, succeeded: succeeded.length, failed: failed.length, lastSuccess, lastRun, hoursSinceSuccess, health }
}

export type SystemLogEntry = { level: 'INFO' | 'WARN' | 'ERROR'; category: string; message: string; details: string | null }

export function filterSystemLogs<T extends SystemLogEntry>(logs: T[], level: 'ALL' | 'INFO' | 'WARN' | 'ERROR', search: string): T[] {
  const term = search.trim().toLowerCase()
  return logs.filter((log) =>
    (level === 'ALL' || log.level === level) &&
    (!term || `${log.category} ${log.message} ${log.details ?? ''}`.toLowerCase().includes(term)))
}

export function summarizeSystemLogs(logs: SystemLogEntry[]) {
  return {
    total: logs.length,
    errors: logs.filter((log) => log.level === 'ERROR').length,
    warnings: logs.filter((log) => log.level === 'WARN').length,
  }
}
