export function normalizeRenderInternalDatabaseUrl(value: string) {
  let url: URL
  try {
    url = new URL(value.trim())
  } catch {
    return undefined
  }

  const isPostgres = url.protocol === 'postgres:' || url.protocol === 'postgresql:'
  const isRenderHost = url.hostname.endsWith('.render.com') || /^dpg-[a-z0-9-]+$/i.test(url.hostname)
  if (!isPostgres || !isRenderHost || !url.username || !url.password || !url.pathname || (url.port && url.port !== '5432') || url.hash) return undefined

  url.searchParams.set('sslmode', 'require')
  return url.toString()
}

export function normalizeTenantDatabaseUrl(value: string, nodeEnv = process.env.NODE_ENV) {
  const renderUrl = normalizeRenderInternalDatabaseUrl(value)
  if (renderUrl) return renderUrl
  if (nodeEnv !== 'development') return undefined

  let url: URL
  try {
    url = new URL(value.trim())
  } catch {
    return undefined
  }

  const isPostgres = url.protocol === 'postgres:' || url.protocol === 'postgresql:'
  const isLoopback = url.hostname === 'localhost' || url.hostname === '127.0.0.1'
  if (!isPostgres || !isLoopback || !url.username || !url.password || !url.pathname || url.hash) return undefined
  return url.toString()
}
