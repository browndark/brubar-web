CREATE TABLE "MasterMfaRecoveryCode" (
    "id" TEXT NOT NULL,
    "codeHash" TEXT NOT NULL,
    "usedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "MasterMfaRecoveryCode_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "MasterMfaRecoveryCode_codeHash_key" ON "MasterMfaRecoveryCode"("codeHash");
CREATE INDEX "MasterMfaRecoveryCode_usedAt_createdAt_idx" ON "MasterMfaRecoveryCode"("usedAt", "createdAt");
