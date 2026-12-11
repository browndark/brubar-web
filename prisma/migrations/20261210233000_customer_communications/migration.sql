ALTER TABLE "Tenant"
ADD COLUMN "billingAlertMessage" TEXT,
ADD COLUMN "billingAlertCreatedAt" TIMESTAMP(3);

CREATE TABLE "CrmNotification" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "message" TEXT NOT NULL,
    "senderEmail" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "readAt" TIMESTAMP(3),
    CONSTRAINT "CrmNotification_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "PlanChangeRequest" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "requestedPlanName" TEXT NOT NULL,
    "requestedMonthlyAmountCents" INTEGER NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "requestedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "resolvedAt" TIMESTAMP(3),
    "resolvedBy" TEXT,
    CONSTRAINT "PlanChangeRequest_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "CrmNotification_tenantId_createdAt_idx" ON "CrmNotification"("tenantId", "createdAt");
CREATE INDEX "CrmNotification_tenantId_readAt_idx" ON "CrmNotification"("tenantId", "readAt");
CREATE INDEX "PlanChangeRequest_status_requestedAt_idx" ON "PlanChangeRequest"("status", "requestedAt");
CREATE INDEX "PlanChangeRequest_tenantId_status_idx" ON "PlanChangeRequest"("tenantId", "status");

ALTER TABLE "CrmNotification"
ADD CONSTRAINT "CrmNotification_tenantId_fkey"
FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "PlanChangeRequest"
ADD CONSTRAINT "PlanChangeRequest_tenantId_fkey"
FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;
