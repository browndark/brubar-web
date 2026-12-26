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

  it('erro de código aponta bug do Brubar', () => {
    const report = diagnoseClientLogs('Bar Y', 'João', [log('ERROR', 'tela', 'logLevel is not defined')])
    expect(report.findings[0].title).toBe('Erro de programação na tela')
  })
})
