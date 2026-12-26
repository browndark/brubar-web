import { describe, expect, it } from 'vitest'
import { buildPixPayload, normalizePixKey, sanitizePixText } from './pix'

describe('normalizePixKey', () => {
  it('aceita e-mail, telefone, CPF, CNPJ e chave aleatória', () => {
    expect(normalizePixKey(' Loja@Exemplo.com.br ')).toBe('loja@exemplo.com.br')
    expect(normalizePixKey('(62) 99999-9999')).toBe('+5562999999999')
    expect(normalizePixKey('+55 62 99999-9999')).toBe('+5562999999999')
    expect(normalizePixKey('123.456.789-09')).toBe('12345678909')
    expect(normalizePixKey('12.345.678/0001-90')).toBe('12345678000190')
    expect(normalizePixKey('123E4567-E89B-12D3-A456-426614174000')).toBe('123e4567-e89b-12d3-a456-426614174000')
  })
  it('rejeita texto que não é chave', () => {
    expect(normalizePixKey('')).toBeNull()
    expect(normalizePixKey('minha chave')).toBeNull()
    expect(normalizePixKey('12345')).toBeNull()
  })
})

describe('buildPixPayload', () => {
  it('gera BR Code com valor, txid e CRC válido', () => {
    const payload = buildPixPayload({ key: 'loja@exemplo.com.br', receiverName: 'Bar do Bruno (teste)', city: 'Aparecida de Goiânia', amountCents: 2240, txid: 'BRUBARabc-123' })
    expect(payload).toContain('br.gov.bcb.pix')
    expect(payload).toContain('540522.40')
    expect(payload).toContain('BAR DO BRUNO TESTE')
    expect(payload).toContain('APARECIDA DE GO')
    expect(payload).toMatch(/6304[0-9A-F]{4}$/)
  })
  it('muda o payload quando o valor muda (taxa opcional)', () => {
    const semTaxa = buildPixPayload({ key: 'loja@exemplo.com.br', receiverName: 'Bar', city: 'Goiania', amountCents: 2000, txid: 'A1' })
    const comTaxa = buildPixPayload({ key: 'loja@exemplo.com.br', receiverName: 'Bar', city: 'Goiania', amountCents: 2240, txid: 'A1' })
    expect(semTaxa).toContain('540520.00')
    expect(comTaxa).not.toBe(semTaxa)
  })
  it('retorna null para chave inválida', () => {
    expect(buildPixPayload({ key: '???', receiverName: 'Bar', city: 'Goiania', amountCents: 100, txid: 'A1' })).toBeNull()
  })
})

describe('sanitizePixText', () => {
  it('remove acentos e corta no limite', () => {
    expect(sanitizePixText('Aparecida de Goiânia', 15)).toBe('APARECIDA DE GO')
  })
})
