-- Additive migration only. Existing orders, payments and reviews are preserved.
CREATE TABLE "RetentionPolicy" (
  "establishmentId" TEXT NOT NULL,
  "operationalDays" INTEGER NOT NULL DEFAULT 90,
  "archiveDays" INTEGER NOT NULL DEFAULT 2555,
  "financialDays" INTEGER NOT NULL DEFAULT 2555,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "RetentionPolicy_pkey" PRIMARY KEY ("establishmentId")
);

CREATE TABLE "FinancialLedger" (
  "id" TEXT NOT NULL,
  "establishmentId" TEXT NOT NULL,
  "orderId" TEXT NOT NULL,
  "closedAt" TIMESTAMP(3) NOT NULL,
  "status" TEXT NOT NULL,
  "paymentMethod" TEXT,
  "subtotalCents" INTEGER NOT NULL,
  "discountCents" INTEGER NOT NULL DEFAULT 0,
  "serviceChargeCents" INTEGER NOT NULL DEFAULT 0,
  "totalCents" INTEGER NOT NULL,
  "itemCount" INTEGER NOT NULL,
  "archivedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "FinancialLedger_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "FinancialLedger_establishmentId_orderId_key" ON "FinancialLedger"("establishmentId", "orderId");
CREATE INDEX "FinancialLedger_establishmentId_closedAt_idx" ON "FinancialLedger"("establishmentId", "closedAt");
CREATE INDEX "FinancialLedger_establishmentId_paymentMethod_idx" ON "FinancialLedger"("establishmentId", "paymentMethod");

ALTER TABLE "RetentionPolicy" ADD CONSTRAINT "RetentionPolicy_establishmentId_fkey" FOREIGN KEY ("establishmentId") REFERENCES "Establishment"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "FinancialLedger" ADD CONSTRAINT "FinancialLedger_establishmentId_fkey" FOREIGN KEY ("establishmentId") REFERENCES "Establishment"("id") ON DELETE CASCADE ON UPDATE CASCADE;
