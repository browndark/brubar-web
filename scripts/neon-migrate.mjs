import { isDeepStrictEqual } from 'node:util'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { withDatabase } from '../server/database-binding.ts'
import { databaseResourceId, neonUrl } from '../server/database-url.ts'
import { decryptDatabaseUrl, encryptionKey } from '../server/database-crypto.ts'
import { encryptBackup, decryptBackup } from './backup-recovery.mjs'
import { backupDatabase, check, CheckError, fingerprint, inspect, linkRestoredMaster, prepareTarget, verifyRuntime } from './neon-database.mjs'
import { checkSubject, createProject, projectAccess, projectMap, required } from './neon-projects.mjs'

export function renderSource(value, override) {
  const original = new URL(value)
  const url = new URL(override || value)
  const resource = original.hostname.split('.')[0]
  check(/^dpg-[a-z0-9-]+$/.test(resource) && (original.hostname === resource || original.hostname.endsWith('.render.com')) &&
    url.hostname.split('.')[0] === resource && /^dpg-[a-z0-9-]+(\.[a-z0-9-]+)*\.render\.com$/.test(url.hostname) &&
    url.pathname === original.pathname && /^\/[a-zA-Z0-9_-]+$/.test(url.pathname) &&
    ['postgres:', 'postgresql:'].includes(url.protocol) && (!url.port || url.port === '5432') && url.username && url.password,
  'Expected a matching Render external PostgreSQL URL. Check RENDER_TENANT_URLS.')
  url.search = 'sslmode=require&sslaccept=strict&connect_timeout=20'
  url.hash = ''
  return url.href
}

async function inventory() {
  const source = renderSource(required('RENDER_SOURCE_URL'))
  encryptionKey()
  const master = { subject: 'master', source }
  const linked = await withDatabase(source, db => db.$queryRaw`SELECT id, "databaseStatus", "encryptedDatabaseUrl" FROM public."Tenant" ORDER BY id`)
  const overrides = JSON.parse(process.env.RENDER_TENANT_URLS || '{}')
  const items = [master]
  const ids = new Set([databaseResourceId(source)])
  for (const row of linked) {
    check(row.databaseStatus !== 'LINKING', 'Provisioning is still in progress')
    check(row.encryptedDatabaseUrl || row.databaseStatus !== 'ACTIVE', 'Active tenant has no connection')
    if (!row.encryptedDatabaseUrl) continue
    checkSubject(row.id)
    check(row.id !== 'master', 'Reserved tenant ID')
    const url = renderSource(decryptDatabaseUrl(row.encryptedDatabaseUrl), overrides[row.id])
    check(!ids.has(databaseResourceId(url)), 'Duplicate source database')
    ids.add(databaseResourceId(url))
    items.push({ subject: row.id, source: url, original: row.encryptedDatabaseUrl })
  }
  for (const item of items) {
    const meta = await inspect(item.source, item.subject)
    check(meta.major <= 18, 'Destination would downgrade PostgreSQL')
    console.log(JSON.stringify({ subject: item.subject, ...meta }))
  }
  return items
}

async function destinations(items, empty) {
  const ids = projectMap(items.map(item => item.subject), JSON.parse(required('NEON_PROJECTS')))
  const endpoints = new Set()
  for (const [index, item] of items.entries()) {
    Object.assign(item, await projectAccess(ids[index], item.subject))
    const host = new URL(item.admin).hostname
    check(!endpoints.has(host), 'Repeated Neon endpoint')
    endpoints.add(host)
    if (empty) await inspect(item.admin, item.subject, true)
  }
}

async function checkRoutes(items) {
  const [master, ...shops] = items
  const runtime = await master.readRuntime()
  await verifyRuntime(runtime, 'master')
  const rows = await withDatabase(runtime, db => db.tenant.findMany({
    where: { encryptedDatabaseUrl: { not: null } },
    select: { id: true, encryptedDatabaseUrl: true, databaseResourceId: true },
  }))
  check(rows.length === shops.length, 'Incomplete routing')
  for (const shop of shops) {
    const row = rows.find(t => t.id === shop.subject)
    check(row && row.databaseResourceId === databaseResourceId(shop.admin), 'Wrong target in master')
    const url = decryptDatabaseUrl(row.encryptedDatabaseUrl)
    check(databaseResourceId(url) === row.databaseResourceId && url === neonUrl(url, true), 'Wrong pooled route')
    await verifyRuntime(url, shop.subject)
  }
}

async function save(file, data) {
  await writeFile(file, encryptBackup(Buffer.from(JSON.stringify(data))), { flag: 'wx', mode: 0o600 })
}

async function stable(items, snapshot) {
  for (const item of items) {
    const expected = snapshot[item.subject]
    check(expected && expected.resource === databaseResourceId(item.source) &&
      isDeepStrictEqual(expected.before, await fingerprint(item.source)), 'Source changed. Do not cut over.')
  }
  check(items.length === Object.keys(snapshot).length, 'Source inventory changed')
}

async function main(command) {
  if (command === 'create') {
    const subject = required('NEON_CREATE_SUBJECT')
    checkSubject(subject)
    const root = required('BACKUP_ROOT')
    check(path.isAbsolute(root), 'Set an absolute backup directory')
    await mkdir(root, { recursive: true })
    const file = path.join(root, 'project-' + subject + '.json')
    await writeFile(file, JSON.stringify({ subject, status: 'requested' }), { flag: 'wx', mode: 0o600 })
    await createProject(subject, id => writeFile(file, JSON.stringify({ subject, id })))
    console.log('Neon project created. Project ID saved in the operator directory.')
    return
  }
  if (command === 'init') {
    const subject = required('NEON_INIT_SUBJECT')
    checkSubject(subject)
    const access = await projectAccess(required('NEON_INIT_PROJECT'), subject)
    await prepareTarget({ subject, ...access })
    console.log('Empty database ready. Select the restricted role in Neon.')
    return
  }
  check(['inventory','backup','preflight','copy','verify'].includes(command), 'Expected inventory, backup, create, init, preflight, copy or verify')
  const items = await inventory()
  if (command === 'inventory') return
  if (command !== 'backup') await destinations(items, command !== 'verify')
  if (command === 'preflight') return
  const root = required('BACKUP_ROOT')
  check(path.isAbsolute(root), 'Set an absolute backup directory')
  const key = required('BACKUP_ENCRYPTION_KEY')
  check(Buffer.byteLength(key) >= 32 && key !== process.env.TENANT_DB_ENCRYPTION_KEY, 'Use an independent backup key')
  const file = path.join(root, 'source.brubar-manifest')
  if (command === 'verify') {
    const snapshot = JSON.parse(decryptBackup(await readFile(file)).toString())
    await stable(items, snapshot)
    await checkRoutes(items)
    const receipt = JSON.parse(decryptBackup(await readFile(path.join(root, 'targets.brubar-manifest'))).toString())
    for (const item of items) {
      const result = receipt[item.subject]
      check(result?.resource === databaseResourceId(item.admin) &&
        isDeepStrictEqual(result.after, await fingerprint(item.admin)), 'Destination changed since restore')
    }
    console.log('Verified unchanged sources, restored targets and pooled routes. API switch is separate.')
    return
  }
  if (command === 'copy') check(process.env.BRUBAR_SOURCE_FROZEN === 'true', 'Pause all writers and confirm BRUBAR_SOURCE_FROZEN')
  await mkdir(root, { recursive: true })
  await writeFile(path.join(root, 'migration.lock'), command, { flag: 'wx', mode: 0o600 })
  const snapshot = {}
  for (const item of items) {
    snapshot[item.subject] = { ...await backupDatabase(item), resource: databaseResourceId(item.source) }
  }
  await save(file, snapshot)
  await stable(items, snapshot)
  if (command === 'backup') return
  const [master, ...shops] = items
  for (const shop of shops) shop.runtime = await prepareTarget(shop, snapshot[shop.subject])
  master.runtime = await prepareTarget(master, snapshot.master)
  await stable(items, snapshot)
  await linkRestoredMaster(master.runtime, shops)
  await checkRoutes(items)
  const receipt = {}
  for (const item of items) receipt[item.subject] = { resource: databaseResourceId(item.admin), after: await fingerprint(item.admin) }
  await save(path.join(root, 'targets.brubar-manifest'), receipt)
  await stable(items, snapshot)
  console.log('Copy validated. Run verify before switching DATABASE_URL. Source and deployment unchanged.')
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  main(process.argv[2]).catch(error => {
    const code = error.code || error.errorCode
    const reason = error instanceof CheckError ? error.message : /^[A-Z0-9_]+$/.test(code) ? code : 'Check protected configuration, permissions and tools'
    console.error('Neon migration stopped:', reason)
    process.exitCode = 1
  })
}
