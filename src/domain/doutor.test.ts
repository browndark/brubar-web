import { describe, expect, it } from 'vitest'
import { diagnoseClientLogs } from './doutor'

const log = (level: 'INFO' | 'WARN' | 'ERROR', category: string, message: string) => ({
  level, category, message, details: null, createdAt: '2026-12-26T12:00:00.000Z',
})

describe('Doutor', () => {
  it('cliente saudável gera resposta tranquila e sem correção', () => {
    const report = diagnoseClientLogs('Bar do Bruno (teste)', 'Bruno de Castro', [log('INFO', 'app', 'Brubar aberto')])
    expect(report.healthy).toBe(true)
    expect(report.customerReply).toContain('Oi, Bruno!')
    expect(report.fixPrompt).toContain('Nenhuma correção')
  })

  it('erro de sincronização vira diagnóstico, resposta e prompt', () => {
    const report = diagnoseClientLogs('Bar X', 'Maria Silva', [
      log('ERROR', 'sync', 'Falha ao sincronizar: Failed to fetch'),
      log('ERROR', 'sync', 'Sincronização pendente'),
    ])
    expect(report.healthy).toBe(false)
    expect(report.findings.length).toBeGreaterThan(0)
    expect(report.customerReply).toContain('Oi, Maria!')
    expect(report.fixPrompt).toContain('src/sync.ts')
    expect(report.fixPrompt).toContain('Bar X')
  })

  it('log real de dispositivo sem internet não cai em "Registro para investigar"', () => {
    // Mensagem exata gerada por installSystemLogCapture (src/system-log.ts).
    const report = diagnoseClientLogs('Bar X', 'Maria Silva', [
      log('WARN', 'conexao', 'Dispositivo ficou sem internet'),
    ])
    expect(report.findings[0].title).toBe('Sem conexão com o servidor')
    expect(report.findings[0].resolved).toBe(false)
  })

  it('dispositivo sem internet com "Internet voltou" depois consta resolvido', () => {
    const report = diagnoseClientLogs('Bar X', 'Maria Silva', [
      log('WARN', 'conexao', 'Dispositivo ficou sem internet'),
      { ...log('INFO', 'conexao', 'Internet voltou'), createdAt: '2026-12-26T12:05:00.000Z' },
    ])
    expect(report.findings[0].title).toBe('Sem conexão com o servidor')
    expect(report.findings[0].resolved).toBe(true)
    expect(report.healthy).toBe(true)
  })

  it('401 de sincronização e Failed to fetch têm diagnóstico próprio', () => {
    const session = diagnoseClientLogs('Bar X', 'Maria Silva', [
      { ...log('ERROR', 'sync', 'Falha ao sincronizar com o servidor'), details: 'Sync push failed: 401' },
    ])
    expect(session.findings[0].title).toBe('Sessão expirada ou acesso recusado')
    const offline = diagnoseClientLogs('Bar X', 'Maria Silva', [
      { ...log('ERROR', 'sync', 'Falha ao sincronizar com o servidor'), details: 'Failed to fetch' },
    ])
    expect(offline.findings[0].title).toBe('Sem conexão com o servidor')
  })

  it('sessão expirou no sync e no sessao é um problema só, sem duplicar', () => {
    const report = diagnoseClientLogs('Bar do Bruno (teste)', 'Bruno', [
      { ...log('ERROR', 'sync', 'Falha ao sincronizar com o servidor'), details: 'Sua sessão expirou. Entre novamente.' },
      log('WARN', 'sessao', 'Sessão expirada: novo login pedido, dados locais preservados'),
    ], new Date('2026-12-31T12:00:00.000Z'))
    expect(report.openFindings).toHaveLength(1)
    expect(report.openFindings[0].title).toBe('Sessão expirada ou acesso recusado')
    expect(report.fixPrompt).not.toContain('Sincronização com problema')
  })

  it('erro de código aponta bug do Brubar', () => {
    const report = diagnoseClientLogs('Bar Y', 'João', [log('ERROR', 'tela', 'logLevel is not defined')])
    expect(report.findings[0].title).toBe('Erro de programação na tela')
  })
})

describe('Doutor — separar resolvido de aberto (cenário verbatim do Bruno, 31/12)', () => {
  const at = (level: 'INFO' | 'WARN' | 'ERROR', category: string, message: string, createdAt: string, details: string | null = null) => ({ level, category, message, details, createdAt })
  const now = new Date('2026-12-31T15:00:00.000Z')
  // Pix 27/12 resolvido, sync 500 27/12, sessão 401 31/12 aberto,
  // sem internet 29/12, Failed to fetch 26/12.
  const cenarioBruno = [
    at('ERROR', 'sync', 'Falha ao sincronizar com o servidor', '2026-12-26T14:00:00.000Z', 'Failed to fetch'),
    at('ERROR', 'pagamento', 'Falha no Pix ao fechar comanda', '2026-12-27T14:00:00.000Z'),
    at('INFO', 'pagamento', 'Pix concluído com sucesso', '2026-12-27T14:20:00.000Z'),
    at('ERROR', 'sync', 'Falha ao sincronizar com o servidor', '2026-12-27T16:00:00.000Z', 'Sync push failed: 500'),
    at('INFO', 'sync', 'Sincronização concluída com sucesso', '2026-12-27T16:30:00.000Z'),
    at('WARN', 'conexao', 'Dispositivo ficou sem internet', '2026-12-29T14:00:00.000Z'),
    at('INFO', 'conexao', 'Internet voltou', '2026-12-29T14:10:00.000Z'),
    at('INFO', 'app', 'Brubar aberto', '2026-12-31T12:00:00.000Z'),
    at('ERROR', 'sync', 'Falha ao sincronizar com o servidor', '2026-12-31T14:00:00.000Z', 'Sync push failed: 401'),
  ]

  it('conclusão primeiro: headline conta SÓ o aberto (401 de hoje)', () => {
    const report = diagnoseClientLogs('Bar do Bruno (teste)', 'Bruno de Castro', cenarioBruno, now)
    expect(report.headline.startsWith('🚨 1 problema(s) aberto(s) agora')).toBe(true)
    expect(report.headline).toContain('Sessão expirada ou acesso recusado')
    expect(report.headline).toContain('hoje (31/12')
    expect(report.headline).not.toContain('Problema no fechamento / Pix')
    expect(report.headline).toContain('sem ação')
    expect(report.briefing.split('\n')[0]).toBe(report.headline)
  })

  it('prompt de correção só tem o aberto/novo; resolvido é histórico sem ação', () => {
    const report = diagnoseClientLogs('Bar do Bruno (teste)', 'Bruno de Castro', cenarioBruno, now)
    expect(report.openFindings).toHaveLength(1)
    expect(report.openFindings[0].title).toBe('Sessão expirada ou acesso recusado')
    expect(report.openFindings[0].status).toBe('novo')
    expect(report.fixPrompt).toContain('Sessão expirada ou acesso recusado')
    expect(report.fixPrompt).toContain('Sync push failed: 401')
    expect(report.fixPrompt).not.toContain('Problema no fechamento / Pix')
    expect(report.fixPrompt).not.toContain('Sincronização com problema')
    expect(report.fixPrompt).not.toContain('Sem conexão com o servidor')
    expect(report.fixPrompt).toContain('omitidos deste prompt')
    const resolvedTitles = report.resolvedFindings.map((finding) => finding.title)
    expect(resolvedTitles).toContain('Problema no fechamento / Pix')
    expect(resolvedTitles).toContain('Sincronização com problema')
    expect(resolvedTitles).toContain('Sem conexão com o servidor')
    expect(report.resolvedFindings.every((finding) => finding.status === 'resolvido')).toBe(true)
    expect(report.briefing).toContain('Histórico resolvido (sem ação')
  })

  it('agrupa por causa: Failed to fetch 26/12 + sem internet 29/12 = um achado de conectividade', () => {
    const report = diagnoseClientLogs('Bar do Bruno (teste)', 'Bruno de Castro', cenarioBruno, now)
    const conexao = report.findings.find((finding) => finding.cause === 'conectividade')
    expect(conexao?.occurrences).toBe(2)
    expect(conexao?.resolved).toBe(true)
    expect(report.causeGroups.find((group) => group.cause === 'pagamento-pix')?.resolved).toBe(1)
    expect(report.causeGroups.find((group) => group.cause === 'sessao-acesso')?.open).toBe(1)
    // aberto vem antes do histórico
    expect(report.findings[0].resolved).toBe(false)
    expect(report.findings[report.findings.length - 1].resolved).toBe(true)
  })

  it('reaberto: voltou depois da recuperação não é histórico, entra no prompt', () => {
    const report = diagnoseClientLogs('Bar X', 'Maria Silva', [
      at('WARN', 'conexao', 'Dispositivo ficou sem internet', '2026-12-30T14:00:00.000Z'),
      at('INFO', 'conexao', 'Internet voltou', '2026-12-30T14:10:00.000Z'),
      at('WARN', 'conexao', 'Dispositivo ficou sem internet', '2026-12-31T13:00:00.000Z'),
    ], now)
    expect(report.openFindings[0].status).toBe('reaberto')
    expect(report.openFindings[0].episodes).toBe(2)
    expect(report.fixPrompt).toContain('Reaberto')
    expect(report.headline).toContain('1 problema(s) aberto(s) agora')
  })

  it('recorrente: 3x no mesmo episódio sem recuperação', () => {
    const report = diagnoseClientLogs('Bar X', 'Maria Silva', [
      at('ERROR', 'sync', 'Falha ao sincronizar com o servidor', '2026-12-31T10:00:00.000Z', 'Sync push failed: 401'),
      at('ERROR', 'sync', 'Falha ao sincronizar com o servidor', '2026-12-31T11:00:00.000Z', 'Sync push failed: 401'),
      at('ERROR', 'sync', 'Falha ao sincronizar com o servidor', '2026-12-31T12:00:00.000Z', 'Sync push failed: 401'),
    ], now)
    expect(report.openFindings[0].status).toBe('recorrente')
    expect(report.fixPrompt).toContain('Recorrente')
  })

  it('aberto antigo sem recuperação nem atividade continua aberto (recência não apaga)', () => {
    const report = diagnoseClientLogs('Bar X', 'Maria Silva', [
      at('ERROR', 'sync', 'Falha ao sincronizar com o servidor', '2026-12-28T12:00:00.000Z', 'Sync push failed: 401'),
    ], now)
    expect(report.openFindings[0].status).toBe('aberto')
    expect(report.openFindings[0].recencyLabel).toContain('há 3 dias (28/12)')
  })

  it('recuperação de outra causa não resolve: Pix ok não fecha sessão 401', () => {
    const report = diagnoseClientLogs('Bar X', 'Maria Silva', [
      at('ERROR', 'sync', 'Falha ao sincronizar com o servidor', '2026-12-31T10:00:00.000Z', 'Sync push failed: 401'),
      at('INFO', 'pagamento', 'Pix concluído com sucesso', '2026-12-31T11:00:00.000Z'),
    ], now)
    expect(report.openFindings.map((finding) => finding.title)).toContain('Sessão expirada ou acesso recusado')
  })
})
