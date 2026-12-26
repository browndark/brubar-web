import { randomBytes } from 'node:crypto'
import { isDeepStrictEqual } from 'node:util'
import { bindDatabase, deploySchema, verifyBinding, verifyNeonRuntime, withDatabase } from '../server/database-binding.ts'
import { databaseResourceId, directUrl } from '../server/database-url.ts'
import { decryptDatabaseUrl, encryptDatabaseUrl } from '../server/database-crypto.ts'
import { administrativePgBackup, tenantPgBackup, restoreArchive, verifyBackup } from './backup-recovery.mjs'

export class CheckError extends Error {}
export function check(condition, message) {
  if (!condition) throw new CheckError(message)
}

const localTables = ['Establishment','AdminUser','VenueTable','Product','Order','Payment','Review','FinancialLedger','RetentionPolicy','SyncChange']
const identifier = name => {
  check(/^[A-Za-z_][A-Za-z0-9_]{0,62}$/.test(name), 'Unexpected SQL identifier')
  return '"' + name + '"'
}

async function tables(db) {
  const rows = await db.$queryRaw`SELECT tablename FROM pg_tables WHERE schemaname = 'public' ORDER BY tablename COLLATE "C"`
  return rows.map(row => row.tablename)
}

// Hash the multiset of rows in each table, independent of heap order and locale.
// Only short digests leave Postgres. This includes SyncChange and Prisma history.
export async function fingerprint(url) {
  return withDatabase(url, db => db.$transaction(async tx => {
    await tx.$executeRawUnsafe("SET LOCAL TIME ZONE 'UTC'")
    const result = {}
    for (const name of await tables(tx)) {
      const [row] = await tx.$queryRawUnsafe(`
        SELECT count(*)::text AS n, encode(sha256(convert_to(coalesce(string_agg(h, '' ORDER BY h COLLATE "C"), ''), 'UTF8')), 'hex') AS digest
        FROM (SELECT encode(sha256(convert_to(to_jsonb(t)::text, 'UTF8')), 'hex') AS h
              FROM public.${identifier(name)} AS t) AS records`)
      result[name] = row
    }
    return result
  }, { isolationLevel: 'RepeatableRead', timeout: 600000 }))
}

export async function inspect(url, subject, empty = false) {
  return withDatabase(url, async db => {
    const list = await tables(db)
    const [meta] = await db.$queryRaw`SELECT current_setting('server_version_num')::int / 10000 AS major,
      pg_database_size(current_database())::text AS bytes`
    if (empty) {
      check(!list.length, 'Destination already contains tables')
      const [other] = await db.$queryRaw`SELECT EXISTS (
        SELECT FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
        WHERE n.nspname !~ '^pg_' AND n.nspname <> 'information_schema' AND c.relkind IN ('r','p','v','m','S','f')
          AND NOT EXISTS (SELECT FROM pg_depend d WHERE d.classid = 'pg_class'::regclass AND d.objid=c.oid AND d.deptype='e')
      ) AS occupied`
      check(!other.occupied, 'Expected an empty database')
      return meta
    }
    check(['Tenant','SyncChange','_prisma_migrations'].every(name => list.includes(name)), 'Unrecognized source schema')
    if (list.includes('DatabaseBinding')) {
      const row = await db.databaseBinding.findUnique({ where: { id: 1 } })
      check(!row || row.subject === subject, 'Database binding mismatch')
    }
    if (subject !== 'master') {
      const [state] = await db.$queryRaw`SELECT
        EXISTS(SELECT FROM "Tenant") OR
        EXISTS(SELECT FROM "SyncChange" WHERE "establishmentId" <> ${subject}) OR
        EXISTS(SELECT FROM "AdminUser" WHERE id <> ${'user-' + subject}) AS mismatch,
        EXISTS(SELECT FROM "SyncChange" WHERE "establishmentId" = ${subject}) OR
        EXISTS(SELECT FROM "AdminUser" WHERE id = ${'user-' + subject}) AS identified`
      check(!state.mismatch && state.identified, 'Unverified tenant source')
    } else {
      for (const [table, column] of [['MasterMfaEnrollment','secretEncrypted'],['CrmProfile','mfaSecretEncrypted'],['Tenant','mfaSecretEncrypted']]) {
        if (!list.includes(table)) continue
        const [exists] = await db.$queryRaw`SELECT EXISTS(SELECT FROM information_schema.columns
          WHERE table_schema='public' AND table_name=${table} AND column_name=${column}) AS ok`
        if (!exists.ok) continue
        const secrets = await db.$queryRawUnsafe('SELECT ' + identifier(column) + ' AS secret FROM ' + identifier(table) + ' WHERE ' + identifier(column) + ' IS NOT NULL')
        for (const row of secrets) decryptDatabaseUrl(row.secret)
      }
    }
    return meta
  })
}

export async function backupDatabase({ subject, source }) {
  const before = await fingerprint(source)
  const archive = subject === 'master' ? await administrativePgBackup(source) : await tenantPgBackup(subject, source)
  const report = await verifyBackup(archive.artifactPath)
  check(report.encryptedSha256 === archive.sha256 && report.tenantId === (subject === 'master' ? null : subject), 'Backup verification failed')
  check(isDeepStrictEqual(before, await fingerprint(source)), 'Source changed during dump')
  return { ...archive, before }
}

// Neon rejects pre-hashed credentials. The initial password is never usable:
// NOLOGIN remains in effect until the Neon API rotates it outside SQL.
async function grantRuntime(db, subject, admin, roleName) {
  const role = identifier(roleName)
  const database = identifier(decodeURIComponent(new URL(admin).pathname.slice(1)))
  const temporary = randomBytes(30).toString('base64url') + '1aA!'
  const available = await tables(db)
  const writable = available.filter(name => subject === 'master'
    ? !localTables.includes(name) && !['DatabaseBinding','_prisma_migrations'].includes(name)
    : localTables.includes(name))
  await db.$transaction(async tx => {
    const run = sql => tx.$executeRawUnsafe(sql)
    await run(`CREATE ROLE ${role} NOLOGIN PASSWORD '${temporary}' NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT`)
    await run('REVOKE CONNECT, TEMPORARY ON DATABASE ' + database + ' FROM PUBLIC')
    await run('GRANT CONNECT ON DATABASE ' + database + ' TO ' + role)
    await run('REVOKE CREATE ON SCHEMA public FROM PUBLIC')
    await run('GRANT USAGE ON SCHEMA public TO ' + role)
    await run('GRANT SELECT ON ' + available.map(identifier).join(',') + ' TO ' + role)
    await run('GRANT INSERT, UPDATE, DELETE ON ' + writable.map(identifier).join(',') + ' TO ' + role)
  }, { timeout: 30000 })
  return temporary
}

export async function prepareTarget({ subject, admin, rotate }, archive) {
  check(typeof rotate === 'function', 'Missing password rotation')
  admin = directUrl(admin)
  await inspect(admin, subject, true)
  if (archive) {
    await restoreArchive(archive.artifactPath, admin, subject, archive.sha256)
    check(isDeepStrictEqual(archive.before, await fingerprint(admin)), 'Restored rows differ from original')
  }
  await deploySchema(admin)
  const role = subject === 'master' ? 'brubar_master' : 'brubar_' + subject.replaceAll('-', '')
  const temporary = await withDatabase(admin, async db => {
    await bindDatabase(db, subject)
    return grantRuntime(db, subject, admin, role)
  })
  const runtime = await rotate(role)
  check(new URL(runtime).username === role && databaseResourceId(runtime) === databaseResourceId(admin) &&
    new URL(runtime).password && decodeURIComponent(new URL(runtime).password) !== temporary, 'Invalid rotated role')
  await withDatabase(admin, db => db.$executeRawUnsafe('ALTER ROLE ' + identifier(role) + ' LOGIN'))
  await verifyRuntime(runtime, subject)
  return runtime
}

export async function verifyRuntime(runtime, subject) {
  await withDatabase(runtime, db => verifyNeonRuntime(db, subject))
}

export async function linkRestoredMaster(master, links) {
  const ids = new Set([databaseResourceId(master)])
  for (const { subject, runtime } of links) {
    check(!ids.has(databaseResourceId(runtime)), 'Duplicate target')
    ids.add(databaseResourceId(runtime))
    await verifyRuntime(runtime, subject)
  }
  await withDatabase(master, async db => {
    await verifyBinding(db, 'master')
    await db.$transaction(async tx => {
      const expected = await tx.tenant.count({ where: { encryptedDatabaseUrl: { not: null } } })
      check(expected === links.length, 'Incomplete inventory')
      for (const { subject, runtime, original } of links) {
        const result = await tx.tenant.updateMany({
          where: { id: subject, encryptedDatabaseUrl: original },
          data: { encryptedDatabaseUrl: encryptDatabaseUrl(runtime), databaseResourceId: databaseResourceId(runtime) },
        })
        check(result.count === 1, 'Tenant changed before cutover')
      }
    }, { timeout: 120000 })
  })
}
