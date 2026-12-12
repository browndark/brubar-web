CREATE TABLE "RevokedSession" (
    "sessionHash" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "tenantId" TEXT,
    "crmProfileId" TEXT,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "revokedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "RevokedSession_pkey" PRIMARY KEY ("sessionHash")
);

CREATE INDEX "RevokedSession_expiresAt_idx" ON "RevokedSession"("expiresAt");
CREATE INDEX "RevokedSession_tenantId_revokedAt_idx" ON "RevokedSession"("tenantId", "revokedAt");
