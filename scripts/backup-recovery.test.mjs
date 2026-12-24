import { describe, expect, it } from 'vitest'
import { decryptBackup, encryptBackup, tenantBackup, restoreTest } from './backup-recovery.mjs'
import { mkdtemp, rm, writeFile, readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'

process.env.BACKUP_ENCRYPTION_KEY ||= 'brubar-test-encryption-key-32-chars-minimum'

describe('backup recovery safety', () => {
  it('encrypts and decrypts an archive with integrity', () => {
    const plaintext = Buffer.from(JSON.stringify({ format: 'brubar-backup-v1', records: [{ id: 'fixture-1' }] }))
    const encrypted = encryptBackup(plaintext)
    expect(encrypted.subarray(0, 7).toString()).toBe('BRUBAR1')
    expect(decryptBackup(encrypted).equals(plaintext)).toBe(true)
  })

  it('rejects an altered encrypted archive', () => {
    const encrypted = encryptBackup(Buffer.from(JSON.stringify({ format: 'brubar-backup-v1', records: [] })))
    encrypted[encrypted.length - 1] ^= 1
    expect(() => decryptBackup(encrypted)).toThrow()
  })

  it('restores a synthetic tenant backup only into a test target', async () => {
    const root = await mkdtemp(path.join(tmpdir(), 'brubar-backup-'))
    const previousRoot = process.env.BACKUP_ROOT
    const previousTestRoot = process.env.BACKUP_TEST_ROOT
    process.env.BACKUP_ROOT = path.join(root, 'backups')
    process.env.BACKUP_TEST_ROOT = path.join(root, 'test-restores')
    try {
      const formats = {
        'brubar-tenant-backup-v1': ['establishment','users','tables','products','orders','payments','reviews','retentionPolicies','financialLedger'],
        'brubar-administrative-backup-v1': ['tenants','plans','couponRedemptions','tenantPayments','crmProfiles','supportTickets','auditLogs'],
      }
      for (const [format, fields] of Object.entries(formats)) {
        const manifest = { format, ...Object.fromEntries(fields.map(field => [field, [{ id: field }]])) }
        const file = path.join(root, format)
        await writeFile(file, encryptBackup(Buffer.from(JSON.stringify(manifest))))
        const copy = await restoreTest(file, 'brubar_test')
        expect(copy.recordCount).toBe(fields.length)
        expect(JSON.parse(await readFile(copy.restorePath, 'utf8'))).toMatchObject(manifest)
        delete manifest[fields[0]]
        await writeFile(file, encryptBackup(Buffer.from(JSON.stringify(manifest))))
        await expect(restoreTest(file, 'brubar_test')).rejects.toThrow(/manifest/)
      }
      const backup = await tenantBackup('tenant-ficticio', [{ id: 'pedido-ficticio', totalCents: 2500 }])
      await expect(restoreTest(backup.artifactPath, 'brubar_production')).rejects.toThrow(/test/)
      const restored = await restoreTest(backup.artifactPath, 'brubar_tenant_test')
      expect(restored.valid).toBe(true)
      expect(restored.recordCount).toBe(1)
      expect(restored.targetDatabase).toBe('brubar_tenant_test')
    } finally {
      if (previousRoot === undefined) delete process.env.BACKUP_ROOT
      else process.env.BACKUP_ROOT = previousRoot
      if (previousTestRoot === undefined) delete process.env.BACKUP_TEST_ROOT
      else process.env.BACKUP_TEST_ROOT = previousTestRoot
      await rm(root, { recursive: true, force: true })
    }
  })
})
