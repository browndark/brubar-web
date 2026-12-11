ALTER TABLE "Tenant"
ADD COLUMN "publicSlug" TEXT,
ADD COLUMN "authVersion" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN "passwordSetupTokenHash" TEXT,
ADD COLUMN "passwordSetupExpiresAt" TIMESTAMP(3),
ADD COLUMN "archivedAt" TIMESTAMP(3);

UPDATE "Tenant"
SET "publicSlug" = 'brubar-' || replace("id", '-', '')
WHERE "publicSlug" IS NULL;

ALTER TABLE "Tenant" ALTER COLUMN "publicSlug" SET NOT NULL;
CREATE UNIQUE INDEX "Tenant_publicSlug_key" ON "Tenant"("publicSlug");
CREATE UNIQUE INDEX "Tenant_passwordSetupTokenHash_key" ON "Tenant"("passwordSetupTokenHash");

CREATE TABLE "CrmAuditLog" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT,
    "actorEmail" TEXT NOT NULL,
    "action" TEXT NOT NULL,
    "details" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "CrmAuditLog_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "CrmAuditLog_tenantId_createdAt_idx" ON "CrmAuditLog"("tenantId", "createdAt");
