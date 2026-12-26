// Pix estático (BR Code / EMV) gerado no aparelho, sem integração bancária.
// O valor entra no payload, então cada comanda gera um QR com o total exato.
// A confirmação do recebimento continua manual no caixa (o Brubar não lê o banco).

export type PixSettings = { pixKey?: string; pixReceiverName?: string; pixCity?: string }

const field = (id: string, value: string) => `${id}${String(value.length).padStart(2, '0')}${value}`

function crc16(payload: string) {
  let crc = 0xffff
  for (let index = 0; index < payload.length; index += 1) {
    crc ^= payload.charCodeAt(index) << 8
    for (let bit = 0; bit < 8; bit += 1) crc = (crc & 0x8000) !== 0 ? ((crc << 1) ^ 0x1021) & 0xffff : (crc << 1) & 0xffff
  }
  return crc.toString(16).toUpperCase().padStart(4, '0')
}

export function sanitizePixText(value: string, maxLength: number) {
  return value.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^A-Za-z0-9 ]/g, ' ').replace(/\s+/g, ' ').trim().toUpperCase().slice(0, maxLength).trim()
}

// Aceita CPF, CNPJ, e-mail, telefone (+55...) e chave aleatória (UUID).
// Retorna a chave no formato do DICT ou null quando não reconhece.
export function normalizePixKey(raw: string): string | null {
  const value = raw.trim()
  if (!value) return null
  if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value)) return value.toLowerCase()
  if (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value)) return value.toLowerCase()
  const digits = value.replace(/\D/g, '')
  if (value.startsWith('+') && digits.length >= 12 && digits.length <= 13) return `+${digits}`
  if (digits.length === 11 && /^[1-9]{2}9\d{8}$/.test(digits) && /[()\s-]/.test(value)) return `+55${digits}`
  if (digits.length === 11 || digits.length === 14) return digits
  if (digits.length === 13 && digits.startsWith('55')) return `+${digits}`
  return null
}

export function buildPixPayload(input: { key: string; receiverName: string; city: string; amountCents: number; txid: string }) {
  const key = normalizePixKey(input.key)
  if (!key) return null
  const name = sanitizePixText(input.receiverName, 25) || 'RECEBEDOR'
  const city = sanitizePixText(input.city, 15) || 'BRASIL'
  const txid = input.txid.replace(/[^A-Za-z0-9]/g, '').slice(0, 25) || '***'
  const merchantAccount = field('00', 'br.gov.bcb.pix') + field('01', key)
  const amount = (Math.max(0, Math.round(input.amountCents)) / 100).toFixed(2)
  const payload = [
    field('00', '01'),
    field('26', merchantAccount),
    field('52', '0000'),
    field('53', '986'),
    ...(input.amountCents > 0 ? [field('54', amount)] : []),
    field('58', 'BR'),
    field('59', name),
    field('60', city),
    field('62', field('05', txid)),
    '6304',
  ].join('')
  return payload + crc16(payload)
}
