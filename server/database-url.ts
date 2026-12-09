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
