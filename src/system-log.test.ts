import { describe, expect, it } from 'vitest'
import { formatSystemLogs, sanitizeLogText, systemLogCutoff } from './system-log'

describe('system log', () => {
  it('keeps only the last seven days', () => {
    const now = Date.parse('2026-12-24T12:00:00.000Z')
    expect(systemLogCutoff(now)).toBe('2026-12-17T12:00:00.000Z')
  })

  it('masks secrets and documents before saving', () => {
    expect(sanitizeLogText('senha=abc123 token: xyz')).toBe('senha=[oculto] token=[oculto]')
    expect(sanitizeLogText('cliente 12345678901 pagou')).toBe('cliente [documento oculto] pagou')
  })

  it('formats entries for support', () => {
    expect(formatSystemLogs([{ id: '1', createdAt: '2026-12-24T12:00:00.000Z', level: 'ERROR', category: 'sync', message: 'Falhou', details: 'timeout' }]))
      .toBe('[2026-12-24T12:00:00.000Z] [ERROR] [sync] Falhou — timeout')
  })
})
