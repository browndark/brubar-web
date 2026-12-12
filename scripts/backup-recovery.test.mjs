import { describe, expect, it } from 'vitest'
import { decryptBackup, encryptBackup, tenantBackup, restoreTest } from './backup-recovery.mjs'
import { mkdtemp, rm } from 'node:fs/promises'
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
      const backup = await tenantBackup('tenant-ficticio', [{ id: 'pedido-ficticio', totalCents: 2500 }])
      await expect(restoreTest(backup.artifactPath, 'brubar_production')).rejects.toThrow(/test/)
      const restored = await restoreTest(backup.artifactPath, 'brubar_tenant_test')
      expect(restored.valid).toBe(true)
      expect(restored.recordCount).toBe(1)
      expect(restored.targetDatabase).toBe('brubar_tenant_test')
    } finally {
      process.env.BACKUP_ROOT = previousRoot
      process.env.BACKUP_TEST_ROOT = previousTestRoot
      await rm(root, { recursive: true, force: true })
    }
  })
})
