ALTER TABLE "Tenant" ADD COLUMN IF NOT EXISTS "soldByProfileId" TEXT;
ALTER TABLE "Tenant" ADD COLUMN IF NOT EXISTS "soldByName" TEXT;
CREATE TABLE IF NOT EXISTS "CrmStaffNotification" (
  "id" TEXT NOT NULL,
  "profileId" TEXT NOT NULL,
  "title" TEXT NOT NULL,
  "message" TEXT NOT NULL,
  "source" TEXT NOT NULL DEFAULT 'DOUTOR',
  "dedupeKey" TEXT NOT NULL,
  "readAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "CrmStaffNotification_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "CrmStaffNotification_profileId_dedupeKey_key" ON "CrmStaffNotification"("profileId", "dedupeKey");
CREATE INDEX IF NOT EXISTS "CrmStaffNotification_profileId_readAt_createdAt_idx" ON "CrmStaffNotification"("profileId", "readAt", "createdAt");
GRANT SELECT, INSERT, UPDATE, DELETE ON "CrmStaffNotification" TO brubar_master;
