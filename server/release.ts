export function releaseRevision(env: NodeJS.ProcessEnv) {
  const sha = env.RENDER_GIT_COMMIT || env.GITHUB_SHA || env.BRUBAR_RELEASE_SHA
  return sha && /^[a-f0-9]{40}$/.test(sha) ? sha : null
}

export function validateStageOrigin(origin: string | undefined) {
  const url = new URL(origin ?? '')
  if (url.protocol !== 'https:' || url.origin !== origin || ['brubar-api.onrender.com', 'brubar-web.onrender.com'].includes(url.hostname)) {
    throw Error('Configure a separate HTTPS origin for remote staging.')
  }
}

export function validateRemoteStage(env: NodeJS.ProcessEnv) {
  if (env.BRUBAR_STAGE !== 'staging') return
  if (env.NODE_ENV !== 'production' || !releaseRevision(env)) throw Error('Remote staging requires production controls and an identified revision.')
  if (env.SHARED_POSTGRES_ADMIN_URL || env.PAYMENT_WEBHOOK_PROVIDER || env.PAYMENT_WEBHOOK_SECRET) {
    throw Error('Disable automatic billing and shared provisioning in remote staging.')
  }
  validateStageOrigin(env.WEB_ORIGIN)
  const database = new URL(env.DATABASE_URL ?? '')
  if (!['postgres:', 'postgresql:'].includes(database.protocol) || database.pathname !== '/brubar_staging') {
    throw Error('A dedicated brubar_staging database is required.')
  }
}
