CREATE TABLE "Tenant" (
    "id" TEXT NOT NULL,
    "businessName" TEXT NOT NULL,
    "contactName" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "phone" TEXT NOT NULL,
    "passwordHash" TEXT NOT NULL,
    "planName" TEXT NOT NULL,
    "monthlyAmountCents" INTEGER NOT NULL,
    "subscriptionStatus" TEXT NOT NULL DEFAULT 'TRIAL',
    "trialEndsAt" TIMESTAMP(3),
    "nextDueAt" TIMESTAMP(3),
    "databaseStatus" TEXT NOT NULL DEFAULT 'PENDING_DATABASE',
    "databaseResourceId" TEXT,
    "encryptedDatabaseUrl" TEXT,
    "legacyImportKey" TEXT,
    "notes" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "Tenant_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "TenantPayment" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "amountCents" INTEGER NOT NULL,
    "method" TEXT NOT NULL,
    "paidAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "periodStartsAt" TIMESTAMP(3),
    "periodEndsAt" TIMESTAMP(3),
    "reference" TEXT,
    "note" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "TenantPayment_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "Tenant_email_key" ON "Tenant"("email");
CREATE UNIQUE INDEX "Tenant_databaseResourceId_key" ON "Tenant"("databaseResourceId");
CREATE UNIQUE INDEX "Tenant_legacyImportKey_key" ON "Tenant"("legacyImportKey");
CREATE INDEX "Tenant_subscriptionStatus_nextDueAt_idx" ON "Tenant"("subscriptionStatus", "nextDueAt");
CREATE INDEX "Tenant_databaseStatus_idx" ON "Tenant"("databaseStatus");
CREATE INDEX "TenantPayment_tenantId_paidAt_idx" ON "TenantPayment"("tenantId", "paidAt");

ALTER TABLE "TenantPayment" ADD CONSTRAINT "TenantPayment_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;
