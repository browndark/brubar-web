import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto'
import { mkdir, readFile, readdir, stat, unlink, writeFile } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { execFile, spawn } from 'node:child_process'
import { promisify } from 'node:util'
import { pathToFileURL } from 'node:url'
import path from 'node:path'

const execFileAsync = promisify(execFile)
const root = process.cwd()
const backupRoot = () => path.resolve(process.env.BACKUP_ROOT || path.join(root, 'backups'))

function requireKey() {
  const key = process.env.BACKUP_ENCRYPTION_KEY
  if (!key) throw new Error('Set BACKUP_ENCRYPTION_KEY with at least 32 characters.')
  if (Buffer.from(key).length < 32) throw new Error('BACKUP_ENCRYPTION_KEY must contain at least 32 bytes.')
}

function deriveKey() {
  requireKey()
  return createHash('sha256').update(process.env.BACKUP_ENCRYPTION_KEY).digest()
}

async function audit(entry) {
  await mkdir(backupRoot(), { recursive: true })
  await writeFile(path.join(backupRoot(), 'backup-audit.jsonl'), `${JSON.stringify({ recordedAt: new Date().toISOString(), ...entry })}\n`, { encoding: 'utf8', flag: 'a' })
}

function sha256(buffer) {
  return createHash('sha256').update(buffer).digest('hex')
}

export function encryptBackup(buffer) {
  const iv = randomBytes(12)
  const cipher = createCipheriv('aes-256-gcm', deriveKey(), iv)
  const ciphertext = Buffer.concat([cipher.update(buffer), cipher.final()])
  return Buffer.concat([Buffer.from('BRUBAR1'), iv, cipher.getAuthTag(), ciphertext])
}

export function decryptBackup(buffer) {
  if (!buffer.subarray(0, 7).equals(Buffer.from('BRUBAR1'))) throw new Error('Invalid encrypted backup header.')
  const iv = buffer.subarray(7, 19)
  const tag = buffer.subarray(19, 35)
  const ciphertext = buffer.subarray(35)
  const decipher = createDecipheriv('aes-256-gcm', deriveKey(), iv)
  decipher.setAuthTag(tag)
  return Buffer.concat([decipher.update(ciphertext), decipher.final()])
}

async function createBackup(scope, tenantId, sourceBuffer) {
  const now = new Date()
  const runId = crypto.randomUUID()
  const directory = path.join(backupRoot(), scope, tenantId ?? 'administrative')
  await mkdir(directory, { recursive: true })
  const encrypted = encryptBackup(sourceBuffer)
  const sha256 = sha256Artifact(encrypted)
  const artifactPath = path.join(directory, `${runId}.brubar-backup`)
  await writeFile(artifactPath, encrypted)
  const retentionDays = Number(process.env.BACKUP_RETENTION_DAYS ?? '30')
  const expiresAt = new Date(now.getTime() + retentionDays * 24 * 60 * 60 * 1000)
  await audit({ runId, scope, tenantId: tenantId ?? null, status: 'SUCCESS', storageLocation: artifactPath, encrypted: true, artifactSha256: sha256, sizeBytes: encrypted.length, startedAt: now.toISOString(), completedAt: new Date().toISOString(), expiresAt: expiresAt.toISOString() })
  return { runId, artifactPath, sha256, sizeBytes: encrypted.length, expiresAt }
}

function sha256Artifact(buffer) {
  return sha256(buffer)
}

function recordCount(manifest) {
  const formats = new Map([
    ['brubar-backup-v1', ['records']],
    ['brubar-tenant-backup-v1', ['establishment','users','tables','products','orders','payments','reviews','retentionPolicies','financialLedger']],
    ['brubar-administrative-backup-v1', ['tenants','plans','couponRedemptions','tenantPayments','crmProfiles','supportTickets','auditLogs']],
  ])
  if (manifest?.format === 'brubar-pg-backup-v1') {
    const dump = Buffer.from(manifest.pgDumpCustom ?? '', 'base64')
    if (dump.length < 16 || dump.toString('ascii', 0, 5) !== 'PGDMP' || dump.toString('base64') !== manifest.pgDumpCustom) throw new Error('Invalid PostgreSQL archive.')
    return null
  }
  const fields = formats.get(manifest?.format)
  if (!fields || fields.some(field => !Array.isArray(manifest[field]))) throw new Error('Backup manifest is invalid.')
  return fields.reduce((sum, field) => sum + manifest[field].length, 0)
}

function inspectBackup(encrypted) {
  const plaintext = decryptBackup(encrypted)
  const manifest = JSON.parse(plaintext.toString('utf8'))
  const plaintextSha256 = sha256(plaintext)
  const encryptedSha256 = sha256(encrypted)
  return { manifest, verification: { valid: true, format: manifest.format, scope: manifest.scope, tenantId: manifest.tenantId ?? null, createdAt: manifest.createdAt, plaintextSha256, encryptedSha256, recordCount: recordCount(manifest) } }
}

export async function verifyBackup(artifactPath) {
  return inspectBackup(await readFile(artifactPath)).verification
}

function pgConnection(databaseUrl) {
  const url = new URL(databaseUrl)
  if (!['postgres:', 'postgresql:'].includes(url.protocol)) throw new Error('PostgreSQL URL required.')
  if (url.hostname.endsWith('.neon.tech')) {
    url.hostname = url.hostname.replace(/-pooler\./, '.')
    url.searchParams.set('sslmode', 'require')
  }
  for (const option of ['schema','connection_limit','pool_timeout','pgbouncer','statement_cache_size','sslaccept']) url.searchParams.delete(option)
  const env = { ...process.env, PGPASSWORD: decodeURIComponent(url.password) }
  url.password = ''
  return { url: url.href, env }
}

async function pgDumpDatabase(databaseUrl) {
  if (!databaseUrl) throw new Error('Database URL is required.')
  try {
    const connection = pgConnection(databaseUrl)
    const { stdout } = await execFileAsync('pg_dump', ['--format=custom', '--no-owner', '--no-acl', connection.url], { env: connection.env, encoding: 'buffer', maxBuffer: 512 * 1024 * 1024 })
    return Buffer.from(stdout)
  } catch {
    throw new Error('Unable to execute pg_dump. Check client tools and connection settings.')
  }
}

export async function tenantBackup(tenantId, fixtureSource) {
  const records = fixtureSource ?? [{ kind: 'fixture', tenantId, note: 'Synthetic test record' }]
  const manifest = { format: 'brubar-backup-v1', scope: 'tenant', tenantId, createdAt: new Date().toISOString(), records }
  return createBackup('tenant', tenantId, Buffer.from(JSON.stringify(manifest, null, 2)))
}

export async function tenantPgBackup(tenantId, databaseUrl) {
  const dump = await pgDumpDatabase(databaseUrl)
  const manifest = { format: 'brubar-pg-backup-v1', scope: 'tenant', tenantId, createdAt: new Date().toISOString(), pgDumpCustom: dump.toString('base64') }
  return createBackup('tenant', tenantId, Buffer.from(JSON.stringify(manifest)))
}

export async function administrativePgBackup(databaseUrl) {
  const dump = await pgDumpDatabase(databaseUrl)
  const manifest = { format: 'brubar-pg-backup-v1', scope: 'administrative', createdAt: new Date().toISOString(), pgDumpCustom: dump.toString('base64') }
  return createBackup('administrative', null, Buffer.from(JSON.stringify(manifest)))
}

export async function administrativeBackup(fixtureSource) {
  const records = fixtureSource ?? [{ kind: 'fixture', name: 'Synthetic central database record' }]
  const manifest = { format: 'brubar-backup-v1', scope: 'administrative', createdAt: new Date().toISOString(), records }
  return createBackup('administrative', null, Buffer.from(JSON.stringify(manifest, null, 2)))
}

export async function restoreArchive(artifactPath, destination, subject, expectedHash) {
  const encrypted = await readFile(artifactPath)
  if (sha256(encrypted) !== expectedHash) throw Error('Backup digest mismatch')
  const { manifest } = inspectBackup(encrypted)
  if (manifest.format !== 'brubar-pg-backup-v1' ||
      (subject === 'master' ? manifest.scope !== 'administrative' : manifest.scope !== 'tenant' || manifest.tenantId !== subject)) {
    throw Error('Backup scope mismatch')
  }
  await restoreDump(manifest, destination)
}

async function restoreDump(manifest, destination) {
  const connection = pgConnection(destination)
  // Keep the decrypted archive off disk, including on Windows.
  await new Promise((resolve, reject) => {
    const child = spawn('pg_restore', ['--single-transaction', '--exit-on-error', '--no-owner', '--no-acl', '--dbname', connection.url], {
      env: connection.env, windowsHide: true, stdio: ['pipe', 'ignore', 'pipe'],
    })
    let stderr = ''
    child.stderr.on('data', chunk => { stderr = (stderr + chunk).slice(-2000) })
    child.once('error', error => reject(new Error(`PostgreSQL restore failed to start pg_restore: ${error.message}`)))
    child.once('close', code => code === 0 ? resolve() : reject(new Error(`PostgreSQL restore failed (exit ${code}): ${stderr.trim() || 'no stderr'}`)))
    child.stdin.on('error', error => { if (error.code !== 'EPIPE') reject(error) })
    child.stdin.end(Buffer.from(manifest.pgDumpCustom, 'base64'))
  })
}

export async function restoreTest(artifactPath, targetDatabase) {
  if (!/^[a-z0-9_]{1,63}$/i.test(targetDatabase ?? '') || !/(^|_)test(_|$)/i.test(targetDatabase)) throw new Error('Dedicated test database required.')
  const encrypted = await readFile(artifactPath)
  const { manifest, verification } = inspectBackup(encrypted)
  if (manifest.format === 'brubar-pg-backup-v1') {
    const testDatabaseUrl = process.env.TEST_DATABASE_URL
    if (!testDatabaseUrl) throw new Error('Set TEST_DATABASE_URL for PostgreSQL restore test.')
    let testUrl
    try { testUrl = new URL(testDatabaseUrl) } catch { throw new Error('TEST_DATABASE_URL is invalid.') }
    if (!['postgres:', 'postgresql:'].includes(testUrl.protocol) || testUrl.pathname !== '/' + targetDatabase ||
        [...testUrl.searchParams.keys()].some(key => !['sslmode','channel_binding','connect_timeout'].includes(key))) throw new Error('Exact test database URL required.')
    await restoreDump(manifest, testDatabaseUrl)
    await audit({ runId: crypto.randomUUID(), scope: 'restore-test-postgresql', tenantId: manifest.tenantId ?? null, status: 'SUCCESS', storageLocation: artifactPath, encrypted: true, artifactSha256: sha256(encrypted), sizeBytes: encrypted.length, targetDatabase, recordCount: manifest.records?.length ?? null, verification })
    return { ...verification, targetDatabase, recordCount: manifest.records?.length ?? null, pgRestore: true }
  }

  const testRoot = path.resolve(process.env.BACKUP_TEST_ROOT ?? path.join(backupRoot(), 'test-restores'))
  await mkdir(testRoot, { recursive: true })
  const restorePath = path.join(testRoot, `${targetDatabase}-${crypto.randomUUID()}-restored.json`)
  await writeFile(restorePath, JSON.stringify({ ...manifest, restoredAt: new Date().toISOString(), sourceArtifact: artifactPath, targetDatabase }, null, 2), { flag: 'wx', mode: 0o600 })
  const restored = await readFile(restorePath)
  const restoredManifest = JSON.parse(restored.toString('utf8'))
  if (restoredManifest.format !== manifest.format || recordCount(restoredManifest) !== verification.recordCount) throw new Error('Test restore integrity check failed.')
  await audit({ runId: crypto.randomUUID(), scope: 'restore-test', tenantId: manifest.tenantId ?? null, status: 'SUCCESS', storageLocation: artifactPath, encrypted: true, artifactSha256: sha256(encrypted), sizeBytes: encrypted.length, targetDatabase, restorePath, recordCount: verification.recordCount, verification })
  return { ...verification, targetDatabase, restorePath, recordCount: verification.recordCount }
}

export async function applyRetention() {
  const retentionDays = Number(process.env.BACKUP_RETENTION_DAYS ?? '30')
  const cutoff = Date.now() - retentionDays * 24 * 60 * 60 * 1000
  let removed = 0
  for (const scope of ['tenant', 'administrative']) {
    const scopePath = path.join(backupRoot(), scope)
    if (!existsSync(scopePath)) continue
    const entries = await readdir(scopePath)
    for (const tenantFolder of entries) {
      const folder = path.join(scopePath, tenantFolder)
      const info = await stat(folder)
      if (!info.isDirectory()) continue
      for (const file of await readdir(folder)) {
        const filePath = path.join(folder, file)
        const fileInfo = await stat(filePath)
        if (fileInfo.isFile() && fileInfo.mtimeMs < cutoff) {
          await unlink(filePath)
          removed++
        }
      }
    }
  }
  await audit({ runId: crypto.randomUUID(), scope: 'retention', status: 'SUCCESS', removedArtifacts: removed, retentionDays })
  return removed
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  const command = process.argv[2] ?? 'tenant'
  try {
    if (command === 'tenant') {
      const tenantId = process.argv[3] ?? 'tenant-ficticio'
      const databaseUrl = process.env.TENANT_DATABASE_URL
      if (!databaseUrl || !process.argv[3]) throw new Error('Tenant ID and TENANT_DATABASE_URL required.')
      console.log(JSON.stringify(await tenantPgBackup(tenantId, databaseUrl)))
    } else if (command === 'administrative') {
      const databaseUrl = process.env.ADMIN_DATABASE_URL ?? process.env.DATABASE_URL
      console.log(JSON.stringify(await administrativePgBackup(databaseUrl)))
    } else if (command === 'verify') {
      console.log(JSON.stringify(await verifyBackup(process.argv[3])))
    } else if (command === 'restore-test') {
      console.log(JSON.stringify(await restoreTest(process.argv[3], process.argv[4] ?? 'brubar_backup_test')))
    } else if (command === 'retention') {
      console.log(JSON.stringify({ removed: await applyRetention() }))
    } else {
      throw new Error(`Unknown command: ${command}`)
    }
  } catch (error) {
    await audit({ runId: crypto.randomUUID(), scope: command, status: 'FAILURE', errorMessage: error instanceof Error ? error.message : 'Unknown error' }).catch(() => undefined)
    console.error(error instanceof Error ? error.message : error)
    process.exitCode = 1
  }
}
