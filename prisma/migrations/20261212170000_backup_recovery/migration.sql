-- Additive migration for backup execution audit. No existing data is modified or deleted.
CREATE TABLE "BackupRun" (
  "id" TEXT NOT NULL,
  "scope" TEXT NOT NULL,
  "tenantId" TEXT,
  "status" TEXT NOT NULL,
  "storageLocation" TEXT,
  "encrypted" BOOLEAN NOT NULL DEFAULT true,
  "artifactSha256" TEXT,
  "sizeBytes" INTEGER,
  "startedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "completedAt" TIMESTAMP(3),
  "expiresAt" TIMESTAMP(3),
  "errorMessage" TEXT,
  CONSTRAINT "BackupRun_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "BackupRun_scope_startedAt_idx" ON "BackupRun"("scope", "startedAt");
CREATE INDEX "BackupRun_tenantId_startedAt_idx" ON "BackupRun"("tenantId", "startedAt");
CREATE INDEX "BackupRun_status_startedAt_idx" ON "BackupRun"("status", "startedAt");
