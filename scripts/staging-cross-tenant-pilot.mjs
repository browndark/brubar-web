import 'dotenv/config'
import { PrismaClient } from '@prisma/client'

const firstUrl = process.env.STAGING_DATABASE_A_URL
const secondUrl = process.env.STAGING_DATABASE_B_URL

if (!firstUrl || !secondUrl) {
  console.log(JSON.stringify({
    status: 'SKIPPED',
    reason: 'Configure STAGING_DATABASE_A_URL and STAGING_DATABASE_B_URL.',
  }))
  process.exit(0)
}

const first = new PrismaClient({ datasourceUrl: firstUrl })
const second = new PrismaClient({ datasourceUrl: secondUrl })

try {
  const firstIdentity = await first.$queryRawUnsafe(
    'SELECT current_database() AS database, current_user AS current_user',
  )
  const secondIdentity = await second.$queryRawUnsafe(
    'SELECT current_database() AS database, current_user AS current_user',
  )

  await first.$executeRawUnsafe(
    'CREATE TEMP TABLE brubar_cross_tenant_probe (tenant_marker TEXT)',
  )
  await first.$executeRawUnsafe(
    "INSERT INTO brubar_cross_tenant_probe (tenant_marker) VALUES ('tenant-a-only')",
  )

  let secondSawProbe = true
  try {
    await second.$queryRawUnsafe(
      'SELECT tenant_marker FROM brubar_cross_tenant_probe LIMIT 1',
    )
  } catch {
    secondSawProbe = false
  }

  const passes = !secondSawProbe
  console.log(JSON.stringify({
    status: passes ? 'PASSED' : 'FAILED',
    firstIdentity,
    secondIdentity,
    secondSawProbe,
  }))
  if (!passes) process.exitCode = 1
} finally {
  await first.$disconnect()
  await second.$disconnect()
}
