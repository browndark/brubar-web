CREATE TABLE "SubscriptionPlan" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "slug" TEXT NOT NULL,
    "description" TEXT NOT NULL,
    "monthlyAmountCents" INTEGER NOT NULL,
    "maxUsers" INTEGER NOT NULL DEFAULT 0,
    "features" JSONB NOT NULL,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "SubscriptionPlan_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "SubscriptionPlan_name_key" ON "SubscriptionPlan"("name");
CREATE UNIQUE INDEX "SubscriptionPlan_slug_key" ON "SubscriptionPlan"("slug");
CREATE INDEX "SubscriptionPlan_active_sortOrder_idx" ON "SubscriptionPlan"("active", "sortOrder");

ALTER TABLE "Tenant"
ADD COLUMN "planId" TEXT;

ALTER TABLE "Tenant"
ADD CONSTRAINT "Tenant_planId_fkey"
FOREIGN KEY ("planId") REFERENCES "SubscriptionPlan"("id")
ON DELETE SET NULL ON UPDATE CASCADE;

CREATE INDEX "Tenant_planId_idx" ON "Tenant"("planId");

INSERT INTO "SubscriptionPlan" (
    "id", "name", "slug", "description", "monthlyAmountCents", "maxUsers", "features", "active", "sortOrder", "updatedAt"
) VALUES
('plan-essential-default', 'Essencial', 'essencial', 'O essencial para digitalizar seu atendimento.', 4990, 2,
 '[{"key":"qr_menu","name":"Cardápio digital por QR Code","status":"AVAILABLE"},{"key":"digital_orders","name":"Pedidos digitais","status":"AVAILABLE"},{"key":"basic_tables","name":"Gestão básica de mesas","status":"AVAILABLE"},{"key":"order_panel","name":"Painel de pedidos","status":"AVAILABLE"}]'::jsonb,
 true, 10, CURRENT_TIMESTAMP),
('plan-pro-default', 'Pro', 'pro', 'Mais controle e agilidade para o seu negócio.', 9990, 10,
 '[{"key":"qr_menu","name":"Cardápio digital por QR Code","status":"AVAILABLE"},{"key":"digital_orders","name":"Pedidos digitais","status":"AVAILABLE"},{"key":"basic_tables","name":"Gestão básica de mesas","status":"AVAILABLE"},{"key":"order_panel","name":"Painel de pedidos","status":"AVAILABLE"},{"key":"kitchen","name":"Painel da cozinha","status":"AVAILABLE"},{"key":"complete_tables","name":"Gestão completa de mesas","status":"AVAILABLE"},{"key":"team_permissions","name":"Gestão de funcionários e permissões","status":"FUTURE"},{"key":"sales_reports","name":"Relatórios de vendas","status":"AVAILABLE"}]'::jsonb,
 true, 20, CURRENT_TIMESTAMP),
('plan-premium-default', 'Premium', 'premium', 'Máximo desempenho para quem quer escalar.', 19990, 0,
 '[{"key":"qr_menu","name":"Cardápio digital por QR Code","status":"AVAILABLE"},{"key":"digital_orders","name":"Pedidos digitais","status":"AVAILABLE"},{"key":"basic_tables","name":"Gestão básica de mesas","status":"AVAILABLE"},{"key":"order_panel","name":"Painel de pedidos","status":"AVAILABLE"},{"key":"kitchen","name":"Painel da cozinha","status":"AVAILABLE"},{"key":"complete_tables","name":"Gestão completa de mesas","status":"AVAILABLE"},{"key":"team_permissions","name":"Gestão de funcionários e permissões","status":"FUTURE"},{"key":"sales_reports","name":"Relatórios de vendas","status":"AVAILABLE"},{"key":"whatsapp","name":"Integração com WhatsApp","status":"FUTURE"},{"key":"loyalty","name":"Programa de fidelidade","status":"FUTURE"},{"key":"coupons","name":"Cupons promocionais","status":"FUTURE"},{"key":"inventory","name":"Controle de estoque","status":"FUTURE"},{"key":"advanced_reports","name":"Relatórios avançados","status":"FUTURE"},{"key":"priority_support","name":"Suporte prioritário","status":"AVAILABLE"}]'::jsonb,
 true, 30, CURRENT_TIMESTAMP);

UPDATE "Tenant" AS t
SET "planId" = p."id"
FROM "SubscriptionPlan" p
WHERE t."planName" = p."name";
