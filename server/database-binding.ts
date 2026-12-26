import { execFile } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import { PrismaClient } from '@prisma/client'
import { directUrl, isNeon } from './database-url.ts'

export async function deploySchema(url: string) {
  const cli = fileURLToPath(new URL('../node_modules/prisma/build/index.js', import.meta.url))
  await promisify(execFile)(process.execPath, [cli, 'migrate', 'deploy'], {
    env: { ...process.env, DATABASE_URL: directUrl(url) },
    timeout: 600000, maxBuffer: 8 * 1024 * 1024,
  }).catch(() => { throw new Error('Database schema deployment failed') })
}

export async function withDatabase<T>(url: string, fn: (db: PrismaClient) => Promise<T>) {
  const db = new PrismaClient({ datasourceUrl: url })
  try { return await fn(db) } finally { await db.$disconnect() }
}

export async function verifyBinding(db: PrismaClient, subject: string) {
  const binding = await db.databaseBinding.findUnique({ where: { id: 1 } })
  if (binding?.subject !== subject) throw new Error('Database identity mismatch')
}

export async function verifyNeonRuntime(db: PrismaClient, subject: string) {
  await verifyBinding(db, subject)
  const [permissions] = await db.$queryRaw<Array<{ elevated: boolean; master: boolean; shop: boolean; clock: boolean }>>`SELECT
    has_schema_privilege('public','CREATE') OR has_database_privilege(current_database(), 'CREATE')
    OR has_table_privilege('"DatabaseBinding"', 'INSERT,UPDATE,DELETE,TRUNCATE')
    OR has_table_privilege('"_prisma_migrations"', 'INSERT,UPDATE,DELETE,TRUNCATE')
    OR (SELECT rolsuper OR rolcreatedb OR rolcreaterole FROM pg_roles WHERE rolname=current_user) AS elevated,
    has_table_privilege('"Tenant"', 'UPDATE') AS master,
    has_table_privilege('"SyncChange"', 'INSERT') AS shop,
    EXISTS (SELECT FROM pg_trigger WHERE tgrelid='"SyncChange"'::regclass AND tgname='brubar_sync_clock' AND tgenabled IN ('A','O')) AS clock`
  if (permissions.elevated || !permissions.clock || permissions.master !== (subject === 'master') ||
      permissions.shop !== (subject !== 'master')) {
    throw new Error('Unexpected application permissions or missing sync trigger')
  }
}

export async function bindDatabase(db: PrismaClient, subject: string) {
  // Never replace a binding. The singleton constraint arbitrates concurrent claims.
  await db.$transaction(async tx => {
    await tx.$executeRaw`INSERT INTO public."DatabaseBinding" ("subject") VALUES (${subject}) ON CONFLICT DO NOTHING`
    const row = await tx.databaseBinding.findUniqueOrThrow({ where: { id: 1 } })
    if (row.subject !== subject) throw new Error('Database already assigned')
    if (subject === 'master') {
      if (await tx.tenant.count() === 0 && await tx.syncChange.findFirst({ where: { establishmentId: { not: 'establishment' } } })) {
        throw new Error('Operational database cannot be used as master')
      }
    } else if (await tx.tenant.findFirst() || await tx.syncChange.findFirst({ where: { establishmentId: { not: subject } } }) ||
               await tx.adminUser.findFirst({ where: { id: { not: 'user-' + subject } } })) {
      throw new Error('Incompatible tenant data')
    }
  })
}

export async function prepareTenant(url: string, tenantId: string, newLink = false) {
  // On Neon, only the deployment process has DDL privileges.
  if (isNeon(url)) return withDatabase(url, db => verifyNeonRuntime(db, tenantId))
  if (newLink) {
    await withDatabase(url, async db => {
      const [state] = await db.$queryRaw<Array<{ occupied: boolean; marked: boolean }>>`
        SELECT EXISTS (SELECT FROM pg_tables WHERE schemaname = 'public') AS occupied,
          to_regclass('public."DatabaseBinding"') IS NOT NULL AS marked`
      if (state.occupied && !state.marked) throw new Error('Expected an empty database')
      if (state.marked) await verifyBinding(db, tenantId)
    })
  }
  await deploySchema(url)
  await withDatabase(url, db => bindDatabase(db, tenantId))
}
