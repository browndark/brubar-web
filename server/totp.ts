import { createHmac, timingSafeEqual } from 'node:crypto'

export function base32Encode(value: Buffer) {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'
  let bits = ''
  for (const byte of value) bits += byte.toString(2).padStart(8, '0')
  let encoded = ''
  for (let index = 0; index < bits.length; index += 5) {
    encoded += alphabet[parseInt(bits.slice(index, index + 5).padEnd(5, '0'), 2)]
  }
  return encoded
}

export function base32Decode(value: string) {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'
  let bits = ''
  for (const char of value.toUpperCase().replace(/[^A-Z2-7]/g, '')) {
    const index = alphabet.indexOf(char)
    if (index >= 0) bits += index.toString(2).padStart(5, '0')
  }
  const bytes: number[] = []
  for (let index = 0; index + 8 <= bits.length; index += 8) {
    bytes.push(parseInt(bits.slice(index, index + 8), 2))
  }
  return Buffer.from(bytes)
}

export function totpCode(secret: string, timestamp = Date.now()) {
  const counter = Math.floor(timestamp / 30_000)
  const buffer = Buffer.alloc(8)
  buffer.writeBigUInt64BE(BigInt(counter))
  const hmac = createHmac('sha1', base32Decode(secret)).update(buffer).digest()
  const offset = hmac[hmac.length - 1] & 0xf
  const binary = ((hmac[offset] & 0x7f) << 24)
    | ((hmac[offset + 1] & 0xff) << 16)
    | ((hmac[offset + 2] & 0xff) << 8)
    | (hmac[offset + 3] & 0xff)
  return String(binary % 1_000_000).padStart(6, '0')
}

export function verifyTotp(secret: string, code: string, timestamp = Date.now()) {
  if (!/^\d{6}$/.test(code)) return false
  return [-1, 0, 1].some((step) => {
    const expected = Buffer.from(totpCode(secret, timestamp + step * 30_000))
    const supplied = Buffer.from(code)
    return expected.length === supplied.length && timingSafeEqual(expected, supplied)
  })
}
