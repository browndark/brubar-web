import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import os from 'node:os'
import { promisify } from 'node:util'

const execute = promisify(execFile)
const origin = 'http://127.0.0.1:18787'
const apiPid = Number(process.argv[2])
const durationMs = 6000
const pause = (milliseconds) => new Promise((resolve) => setTimeout(resolve, milliseconds))
if (process.platform !== 'win32' || !Number.isInteger(apiPid) || apiPid <= 0) throw new Error('Provide the local API process ID on Windows.')

async function measurements() {
  const [memory, connections] = await Promise.all([
    execute('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', `(Get-Process -Id ${apiPid} -ErrorAction Stop).WorkingSet64`]),
    execute('docker', ['compose', '-f', 'docker-compose.staging.yml', 'exec', '-T', 'postgres', 'psql', '-X', '-U', 'brubar_staging', '-d', 'postgres', '-Atc', 'SELECT count(*) FROM pg_stat_activity WHERE datname IS NOT NULL']),
  ])
  const apiMemoryBytes = Number(memory.stdout.trim())
  const databaseConnections = Number(connections.stdout.trim())
  if (!Number.isFinite(apiMemoryBytes) || apiMemoryBytes <= 0 || !Number.isInteger(databaseConnections)) throw new Error('Resource measurements unavailable; stopping.')
  return { apiMemoryBytes, databaseConnections, freeSystemMemoryBytes: os.freemem() }
}

function percentile(samples, ratio) {
  if (!samples.length) return null
  const sorted = [...samples].sort((first, second) => first - second)
  return Math.round(sorted[Math.ceil(sorted.length * ratio) - 1] * 100) / 100
}

const health = await fetch(`${origin}/health`, { signal: AbortSignal.timeout(5000) })
assert.equal(health.status, 200)
assert.equal((await health.json()).service, 'brubar-api')
const menu = await fetch(`${origin}/api/public/horizonte-staging/menu`, { signal: AbortSignal.timeout(5000) })
assert.equal(menu.status, 200)
assert.equal((await menu.json()).establishment.name, 'Bar Horizonte Fictício')
const baseline = await measurements()
if (baseline.freeSystemMemoryBytes < 1024 ** 3 || baseline.databaseConnections >= 70 || baseline.apiMemoryBytes >= 512 * 1024 ** 2) throw new Error('Insufficient local resource headroom; load not started.')

const results = []
for (const users of [10, 50, 100]) {
  const start = performance.now()
  const samples = []
  const resourceSamples = []
  let errors = 0
  let attempts = 0
  let stopReason = ''
  const abort = new AbortController()
  const monitor = async () => {
    while (!abort.signal.aborted && performance.now() - start < durationMs) {
      try {
        const sample = await measurements()
        resourceSamples.push(sample)
        if (sample.freeSystemMemoryBytes < 1024 ** 3 || sample.databaseConnections >= 70 || sample.apiMemoryBytes >= 512 * 1024 ** 2) stopReason = 'Resource safety threshold reached.'
      } catch {
        stopReason = 'Resource monitoring failed.'
      }
      if (stopReason) abort.abort()
      else await pause(1500)
    }
  }
  const worker = async () => {
    while (!abort.signal.aborted && performance.now() - start < durationMs) {
      const requestStart = performance.now()
      attempts += 1
      try {
        const response = await fetch(`${origin}/api/public/horizonte-staging/menu`, { signal: AbortSignal.any([abort.signal, AbortSignal.timeout(3000)]) })
        if (!response.ok) errors += 1
        await response.arrayBuffer()
      } catch {
        if (!abort.signal.aborted) errors += 1
      }
      samples.push(performance.now() - requestStart)
      if (samples.length >= 20 && (errors / samples.length > 0.05 || percentile(samples, 0.95) >= 2000)) {
        stopReason = 'HTTP error or latency threshold reached.'
        abort.abort()
      }
      if (!abort.signal.aborted) await pause(1000)
    }
  }
  await Promise.all([monitor(), ...Array.from({ length: users }, () => worker())])
  const elapsed = (performance.now() - start) / 1000
  results.push({ users, elapsedSeconds: Number(elapsed.toFixed(2)), attempts, errors, requestsPerSecond: Number((attempts / elapsed).toFixed(2)), latencyMs: { p50: percentile(samples, 0.5), p95: percentile(samples, 0.95), p99: percentile(samples, 0.99) }, resourceSamples: resourceSamples.length, maxApiMemoryMiB: resourceSamples.length ? Number((Math.max(...resourceSamples.map((sample) => sample.apiMemoryBytes)) / 1024 ** 2).toFixed(2)) : null, maxDatabaseConnections: resourceSamples.length ? Math.max(...resourceSamples.map((sample) => sample.databaseConnections)) : null, minFreeSystemMemoryMiB: resourceSamples.length ? Number((Math.min(...resourceSamples.map((sample) => sample.freeSystemMemoryBytes)) / 1024 ** 2).toFixed(2)) : null, stopReason: stopReason || null })
  if (stopReason || !resourceSamples.length) break
}
console.log(JSON.stringify({ environment: 'local-only', endpoint: '/api/public/horizonte-staging/menu', checkedAt: new Date().toISOString(), baseline, results }, null, 2))
if (results.length !== 3 || results.some((result) => result.stopReason)) process.exitCode = 1