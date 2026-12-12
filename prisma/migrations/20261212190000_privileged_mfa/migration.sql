-- Additive MFA fields and recovery codes. Existing accounts remain enrolled by challenge, with no data destruction.
ALTER TABLE "Tenant" ADD COLUMN "mfaSecretEncrypted" TEXT;
ALTER TABLE "Tenant" ADD COLUMN "mfaEnabled" BOOLEAN NOT NULL DEFAULT false;

ALTER TABLE "CrmProfile" ADD COLUMN "mfaSecretEncrypted" TEXT;
ALTER TABLE "CrmProfile" ADD COLUMN "mfaEnabled" BOOLEAN NOT NULL DEFAULT false;

CREATE TABLE "CrmProfileMfaEnrollment" (
  "id" TEXT NOT NULL,
  "secretEncrypted" TEXT NOT NULL,
  "enabled" BOOLEAN NOT NULL DEFAULT true,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "CrmProfileMfaEnrollment_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "MfaRecoveryCode" (
  "id" TEXT NOT NULL,
  "scope" TEXT NOT NULL,
  "subjectId" TEXT NOT NULL,
  "codeHash" TEXT NOT NULL,
  "usedAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "MfaRecoveryCode_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "MfaRecoveryCode_scope_codeHash_key" ON "MfaRecoveryCode"("scope", "codeHash");
CREATE INDEX "MfaRecoveryCode_scope_subjectId_usedAt_idx" ON "MfaRecoveryCode"("scope", "subjectId", "usedAt");
