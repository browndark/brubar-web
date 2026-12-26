import { db, type SystemLog, type SystemLogLevel } from './db'
import { hasTenantSession, isSyncConfigured, tenantAccountRequest } from './sync'

// Log de acontecimentos do sistema neste dispositivo, para suporte.
// Retenção: últimos 7 dias (o mais velho é apagado automaticamente).
// Nunca registra segredo: senhas, tokens e chaves são mascarados antes de salvar.
export const SYSTEM_LOG_RETENTION_DAYS = 7
export const SYSTEM_LOG_MAX_ENTRIES = 2000

export function systemLogCutoff(now = Date.now()) {
  return new Date(now - SYSTEM_LOG_RETENTION_DAYS * 24 * 60 * 60 * 1000).toISOString()
}

export function sanitizeLogText(text: string) {
  return text
    .replace(/(senha|password|token|secret|chave pix|pixkey|authorization)\s*[:=]\s*\S+/gi, '$1=[oculto]')
    .replace(/\b\d{11}\b/g, '[documento oculto]')
    .replace(/\b\d{14}\b/g, '[documento oculto]')
    .slice(0, 600)
}

let pruning = false
async function pruneSystemLogs() {
  if (pruning) return
  pruning = true
  try {
    await db.systemLogs.where('createdAt').below(systemLogCutoff()).delete()
    const count = await db.systemLogs.count()
    if (count > SYSTEM_LOG_MAX_ENTRIES) {
      const excess = await db.systemLogs.orderBy('createdAt').limit(count - SYSTEM_LOG_MAX_ENTRIES).primaryKeys()
      await db.systemLogs.bulkDelete(excess)
    }
  } catch { /* log nunca pode quebrar a operação */ } finally { pruning = false }
}

export function logEvent(level: SystemLogLevel, category: string, message: string, details?: string) {
  const entry: SystemLog = {
    id: crypto.randomUUID(),
    createdAt: new Date().toISOString(),
    level,
    category,
    message: sanitizeLogText(message),
    details: details ? sanitizeLogText(details) : undefined,
  }
  void db.systemLogs.add(entry).then(pruneSystemLogs).catch(() => undefined)
}

let captureInstalled = false
export function installSystemLogCapture() {
  if (captureInstalled || typeof window === 'undefined') return
  captureInstalled = true
  window.addEventListener('error', (event) => {
    logEvent('ERROR', 'erro', event.message || 'Erro inesperado na tela', event.filename ? `${event.filename}:${event.lineno}` : undefined)
  })
  window.addEventListener('unhandledrejection', (event) => {
    const reason = event.reason instanceof Error ? event.reason.message : String(event.reason ?? 'Falha sem mensagem')
    logEvent('ERROR', 'erro', `Falha não tratada: ${reason}`)
  })
  window.addEventListener('offline', () => logEvent('WARN', 'conexao', 'Dispositivo ficou sem internet'))
  window.addEventListener('online', () => logEvent('INFO', 'conexao', 'Internet voltou'))
  void pruneSystemLogs()
}

// Envia os logs dos últimos 7 dias para o servidor, para o suporte ver no CRM
// sem depender do cliente mandar arquivo. O servidor ignora ids repetidos,
// então reenviar o mesmo lote não duplica. Falha aqui nunca quebra a operação.
let uploading = false
export async function uploadSystemLogs() {
  if (uploading || typeof window === 'undefined' || !isSyncConfigured() || !hasTenantSession()) return
  uploading = true
  try {
    const logs = await db.systemLogs.where('createdAt').aboveOrEqual(systemLogCutoff()).sortBy('createdAt')
    for (let index = 0; index < logs.length; index += 200) {
      await tenantAccountRequest('/api/system-logs', {
        method: 'POST',
        body: JSON.stringify({ logs: logs.slice(index, index + 200) }),
      })
    }
  } catch { /* sem internet ou sessão: tenta de novo no próximo ciclo */ } finally { uploading = false }
}

let uploadTimer: number | undefined
export function startSystemLogUpload() {
  if (typeof window === 'undefined' || uploadTimer !== undefined) return
  void uploadSystemLogs()
  uploadTimer = window.setInterval(() => void uploadSystemLogs(), 5 * 60 * 1000)
}

export function formatSystemLogs(logs: SystemLog[]) {
  return logs
    .map((log) => `[${log.createdAt}] [${log.level}] [${log.category}] ${log.message}${log.details ? ` — ${log.details}` : ''}`)
    .join('\n')
}
