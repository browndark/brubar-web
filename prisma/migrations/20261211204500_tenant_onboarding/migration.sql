ALTER TABLE "Tenant"
ADD COLUMN "onboardingStatus" TEXT NOT NULL DEFAULT 'PENDING',
ADD COLUMN "onboardingStep" INTEGER NOT NULL DEFAULT 1,
ADD COLUMN "onboardingError" TEXT,
ADD COLUMN "onboardingCompletedAt" TIMESTAMP(3);

UPDATE "Tenant"
SET "onboardingStatus" = CASE
  WHEN "databaseStatus" = 'ACTIVE' AND "passwordSetupTokenHash" IS NULL THEN 'READY'
  WHEN "databaseStatus" = 'FAILED' THEN 'FAILED'
  WHEN "databaseStatus" = 'LINKING' THEN 'PROVISIONING'
  ELSE 'IN_PROGRESS'
END,
"onboardingStep" = CASE
  WHEN "databaseStatus" = 'ACTIVE' AND "passwordSetupTokenHash" IS NULL THEN 6
  WHEN "databaseStatus" = 'ACTIVE' THEN 4
  WHEN "databaseStatus" = 'FAILED' THEN 3
  ELSE 2
END;

CREATE INDEX "Tenant_onboardingStatus_idx" ON "Tenant"("onboardingStatus");
