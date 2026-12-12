ALTER TABLE "Tenant"
ADD COLUMN "discountPercentBps" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN "discountAmountCents" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN "couponCode" TEXT;

CREATE TABLE "CommercialCoupon" (
    "id" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "percentBps" INTEGER NOT NULL DEFAULT 0,
    "amountCents" INTEGER NOT NULL DEFAULT 0,
    "maxRedemptions" INTEGER NOT NULL DEFAULT 0,
    "redemptionCount" INTEGER NOT NULL DEFAULT 0,
    "expiresAt" TIMESTAMP(3),
    "active" BOOLEAN NOT NULL DEFAULT true,
    "tenantId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "CommercialCoupon_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "CommercialCoupon_code_key" ON "CommercialCoupon"("code");
CREATE INDEX "CommercialCoupon_active_expiresAt_idx" ON "CommercialCoupon"("active", "expiresAt");
CREATE INDEX "CommercialCoupon_tenantId_idx" ON "CommercialCoupon"("tenantId");
