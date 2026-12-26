import { createHash } from 'node:crypto'

const neonHost = /^(ep-[a-z0-9-]+)\.([a-z0-9-]+\.)+(aws|azure)\.neon\.tech$/i

export function isNeon(value: string) {
  return neonHost.test(new URL(value).hostname)
}

// Ignore client-supplied routing options. Compute ID and database identify the target.
export function neonUrl(value: string, pooled: boolean) {
  const url = new URL(value)
  if (!isNeon(value) || !['postgres:', 'postgresql:'].includes(url.protocol) ||
      !url.username || !url.password || !/^\/[a-zA-Z0-9_-]{1,63}$/.test(url.pathname) ||
      (url.port && url.port !== '5432') || url.hash || url.searchParams.has('options')) {
    throw new Error('Invalid Neon database URL')
  }
  const parts = url.hostname.split('.')
  parts[0] = parts[0].replace(/-pooler$/, '') + (pooled ? '-pooler' : '')
  url.hostname = parts.join('.')
  url.search = 'sslmode=require&sslaccept=strict&connect_timeout=15&pool_timeout=20&connection_limit=' + (pooled ? '3' : '1')
  return url.href
}

export function directUrl(value: string) {
  return isNeon(value) ? neonUrl(value, false) : value
}

export function databaseResourceId(value: string) {
  const url = new URL(directUrl(value))
  return createHash('sha256').update(JSON.stringify([url.hostname.toLowerCase(), url.port || '5432', decodeURIComponent(url.pathname)])).digest('hex')
}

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
  try {
    if (isNeon(value)) return neonUrl(value, true)
  } catch {
    return undefined
  }
  const renderUrl = normalizeRenderInternalDatabaseUrl(value)
  if (renderUrl) return renderUrl
  if (nodeEnv !== 'development' && nodeEnv !== 'staging') return undefined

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

export function buildTenantDatabaseName(tenantId: string) {
  if (!/^[a-zA-Z0-9-]+$/.test(tenantId)) return undefined
  const suffix = tenantId.replace(/-/g, '').slice(0, 16).toLowerCase()
  if (!suffix) return undefined
  return `brubar_tenant_${suffix}`
}

export function buildSharedTenantDatabaseUrl(adminUrl: string, tenantId: string) {
  let url: URL
  try {
    url = new URL(adminUrl.trim())
  } catch {
    return undefined
  }
  const databaseName = buildTenantDatabaseName(tenantId)
  if (!databaseName) return undefined
  if (!['postgres:', 'postgresql:'].includes(url.protocol) || !url.username || !url.password || url.hash) return undefined
  url.pathname = `/${databaseName}`
  url.searchParams.set('sslmode', 'require')
  return { databaseName, databaseUrl: url.toString() }
}

export function buildTenantDatabaseRole(tenantId: string) {
  if (!/^[a-zA-Z0-9-]+$/.test(tenantId)) return undefined
  const suffix = tenantId.replace(/-/g, '').slice(0, 16).toLowerCase()
  return suffix ? `brubar_${suffix}` : undefined
}

export function buildTenantCredentialUrl(databaseUrl: string, username: string, password: string, connectionLimit = 5) {
  let url: URL
  try {
    url = new URL(databaseUrl)
  } catch {
    return undefined
  }
  if (!['postgres:', 'postgresql:'].includes(url.protocol)) return undefined
  url.username = username
  url.password = password
  url.searchParams.set('connection_limit', String(connectionLimit))
  url.searchParams.set('pool_timeout', '20')
  url.searchParams.set('sslmode', 'require')
  return url.toString()
}
