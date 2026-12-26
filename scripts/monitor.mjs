import { pathToFileURL } from 'node:url'
import path from 'node:path'

function endpoint(origin, route) {
  const url = new URL(origin)
  if (url.origin !== origin || (url.protocol !== 'https:' && !(url.protocol === 'http:' && url.hostname === '127.0.0.1'))) {
    throw Error('INVALID_ORIGIN')
  }
  return new URL(route, url)
}

async function get(url) {
  const response = await fetch(url, { redirect: 'error', cache: 'no-store', signal: AbortSignal.timeout(10000) })
  if (!response.ok) throw Error('HTTP_' + response.status)
  return response
}

export async function checkService(origin, web, expected) {
  if (expected && !/^[a-f0-9]{40}$/.test(expected)) throw Error('INVALID_REVISION')
  const health = await (await get(endpoint(origin, '/health'))).json()
  if (health.ok !== true || health.service !== 'brubar-api' || health.database !== 'connected') throw Error('API_UNHEALTHY')
  if (expected && health.revision !== expected) throw Error('API_REVISION_MISMATCH')
  if (web) {
    const response = await get(endpoint(web, '/'))
    if (!response.headers.get('content-type')?.includes('text/html') || !/id=["']root["']/.test(await response.text())) throw Error('WEB_UNHEALTHY')
    if (expected) {
      const build = await (await get(endpoint(web, '/release.json'))).json()
      if (build.service !== 'brubar-web' || build.revision !== expected) throw Error('WEB_REVISION_MISMATCH')
    }
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  const start = Date.now()
  const { BRUBAR_MONITOR_ORIGIN: api, BRUBAR_WEB_ORIGIN: web, BRUBAR_EXPECTED_SHA: expected } = process.env
  try {
    await checkService(api, web, expected)
    console.log(JSON.stringify({ status: 'OK', latencyMs: Date.now() - start, webChecked: Boolean(web), revisionChecked: Boolean(expected), at: new Date().toISOString() }))
  } catch (error) {
    const reason = error.cause?.code || (/^[A-Z_0-9]+$/.test(error.message) ? error.message : error.name)
    console.error(JSON.stringify({ status: 'CRITICAL', reason, at: new Date().toISOString() }))
    process.exitCode = 1
  }
}
