ALTER TABLE "TenantPayment"
ADD COLUMN "status" TEXT NOT NULL DEFAULT 'CONFIRMED',
ADD COLUMN "provider" TEXT NOT NULL DEFAULT 'MANUAL',
ADD COLUMN "providerPaymentId" TEXT,
ADD COLUMN "idempotencyKey" TEXT,
ADD COLUMN "gatewayEventId" TEXT,
ADD COLUMN "paymentKind" TEXT NOT NULL DEFAULT 'SUBSCRIPTION',
ADD COLUMN "prorationCents" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN "confirmedAt" TIMESTAMP(3);

UPDATE "TenantPayment"
SET "confirmedAt" = "paidAt";

CREATE UNIQUE INDEX "TenantPayment_idempotencyKey_key" ON "TenantPayment"("idempotencyKey");
CREATE UNIQUE INDEX "TenantPayment_gatewayEventId_key" ON "TenantPayment"("gatewayEventId");
CREATE INDEX "TenantPayment_provider_providerPaymentId_idx" ON "TenantPayment"("provider", "providerPaymentId");
CREATE INDEX "TenantPayment_status_paidAt_idx" ON "TenantPayment"("status", "paidAt");

CREATE TABLE "PaymentWebhookEvent" (
    "id" TEXT NOT NULL,
    "provider" TEXT NOT NULL,
    "eventId" TEXT NOT NULL,
    "tenantId" TEXT,
    "eventType" TEXT NOT NULL,
    "processedAt" TIMESTAMP(3),
    "receivedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "PaymentWebhookEvent_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "PaymentWebhookEvent_provider_eventId_key" ON "PaymentWebhookEvent"("provider", "eventId");
CREATE INDEX "PaymentWebhookEvent_provider_receivedAt_idx" ON "PaymentWebhookEvent"("provider", "receivedAt");
CREATE INDEX "PaymentWebhookEvent_tenantId_receivedAt_idx" ON "PaymentWebhookEvent"("tenantId", "receivedAt");
