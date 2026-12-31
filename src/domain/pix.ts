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

function isValidCpf(digits: string) {
  if (/^(\d)\1{10}$/.test(digits)) return false
  const checkDigit = (length: number) => {
    const sum = [...digits.slice(0, length)].reduce((total, digit, index) => total + Number(digit) * (length + 1 - index), 0)
    const digit = (sum * 10) % 11
    return digit === 10 ? 0 : digit
  }
  return checkDigit(9) === Number(digits[9]) && checkDigit(10) === Number(digits[10])
}

// CNPJ numérico e alfanumérico (emitido desde 2026): nos 12 primeiros
// caracteres vale o código ASCII menos 48; os dois verificadores são dígitos.
function isValidCnpj(value: string) {
  if (/^(.)\1{13}$/.test(value)) return false
  const checkDigit = (length: number) => {
    const sum = [...value.slice(0, length)].reduce((total, char, index) => {
      const weight = length - index + 1 > 9 ? length - index - 7 : length - index + 1
      return total + (char.charCodeAt(0) - 48) * weight
    }, 0)
    const remainder = sum % 11
    return remainder < 2 ? 0 : 11 - remainder
  }
  return checkDigit(12) === Number(value[12]) && checkDigit(13) === Number(value[13])
}

// Aceita CPF, CNPJ, e-mail, telefone (+55...) e chave aleatória (UUID).
// Retorna a chave no formato do DICT ou null quando não reconhece.
// CPF/CNPJ com dígito verificador errado são recusados aqui: sem isso a
// chave salvava e o banco recusava o QR no fechamento ("Pix inválida").
export function normalizePixKey(raw: string): string | null {
  const value = raw.trim()
  if (!value) return null
  // O campo 26 do BR Code tem no máximo 99 caracteres: GUI (18) + chave.
  if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value)) return value.toLowerCase()
  if (/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(value)) {
    const email = value.toLowerCase()
    return email.length <= 77 ? email : null
  }
  const cnpj = value.replace(/[./-]/g, '').toUpperCase()
  if (/^[0-9A-Z]{12}\d{2}$/.test(cnpj) && /[A-Z]/.test(cnpj)) return isValidCnpj(cnpj) ? cnpj : null
  const digits = value.replace(/\D/g, '')
  if (value.startsWith('+')) {
    // Chave telefone do DICT é número brasileiro: +55 + DDD + 8/9 dígitos.
    return /^55[1-9]\d(?:9\d{8}|\d{8})$/.test(digits) ? `+${digits}` : null
  }
  // CPF/CNPJ formatados têm pontuação própria; conferir antes do telefone,
  // senão "123.456.789-09" viraria um telefone +55 inexistente.
  if (/^\d{3}\.\d{3}\.\d{3}-\d{2}$/.test(value)) return isValidCpf(digits) ? digits : null
  if (/^\d{2}\.\d{3}\.\d{3}\/\d{4}-\d{2}$/.test(value)) return isValidCnpj(digits) ? digits : null
  // Telefone formatado (com parênteses/espaço/hífen) não se confunde com CPF.
  if (/[()\s-]/.test(value) && /^[1-9]\d(?:9\d{8}|\d{8})$/.test(digits)) return `+55${digits}`
  if (digits.length === 11) return isValidCpf(digits) ? digits : null
  if (digits.length === 14) return isValidCnpj(digits) ? digits : null
  if (/^55[1-9]\d9\d{8}$/.test(digits)) return `+${digits}`
  return null
}

export function buildPixPayload(input: { key: string; receiverName: string; city: string; amountCents: number; txid: string }) {
  const key = normalizePixKey(input.key)
  // Sem valor positivo não há "QR com o valor exato": QR sem campo 54 faz o
  // pagador digitar o valor, o que quebra a promessa do fechamento.
  if (!key || !Number.isFinite(input.amountCents) || input.amountCents <= 0) return null
  const name = sanitizePixText(input.receiverName, 25) || 'RECEBEDOR'
  const city = sanitizePixText(input.city, 15) || 'BRASIL'
  const txid = input.txid.replace(/[^A-Za-z0-9]/g, '').slice(0, 25) || '***'
  const merchantAccount = field('00', 'br.gov.bcb.pix') + field('01', key)
  const amount = (Math.round(input.amountCents) / 100).toFixed(2)
  const payload = [
    field('00', '01'),
    field('26', merchantAccount),
    field('52', '0000'),
    field('53', '986'),
    field('54', amount),
    field('58', 'BR'),
    field('59', name),
    field('60', city),
    field('62', field('05', txid)),
    '6304',
  ].join('')
  return payload + crc16(payload)
}
