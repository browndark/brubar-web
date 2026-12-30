import { describe, expect, it } from 'vitest'
import { analyzeDoutorLogWatch } from './doutor-vigilancia'

const now = new Date('2026-12-30T15:00:00').getTime()
const at = (msAgo: number) => new Date(now - msAgo).toISOString()
const log = (message: string, msAgo: number, level = 'info', category = 'sistema') => ({ level, category, message, createdAt: at(msAgo) })
const repeat = (message: string, count: number, startMsAgo: number, level = 'info', category = 'sistema') =>
  Array.from({ length: count }, (_, index) => log(message, startMsAgo - index * 60_000, level, category))

describe('Doutor — vigilância proativa dos logs', () => {
  it('pico de acesso na última 1h é alta, com janela e evidência', () => {
    const alerts = analyzeDoutorLogWatch('Bar do Zé', repeat('login falhou: senha inválida', 7, 30 * 60_000, 'warn', 'auth'), [], [], now)
    expect(alerts[0].title).toBe('Pico de tentativas de acesso')
    expect(alerts[0].severity).toBe('alta')
    expect(alerts[0].windowLabel).toBe('última 1h')
    expect(alerts[0].evidence).toContain('7 falhas')
    expect(alerts[0].recommendation).toContain('Não acusar ninguém')
  })

  it('falha de acesso espalhada não vira pico', () => {
    const logs = Array.from({ length: 6 }, (_, index) => log('login falhou', (index + 1) * 86_400_000, 'warn', 'auth'))
    const alerts = analyzeDoutorLogWatch('Bar do Zé', logs, [], [], now)
    expect(alerts[0].title).toBe('Tentativas de acesso repetidas')
    expect(alerts[0].severity).toBe('media')
  })

  it('pico de erros e aceleração são detectados com exemplo real', () => {
    const logs = [
      ...repeat('sync timeout', 12, 50 * 60_000, 'error', 'sync'),
      log('sync timeout', 10 * 3_600_000, 'error', 'sync'),
    ]
    const titles = analyzeDoutorLogWatch('Bar do Zé', logs, [], [], now).map((alert) => alert.title)
    expect(titles).toContain('Pico de erros nos logs')
    expect(titles).toContain('Erros acelerando')
  })

  it('erro novo é baixa e recorrente é média, sem confundir os dois', () => {
    const novo = analyzeDoutorLogWatch('Bar Limpo', [log('foto nao carregou', 3_600_000, 'error')], [], [], now)
    expect(novo).toHaveLength(1)
    expect(novo[0].title).toBe('Erro novo nos logs')
    expect(novo[0].severity).toBe('baixa')
    const recorrente = analyzeDoutorLogWatch('Bar Limpo', repeat('foto nao carregou', 6, 3 * 86_400_000, 'error'), [], [], now)
    expect(recorrente.map((alert) => alert.title)).toContain('Erro recorrente nos logs')
  })

  it('troca de Pix combinada com falha de acesso sobe o sinal suspeito', () => {
    const logs = [
      ...repeat('chave pix alterada', 2, 2 * 3_600_000, 'warn', 'pix'),
      ...repeat('login falhou', 3, 5 * 3_600_000, 'warn', 'auth'),
    ]
    const alerts = analyzeDoutorLogWatch('Bar do Zé', logs, [], [], now)
    expect(alerts[0].title).toBe('Troca de Pix combinada com falhas de acesso')
    expect(alerts[0].evidence).toContain('3 falhas de acesso')
    expect(alerts[0].recommendation).toContain('não acusar funcionário')
  })

  it('pico de cancelamento e ação sensível de madrugada são sinalizados', () => {
    const cancel = analyzeDoutorLogWatch('Bar do Zé', repeat('comanda cancelada', 6, 40 * 60_000, 'warn', 'operacao'), [], [], now)
    expect(cancel.map((alert) => alert.title)).toContain('Pico de cancelamentos/exclusões')
    const madrugada = [0, 1, 2].map((index) => ({ level: 'warn', category: 'pix', message: 'chave pix alterada', createdAt: new Date(`2026-12-30T03:0${index}:00`).toISOString() }))
    const night = analyzeDoutorLogWatch('Bar do Zé', madrugada, [], [], now)
    expect(night.map((alert) => alert.title)).toContain('Ação sensível de madrugada')
  })

  it('mesmo acesso com muitas ações sensíveis em 1h entra na vigilância', () => {
    const audit = Array.from({ length: 6 }, (_, index) => ({ actorEmail: 'equipe@bar.com', action: 'pix.update', createdAt: at(50 * 60_000 - index * 60_000) }))
    const alerts = analyzeDoutorLogWatch('Bar do Zé', [], audit, [], now)
    expect(alerts.map((alert) => alert.title)).toContain('Muitas ações sensíveis do mesmo acesso')
    expect(alerts[0].evidence).toContain('equipe@bar.com')
  })

  it('log limpo não gera alerta inventado', () => {
    const logs = [log('pedido criado', 60_000), log('comanda fechada pix', 120_000), log('sync ok', 180_000)]
    expect(analyzeDoutorLogWatch('Bar Limpo', logs, [], [], now)).toEqual([])
  })
})
