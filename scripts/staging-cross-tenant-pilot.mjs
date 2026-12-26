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

  console.log(JSON.stringify({
    status: 'INCONCLUSIVE',
    reason: 'Connection identities alone do not verify cross-tenant access or database permissions.',
    firstIdentity,
    secondIdentity,
  }))
  process.exitCode = 1
} finally {
  await first.$disconnect()
  await second.$disconnect()
}
