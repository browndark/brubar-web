import { createHmac } from 'node:crypto'

/**
 * Finalidades separadas para os desafios MFA.
 *
 * Antes, setup e verificação usavam o mesmo tipo de token: quem tinha só a
 * senha de uma conta com MFA ativo recebia um token de verificação e podia
 * apresentá-lo no setup-confirm para trocar o MFA pelo próprio autenticador.
 * Com tipos distintos, um token de verificação nunca é aceito no setup e um
 * token de setup nunca é aceito na verificação.
 */
export const MFA_SETUP_TOKEN_KIND = 'mfa-setup'
export const MFA_VERIFY_TOKEN_KIND = 'mfa-verify'

/**
 * O cadastro de MFA só está aberto enquanto a conta ainda não tem MFA ativo.
 * Conta com MFA ativo e segredo gravado não volta para o fluxo de setup:
 * trocar o MFA exige um fluxo próprio (código atual ou de recuperação),
 * que não é este.
 */
export function isMfaEnrollmentOpen(mfaEnabled: boolean | null | undefined, mfaSecretEncrypted: string | null | undefined) {
  return !mfaEnabled || !mfaSecretEncrypted
}

/**
 * Identidade estável e não reversível de um banco PostgreSQL: HMAC de
 * host + porta + nome do banco. Usuário, senha e parâmetros de conexão ficam
 * fora, então a mesma base colada com outra credencial ou outro `sslmode`
 * continua sendo reconhecida como o mesmo banco, sem guardar credencial
 * nenhuma no campo.
 */
export function databaseFingerprint(value: string, secret: string) {
  let url: URL
  try {
    url = new URL(value.trim())
  } catch {
    return undefined
  }
  if (url.protocol !== 'postgres:' && url.protocol !== 'postgresql:') return undefined
  const database = decodeURIComponent(url.pathname.replace(/^\//, ''))
  if (!url.hostname || !database) return undefined
  const port = url.port || '5432'
  const digest = createHmac('sha256', secret).update(`${url.hostname.toLowerCase()}:${port}/${database}`).digest('hex')
  return `dbfp:${digest}`
}

/**
 * Um banco de tenant recém-criado não tem usuários nem histórico de sync.
 * Usuário administrador de outro tenant (`user-<outro id>`) ou eventos de
 * sync carimbados com outro estabelecimento indicam banco já populado por
 * outra conta, que não deve ser reaproveitado em silêncio.
 */
export function hasForeignTenantData(tenantId: string, adminUserIds: string[], syncEstablishmentIds: string[]) {
  const foreignUser = adminUserIds.some((id) => id.startsWith('user-') && id !== `user-${tenantId}`)
  const foreignSync = syncEstablishmentIds.some((id) => Boolean(id) && id !== tenantId)
  return foreignUser || foreignSync
}
