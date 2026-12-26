import { PrismaClient } from '@prisma/client'
import { createDecipheriv, randomUUID } from 'node:crypto'
import { constants } from 'node:fs'
import { copyFile, mkdir, readFile, realpath, rename, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { administrativePgBackup, tenantPgBackup, verifyBackup } from './backup-recovery.mjs'

function databaseUrl(value) {
  const [iv, tag, ciphertext] = value.split('.')
  const key = Buffer.from(process.env.TENANT_DB_ENCRYPTION_KEY ?? '', 'base64')
  const cipher = createDecipheriv('aes-256-gcm', key, Buffer.from(iv, 'base64url'))
  cipher.setAuthTag(Buffer.from(tag, 'base64url'))
  return Buffer.concat([cipher.update(Buffer.from(ciphertext, 'base64url')), cipher.final()]).toString()
}

async function destination() {
  const { BACKUP_ROOT: local, BACKUP_REPLICA_ROOT: replica, BACKUP_REPLICA_ID: id } = process.env
  if (!local || !replica || !id || !path.isAbsolute(local) || !path.isAbsolute(replica)) throw Error('Storage configuration required')
  const root = await realpath(replica)
  if ((await readFile(path.join(root, '.brubar-volume'), 'utf8')).trim() !== id) throw Error('Wrong backup volume')
  await mkdir(local, { recursive: true })
  const source = await realpath(local)
  const nested = (a,b) => {
    const rel = path.relative(a,b)
    return !path.isAbsolute(rel) && rel !== '..' && !rel.startsWith('..' + path.sep)
  }
  if (nested(root, source) || nested(source, root)) throw Error('Separate directories required')
  return root
}

const safeId = /^[A-Za-z0-9_-]{1,100}$/
async function inventory(client) {
  const tenants = await client.tenant.findMany({
    where: { archivedAt: null, databaseStatus: 'ACTIVE' },
    select: { id: true, encryptedDatabaseUrl: true }, orderBy: { id: 'asc' },
  })
  if (tenants.some(t => !safeId.test(t.id) || !t.encryptedDatabaseUrl)) throw Error('Incomplete database inventory')
  return [null, ...tenants]
}

async function verifySet(root, manifest, tenants, now) {
  if (!safeId.test(manifest.id) || !Array.isArray(manifest.entries) || manifest.entries.length !== tenants.length) throw Error('Incomplete set')
  const files = []
  for (const [index, tenant] of tenants.entries()) {
    const file = path.join(root, manifest.id, index + '.brubar-backup')
    const check = await verifyBackup(file)
    const age = now - Date.parse(check.createdAt)
    if (!Number.isFinite(age) || age < 0 || age > 86400000) throw Error('Stale backup')
    if (check.encryptedSha256 !== manifest.entries[index] || check.format !== 'brubar-pg-backup-v1' ||
        check.scope !== (tenant ? 'tenant' : 'administrative') || check.tenantId !== (tenant?.id ?? null)) throw Error('Wrong archive')
    files.push(file)
  }
  return files
}

export async function backupCycle(client, centralUrl) {
  const root = await destination()
  const tenants = await inventory(client)
  const id = randomUUID()
  const folder = path.join(root, id)
  await mkdir(folder, { mode: 0o700 })
  const manifest = { id, entries: [] }
  for (const [index, tenant] of tenants.entries()) {
    const backup = tenant ? await tenantPgBackup(tenant.id, databaseUrl(tenant.encryptedDatabaseUrl)) : await administrativePgBackup(centralUrl)
    await copyFile(backup.artifactPath, path.join(folder, index + '.brubar-backup'), constants.COPYFILE_EXCL)
    manifest.entries.push(backup.sha256)
  }
  const files = await verifySet(root, manifest, tenants, Date.now())
  const staged = path.join(root, id + '.tmp')
  await writeFile(staged, JSON.stringify(manifest), { flag: 'wx', mode: 0o600 })
  await rename(staged, path.join(root, 'latest.json'))
  return files
}

export async function checkCycle(client, now = Date.now()) {
  const root = await destination()
  const manifest = JSON.parse(await readFile(path.join(root, 'latest.json'), 'utf8'))
  return verifySet(root, manifest, await inventory(client), now)
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  const command = process.argv[2]
  const url = process.env.ADMIN_DATABASE_URL || process.env.DATABASE_URL
  let client
  try {
    if (!url || !['run','check'].includes(command)) throw Error('Invalid settings')
    client = new PrismaClient({ datasourceUrl: url })
    const files = command === 'run' ? await backupCycle(client, url) : await checkCycle(client)
    console.log(JSON.stringify({ command, status: 'OK', databases: files.length, at: new Date().toISOString() }))
  } catch {
    console.error(JSON.stringify({ command, status: 'CRITICAL', at: new Date().toISOString() }))
    process.exitCode = 1
  } finally {
    await client?.$disconnect()
  }
}
