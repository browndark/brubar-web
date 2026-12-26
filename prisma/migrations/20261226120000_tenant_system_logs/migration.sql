-- Logs de acontecimentos do painel do cliente, para suporte (retenção de 7 dias na aplicação).
CREATE TABLE "TenantSystemLog" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "level" TEXT NOT NULL,
    "category" TEXT NOT NULL,
    "message" TEXT NOT NULL,
    "details" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL,
    "receivedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "TenantSystemLog_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "TenantSystemLog_tenantId_createdAt_idx" ON "TenantSystemLog"("tenantId", "createdAt");
CREATE INDEX "TenantSystemLog_tenantId_level_createdAt_idx" ON "TenantSystemLog"("tenantId", "level", "createdAt");

ALTER TABLE "TenantSystemLog" ADD CONSTRAINT "TenantSystemLog_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;
