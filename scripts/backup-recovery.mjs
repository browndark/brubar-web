import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto'
import { mkdir, readFile, readdir, stat, unlink, writeFile } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { pathToFileURL } from 'node:url'
import path from 'node:path'

const execFileAsync = promisify(execFile)
const root = process.cwd()
const backupRoot = process.env.BACKUP_ROOT ? path.resolve(process.env.BACKUP_ROOT) : path.join(root, 'backups')
const auditPath = path.join(backupRoot, 'backup-audit.jsonl')
const key = process.env.BACKUP_ENCRYPTION_KEY

function requireKey() {
  if (!key) throw new Error('Set BACKUP_ENCRYPTION_KEY with at least 32 characters.')
  if (Buffer.from(key).length < 32) throw new Error('BACKUP_ENCRYPTION_KEY must contain at least 32 bytes.')
}

function deriveKey() {
  requireKey()
  return createHash('sha256').update(key).digest()
}

async function audit(entry) {
  await mkdir(backupRoot, { recursive: true })
  await writeFile(auditPath, `${JSON.stringify({ recordedAt: new Date().toISOString(), ...entry })}\n`, { encoding: 'utf8', flag: 'a' })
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
  const directory = path.join(backupRoot, scope, tenantId ?? 'administrative')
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

async function verifyBackup(artifactPath) {
  const encrypted = await readFile(artifactPath)
  const plaintext = decryptBackup(encrypted)
  const manifest = JSON.parse(plaintext.toString('utf8'))
  if (!manifest || !Array.isArray(manifest.records)) throw new Error('Backup manifest is invalid.')
  const plaintextSha256 = sha256(plaintext)
  const encryptedSha256 = sha256(encrypted)
  return { valid: true, plaintextSha256, encryptedSha256, recordCount: manifest.records.length }
}

async function pgDumpDatabase(databaseUrl) {
  if (!databaseUrl) throw new Error('Database URL is required.')
  try {
    const { stdout } = await execFileAsync('pg_dump', ['--format=custom', '--no-owner', '--no-acl', databaseUrl], { encoding: 'buffer', maxBuffer: 512 * 1024 * 1024 })
    return Buffer.from(stdout)
  } catch (error) {
    throw new Error(`Unable to execute pg_dump. Install PostgreSQL client tools and set the database URL. ${error instanceof Error ? error.message : ''}`)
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

export async function restoreTest(artifactPath, targetDatabase) {
  if (!targetDatabase || !targetDatabase.toLowerCase().includes('test')) throw new Error('Restore is allowed only to a database name containing test.')
  const verification = await verifyBackup(artifactPath)
  const encrypted = await readFile(artifactPath)
  const manifest = JSON.parse(decryptBackup(encrypted).toString('utf8'))
  if (manifest.format === 'brubar-pg-backup-v1' || manifest.pgDumpCustom) {
    const testDatabaseUrl = process.env.TEST_DATABASE_URL
    if (!testDatabaseUrl) throw new Error('Set TEST_DATABASE_URL for PostgreSQL restore test.')
    let testUrl
    try { testUrl = new URL(testDatabaseUrl) } catch { throw new Error('TEST_DATABASE_URL is invalid.') }
    if (!testUrl.pathname.toLowerCase().includes('test')) throw new Error('TEST_DATABASE_URL must point to a database name containing test.')
    const tempDump = path.join(process.env.TEMP ?? '/tmp', `${targetDatabase}-restore.dump`)
    await writeFile(tempDump, Buffer.from(manifest.pgDumpCustom, 'base64'))
    await execFileAsync('pg_restore', ['--clean', '--if-exists', '--no-owner', '--no-acl', '--dbname', testDatabaseUrl, tempDump], { maxBuffer: 512 * 1024 * 1024 })
    await audit({ runId: crypto.randomUUID(), scope: 'restore-test-postgresql', tenantId: manifest.tenantId ?? null, status: 'SUCCESS', storageLocation: artifactPath, encrypted: true, artifactSha256: sha256(encrypted), sizeBytes: encrypted.length, targetDatabase, recordCount: manifest.records?.length ?? null, verification })
    return { ...verification, targetDatabase, recordCount: manifest.records?.length ?? null, pgRestore: true }
  }

  const testRoot = path.resolve(process.env.BACKUP_TEST_ROOT ?? path.join(backupRoot, 'test-restores'))
  await mkdir(testRoot, { recursive: true })
  const restorePath = path.join(testRoot, `${targetDatabase}-restored.json`)
  await writeFile(restorePath, JSON.stringify({ ...manifest, restoredAt: new Date().toISOString(), sourceArtifact: artifactPath, targetDatabase }, null, 2))
  const restored = await readFile(restorePath)
  const restoredManifest = JSON.parse(restored.toString('utf8'))
  if (restoredManifest.format !== 'brubar-backup-v1' || !Array.isArray(restoredManifest.records)) throw new Error('Test restore integrity check failed.')
  await audit({ runId: crypto.randomUUID(), scope: 'restore-test', tenantId: manifest.tenantId ?? null, status: 'SUCCESS', storageLocation: artifactPath, encrypted: true, artifactSha256: sha256(encrypted), sizeBytes: encrypted.length, targetDatabase, restorePath, recordCount: manifest.records.length, verification })
  return { ...verification, targetDatabase, restorePath, recordCount: manifest.records.length }
}

export async function applyRetention() {
  const retentionDays = Number(process.env.BACKUP_RETENTION_DAYS ?? '30')
  const cutoff = Date.now() - retentionDays * 24 * 60 * 60 * 1000
  let removed = 0
  for (const scope of ['tenant', 'administrative']) {
    const scopePath = path.join(backupRoot, scope)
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
      console.log(JSON.stringify(databaseUrl ? await tenantPgBackup(tenantId, databaseUrl) : await tenantBackup(tenantId)))
    } else if (command === 'administrative') {
      const databaseUrl = process.env.ADMIN_DATABASE_URL ?? process.env.DATABASE_URL
      console.log(JSON.stringify(databaseUrl ? await administrativePgBackup(databaseUrl) : await administrativeBackup()))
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
