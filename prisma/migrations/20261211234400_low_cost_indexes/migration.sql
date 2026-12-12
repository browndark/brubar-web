CREATE INDEX "Tenant_createdAt_idx" ON "Tenant"("createdAt");
CREATE INDEX "Tenant_archivedAt_subscriptionStatus_idx" ON "Tenant"("archivedAt", "subscriptionStatus");
CREATE INDEX "SupportTicket_tenantId_status_supportSessionExpiresAt_idx" ON "SupportTicket"("tenantId", "status", "supportSessionExpiresAt");
