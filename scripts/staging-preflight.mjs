import { validateRemoteStage } from '../server/release.ts'

if (process.env.BRUBAR_STAGE !== 'staging') throw Error('Expected remote staging')
validateRemoteStage(process.env)
if (!process.env.CRM_ADMIN_EMAIL || !process.env.CRM_ADMIN_PASSWORD || (process.env.AUTH_TOKEN_SECRET?.length ?? 0) < 32 ||
    Buffer.from(process.env.TENANT_DB_ENCRYPTION_KEY ?? '', 'base64').length !== 32) {
  throw Error('Incomplete remote staging credentials')
}
console.log('Remote staging configuration accepted')
