-- Brubar Equipe (Premium) — migration PREPARADA, NÃO APLICADA.
-- Estado em 2026-12-29: arquivo versionado na cópia isolada; nenhum banco
-- (tenant, master, produção ou local) recebeu esta migration. Aplicar só
-- com OK explícito do Bruno, em branch própria, depois de backup + restore
-- testado do banco do tenant.
--
-- Escopo: tabelas do banco isolado de cada estabelecimento (tenant), ao
-- lado de "Establishment"/"AdminUser". Nunca no banco master do CRM.
-- Isolamento: toda tabela tem "establishmentId" e as relações entre tabelas
-- Equipe são FKs compostas ("establishmentId", x) -> ("establishmentId", id):
-- o Postgres recusa vínculo entre estabelecimentos diferentes.
--
-- Idempotência: reexecutar este arquivo inteiro é no-op (IF NOT EXISTS /
-- checagem em pg_constraint). Ele pressupõe banco SEM tabelas Equipe: se uma
-- tabela Equipe parcial/divergente já existir, PARAR e revisar manualmente —
-- esta migration não mascara divergência alterando colunas existentes.
--
-- Downgrade do Premium: NÃO é DDL. Tabelas e histórico (ponto, escalas,
-- tarefas, comunicados, comissões, auditoria) são preservados; o acesso é
-- bloqueado pelo entitlement no backend. Rollback que apaga tabelas não é
-- incluído de propósito: destruiria histórico trabalhista/financeiro e só
-- pode ser decisão manual futura, com backup verificado.
--
-- Sem seed: cargos de sistema (SYSTEM_ROLES) são semeados por
-- estabelecimento na ativação do Premium pelo backend, não aqui.
-- Sem GRANT: o papel dono das tabelas do tenant deve ser confirmado no
-- deploy; não conceder a papel inventado nesta migration.

-- CreateTable
CREATE TABLE IF NOT EXISTS "EquipeRole" (
    "id" TEXT NOT NULL,
    "establishmentId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "permissions" TEXT[] NOT NULL,
    "isOwner" BOOLEAN NOT NULL DEFAULT false,
    "systemKey" TEXT,
    "archivedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "EquipeRole_pkey" PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "EquipeEmployee" (
    "id" TEXT NOT NULL,
    "establishmentId" TEXT NOT NULL,
    "roleId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "passwordHash" TEXT,
    "inviteTokenHash" TEXT,
    "inviteExpiresAt" TIMESTAMP(3),
    "status" TEXT NOT NULL DEFAULT 'invited',
    "dailyHours" DOUBLE PRECISION NOT NULL,
    "weeklyHours" DOUBLE PRECISION NOT NULL,
    "shiftStart" TEXT NOT NULL,
    "shiftEnd" TEXT NOT NULL,
    "breakMinutes" INTEGER NOT NULL DEFAULT 0,
    "daysOfWeek" INTEGER[] NOT NULL,
    "sessionVersion" INTEGER NOT NULL DEFAULT 1,
    "lastLoginAt" TIMESTAMP(3),
    "deactivatedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "EquipeEmployee_pkey" PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "EquipeSession" (
    "id" TEXT NOT NULL,
    "establishmentId" TEXT NOT NULL,
    "employeeId" TEXT NOT NULL,
    "tokenHash" TEXT NOT NULL,
    "sessionVersion" INTEGER NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "revokedAt" TIMESTAMP(3),
    "revokeReason" TEXT,
    "lastSeenAt" TIMESTAMP(3),
    "userAgent" VARCHAR(255),
    "ipHash" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "EquipeSession_pkey" PRIMARY KEY ("id")
);

-- Ponto operacional interno: NÃO é relógio eletrônico homologado.
CREATE TABLE IF NOT EXISTS "EquipeTimeEntry" (
    "id" TEXT NOT NULL,
    "establishmentId" TEXT NOT NULL,
    "employeeId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "clientAt" TIMESTAMP(3) NOT NULL,
    "serverAt" TIMESTAMP(3),
    "correctedAt" TIMESTAMP(3),
    "status" TEXT NOT NULL DEFAULT 'confirmed',
    "source" TEXT NOT NULL,
    "idempotencyKey" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "EquipeTimeEntry_pkey" PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "EquipeTimeCorrection" (
    "id" TEXT NOT NULL,
    "establishmentId" TEXT NOT NULL,
    "employeeId" TEXT NOT NULL,
    "entryId" TEXT NOT NULL,
    "proposedAt" TIMESTAMP(3) NOT NULL,
    "reason" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'pending',
    "requestedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "decidedByEmployeeId" TEXT,
    "decidedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "EquipeTimeCorrection_pkey" PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "EquipeShift" (
    "id" TEXT NOT NULL,
    "establishmentId" TEXT NOT NULL,
    "employeeId" TEXT NOT NULL,
    "date" DATE NOT NULL,
    "startTime" TEXT NOT NULL,
    "endTime" TEXT NOT NULL,
    "kind" TEXT NOT NULL DEFAULT 'work',
    "status" TEXT NOT NULL DEFAULT 'scheduled',
    "note" TEXT,
    "cancelledAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "EquipeShift_pkey" PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "EquipeShiftSwap" (
    "id" TEXT NOT NULL,
    "establishmentId" TEXT NOT NULL,
    "requesterId" TEXT NOT NULL,
    "targetId" TEXT NOT NULL,
    "shiftId" TEXT NOT NULL,
    "targetShiftId" TEXT,
    "reason" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'pending_target',
    "requestedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "targetRespondedAt" TIMESTAMP(3),
    "decidedByEmployeeId" TEXT,
    "decidedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "EquipeShiftSwap_pkey" PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "EquipeTask" (
    "id" TEXT NOT NULL,
    "establishmentId" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "description" TEXT NOT NULL DEFAULT '',
    "assigneeType" TEXT NOT NULL,
    "assigneeEmployeeId" TEXT,
    "assigneeRoleId" TEXT,
    "priority" TEXT NOT NULL DEFAULT 'normal',
    "dueAt" TIMESTAMP(3) NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'pending',
    "requiresConfirmation" BOOLEAN NOT NULL DEFAULT false,
    "createdByEmployeeId" TEXT NOT NULL,
    "startedAt" TIMESTAMP(3),
    "startedByEmployeeId" TEXT,
    "completedAt" TIMESTAMP(3),
    "completedByEmployeeId" TEXT,
    "confirmedByEmployeeId" TEXT,
    "confirmedAt" TIMESTAMP(3),
    "rejectionNote" TEXT,
    "cancelledByEmployeeId" TEXT,
    "cancelledAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "EquipeTask_pkey" PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "EquipeAnnouncement" (
    "id" TEXT NOT NULL,
    "establishmentId" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "body" TEXT NOT NULL,
    "audienceType" TEXT NOT NULL,
    "audienceRoleId" TEXT,
    "audienceEmployeeId" TEXT,
    "requiresReadConfirmation" BOOLEAN NOT NULL DEFAULT false,
    "publishedByEmployeeId" TEXT NOT NULL,
    "publishedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expiresAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "EquipeAnnouncement_pkey" PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "EquipeAnnouncementRead" (
    "id" TEXT NOT NULL,
    "establishmentId" TEXT NOT NULL,
    "announcementId" TEXT NOT NULL,
    "employeeId" TEXT NOT NULL,
    "readAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "EquipeAnnouncementRead_pkey" PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "EquipeCommissionRule" (
    "id" TEXT NOT NULL,
    "establishmentId" TEXT NOT NULL,
    "targetType" TEXT NOT NULL,
    "targetEmployeeId" TEXT,
    "targetRoleId" TEXT,
    "kind" TEXT NOT NULL,
    "percent" DOUBLE PRECISION,
    "fixedCents" INTEGER,
    "effectiveFrom" TIMESTAMP(3) NOT NULL,
    "effectiveTo" TIMESTAMP(3),
    "active" BOOLEAN NOT NULL DEFAULT true,
    "createdByEmployeeId" TEXT NOT NULL,
    "deactivatedByEmployeeId" TEXT,
    "deactivatedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "EquipeCommissionRule_pkey" PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "EquipeCommissionEntry" (
    "id" TEXT NOT NULL,
    "establishmentId" TEXT NOT NULL,
    "saleId" TEXT NOT NULL,
    "employeeId" TEXT NOT NULL,
    "ruleId" TEXT NOT NULL,
    "saleAmountCents" INTEGER NOT NULL,
    "amountCents" INTEGER NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'accrued',
    "soldAt" TIMESTAMP(3) NOT NULL,
    "reversedByEmployeeId" TEXT,
    "reversedAt" TIMESTAMP(3),
    "reversalReason" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "EquipeCommissionEntry_pkey" PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "EquipeAuditEvent" (
    "id" TEXT NOT NULL,
    "establishmentId" TEXT NOT NULL,
    "actorEmployeeId" TEXT NOT NULL,
    "action" TEXT NOT NULL,
    "targetType" TEXT,
    "targetId" TEXT NOT NULL,
    "details" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "EquipeAuditEvent_pkey" PRIMARY KEY ("id")
);

-- CreateUniqueIndex (espelha @@unique/@unique do schema.prisma)
CREATE UNIQUE INDEX IF NOT EXISTS "EquipeRole_establishmentId_name_key" ON "EquipeRole"("establishmentId", "name");
CREATE UNIQUE INDEX IF NOT EXISTS "EquipeRole_establishmentId_systemKey_key" ON "EquipeRole"("establishmentId", "systemKey");
CREATE UNIQUE INDEX IF NOT EXISTS "EquipeRole_establishmentId_id_key" ON "EquipeRole"("establishmentId", "id");
CREATE UNIQUE INDEX IF NOT EXISTS "EquipeEmployee_inviteTokenHash_key" ON "EquipeEmployee"("inviteTokenHash");
CREATE UNIQUE INDEX IF NOT EXISTS "EquipeEmployee_establishmentId_email_key" ON "EquipeEmployee"("establishmentId", "email");
CREATE UNIQUE INDEX IF NOT EXISTS "EquipeEmployee_establishmentId_id_key" ON "EquipeEmployee"("establishmentId", "id");
CREATE UNIQUE INDEX IF NOT EXISTS "EquipeSession_tokenHash_key" ON "EquipeSession"("tokenHash");
CREATE UNIQUE INDEX IF NOT EXISTS "EquipeTimeEntry_establishmentId_employeeId_idempotencyKey_key" ON "EquipeTimeEntry"("establishmentId", "employeeId", "idempotencyKey");
CREATE UNIQUE INDEX IF NOT EXISTS "EquipeTimeEntry_establishmentId_employeeId_id_key" ON "EquipeTimeEntry"("establishmentId", "employeeId", "id");
CREATE UNIQUE INDEX IF NOT EXISTS "EquipeShift_establishmentId_employeeId_id_key" ON "EquipeShift"("establishmentId", "employeeId", "id");
CREATE UNIQUE INDEX IF NOT EXISTS "EquipeAnnouncement_establishmentId_id_key" ON "EquipeAnnouncement"("establishmentId", "id");
CREATE UNIQUE INDEX IF NOT EXISTS "EquipeAnnouncementRead_est_ann_emp_key" ON "EquipeAnnouncementRead"("establishmentId", "announcementId", "employeeId");
CREATE UNIQUE INDEX IF NOT EXISTS "EquipeCommissionRule_establishmentId_id_key" ON "EquipeCommissionRule"("establishmentId", "id");
CREATE UNIQUE INDEX IF NOT EXISTS "EquipeCommissionEntry_establishmentId_saleId_key" ON "EquipeCommissionEntry"("establishmentId", "saleId");

-- CreateIndex (espelha @@index do schema.prisma)
CREATE INDEX IF NOT EXISTS "EquipeRole_establishmentId_archivedAt_idx" ON "EquipeRole"("establishmentId", "archivedAt");
CREATE INDEX IF NOT EXISTS "EquipeEmployee_establishmentId_status_idx" ON "EquipeEmployee"("establishmentId", "status");
CREATE INDEX IF NOT EXISTS "EquipeEmployee_establishmentId_roleId_idx" ON "EquipeEmployee"("establishmentId", "roleId");
CREATE INDEX IF NOT EXISTS "EquipeSession_establishmentId_employeeId_revokedAt_idx" ON "EquipeSession"("establishmentId", "employeeId", "revokedAt");
CREATE INDEX IF NOT EXISTS "EquipeSession_expiresAt_idx" ON "EquipeSession"("expiresAt");
CREATE INDEX IF NOT EXISTS "EquipeTimeEntry_establishmentId_employeeId_serverAt_idx" ON "EquipeTimeEntry"("establishmentId", "employeeId", "serverAt");
CREATE INDEX IF NOT EXISTS "EquipeTimeEntry_establishmentId_status_createdAt_idx" ON "EquipeTimeEntry"("establishmentId", "status", "createdAt");
CREATE INDEX IF NOT EXISTS "EquipeTimeCorrection_establishmentId_status_requestedAt_idx" ON "EquipeTimeCorrection"("establishmentId", "status", "requestedAt");
CREATE INDEX IF NOT EXISTS "EquipeTimeCorrection_establishmentId_entryId_idx" ON "EquipeTimeCorrection"("establishmentId", "entryId");
CREATE INDEX IF NOT EXISTS "EquipeShift_establishmentId_employeeId_date_idx" ON "EquipeShift"("establishmentId", "employeeId", "date");
CREATE INDEX IF NOT EXISTS "EquipeShift_establishmentId_date_status_idx" ON "EquipeShift"("establishmentId", "date", "status");
CREATE INDEX IF NOT EXISTS "EquipeShiftSwap_establishmentId_status_requestedAt_idx" ON "EquipeShiftSwap"("establishmentId", "status", "requestedAt");
CREATE INDEX IF NOT EXISTS "EquipeShiftSwap_establishmentId_targetId_status_idx" ON "EquipeShiftSwap"("establishmentId", "targetId", "status");
CREATE INDEX IF NOT EXISTS "EquipeShiftSwap_establishmentId_shiftId_idx" ON "EquipeShiftSwap"("establishmentId", "shiftId");
CREATE INDEX IF NOT EXISTS "EquipeTask_establishmentId_status_dueAt_idx" ON "EquipeTask"("establishmentId", "status", "dueAt");
CREATE INDEX IF NOT EXISTS "EquipeTask_establishmentId_assigneeEmployeeId_status_idx" ON "EquipeTask"("establishmentId", "assigneeEmployeeId", "status");
CREATE INDEX IF NOT EXISTS "EquipeTask_establishmentId_assigneeRoleId_status_idx" ON "EquipeTask"("establishmentId", "assigneeRoleId", "status");
CREATE INDEX IF NOT EXISTS "EquipeAnnouncement_establishmentId_publishedAt_idx" ON "EquipeAnnouncement"("establishmentId", "publishedAt");
CREATE INDEX IF NOT EXISTS "EquipeAnnouncement_establishmentId_expiresAt_idx" ON "EquipeAnnouncement"("establishmentId", "expiresAt");
CREATE INDEX IF NOT EXISTS "EquipeAnnouncementRead_establishmentId_employeeId_readAt_idx" ON "EquipeAnnouncementRead"("establishmentId", "employeeId", "readAt");
CREATE INDEX IF NOT EXISTS "EquipeCommissionRule_establishmentId_active_effectiveFrom_idx" ON "EquipeCommissionRule"("establishmentId", "active", "effectiveFrom");
CREATE INDEX IF NOT EXISTS "EquipeCommissionRule_establishmentId_targetEmployeeId_idx" ON "EquipeCommissionRule"("establishmentId", "targetEmployeeId");
CREATE INDEX IF NOT EXISTS "EquipeCommissionRule_establishmentId_targetRoleId_idx" ON "EquipeCommissionRule"("establishmentId", "targetRoleId");
CREATE INDEX IF NOT EXISTS "EquipeCommissionEntry_establishmentId_employeeId_soldAt_idx" ON "EquipeCommissionEntry"("establishmentId", "employeeId", "soldAt");
CREATE INDEX IF NOT EXISTS "EquipeCommissionEntry_establishmentId_status_soldAt_idx" ON "EquipeCommissionEntry"("establishmentId", "status", "soldAt");
CREATE INDEX IF NOT EXISTS "EquipeAuditEvent_establishmentId_createdAt_idx" ON "EquipeAuditEvent"("establishmentId", "createdAt");
CREATE INDEX IF NOT EXISTS "EquipeAuditEvent_establishmentId_targetId_createdAt_idx" ON "EquipeAuditEvent"("establishmentId", "targetId", "createdAt");
CREATE INDEX IF NOT EXISTS "EquipeAuditEvent_establishmentId_actorEmployeeId_createdAt_idx" ON "EquipeAuditEvent"("establishmentId", "actorEmployeeId", "createdAt");

-- Índices únicos parciais (invariantes do domínio que o Prisma não expressa;
-- preservar em migrations futuras — não deixar o migrate dev removê-los).
CREATE UNIQUE INDEX IF NOT EXISTS "EquipeTimeCorrection_one_pending_per_entry"
    ON "EquipeTimeCorrection"("establishmentId", "entryId") WHERE "status" = 'pending';
CREATE UNIQUE INDEX IF NOT EXISTS "EquipeShiftSwap_one_pending_per_shift"
    ON "EquipeShiftSwap"("establishmentId", "shiftId")
    WHERE "status" IN ('pending_target', 'pending_manager');

-- AddForeignKey (idempotente via pg_constraint)
DO $$
DECLARE
    fk RECORD;
BEGIN
    FOR fk IN
        SELECT * FROM (VALUES
            ('EquipeRole', 'EquipeRole_establishmentId_fkey',
             'FOREIGN KEY ("establishmentId") REFERENCES "Establishment"("id") ON DELETE CASCADE ON UPDATE CASCADE'),
            ('EquipeEmployee', 'EquipeEmployee_establishmentId_fkey',
             'FOREIGN KEY ("establishmentId") REFERENCES "Establishment"("id") ON DELETE CASCADE ON UPDATE CASCADE'),
            ('EquipeEmployee', 'EquipeEmployee_establishmentId_roleId_fkey',
             'FOREIGN KEY ("establishmentId", "roleId") REFERENCES "EquipeRole"("establishmentId", "id") ON DELETE RESTRICT ON UPDATE CASCADE'),
            ('EquipeSession', 'EquipeSession_establishmentId_fkey',
             'FOREIGN KEY ("establishmentId") REFERENCES "Establishment"("id") ON DELETE CASCADE ON UPDATE CASCADE'),
            ('EquipeSession', 'EquipeSession_establishmentId_employeeId_fkey',
             'FOREIGN KEY ("establishmentId", "employeeId") REFERENCES "EquipeEmployee"("establishmentId", "id") ON DELETE CASCADE ON UPDATE CASCADE'),
            ('EquipeTimeEntry', 'EquipeTimeEntry_establishmentId_fkey',
             'FOREIGN KEY ("establishmentId") REFERENCES "Establishment"("id") ON DELETE CASCADE ON UPDATE CASCADE'),
            ('EquipeTimeEntry', 'EquipeTimeEntry_establishmentId_employeeId_fkey',
             'FOREIGN KEY ("establishmentId", "employeeId") REFERENCES "EquipeEmployee"("establishmentId", "id") ON DELETE RESTRICT ON UPDATE CASCADE'),
            ('EquipeTimeCorrection', 'EquipeTimeCorrection_establishmentId_fkey',
             'FOREIGN KEY ("establishmentId") REFERENCES "Establishment"("id") ON DELETE CASCADE ON UPDATE CASCADE'),
            ('EquipeTimeCorrection', 'EquipeTimeCorrection_establishmentId_employeeId_fkey',
             'FOREIGN KEY ("establishmentId", "employeeId") REFERENCES "EquipeEmployee"("establishmentId", "id") ON DELETE RESTRICT ON UPDATE CASCADE'),
            ('EquipeTimeCorrection', 'EquipeTimeCorrection_establishmentId_employeeId_entryId_fkey',
             'FOREIGN KEY ("establishmentId", "employeeId", "entryId") REFERENCES "EquipeTimeEntry"("establishmentId", "employeeId", "id") ON DELETE RESTRICT ON UPDATE CASCADE'),
            ('EquipeShift', 'EquipeShift_establishmentId_fkey',
             'FOREIGN KEY ("establishmentId") REFERENCES "Establishment"("id") ON DELETE CASCADE ON UPDATE CASCADE'),
            ('EquipeShift', 'EquipeShift_establishmentId_employeeId_fkey',
             'FOREIGN KEY ("establishmentId", "employeeId") REFERENCES "EquipeEmployee"("establishmentId", "id") ON DELETE RESTRICT ON UPDATE CASCADE'),
            ('EquipeShiftSwap', 'EquipeShiftSwap_establishmentId_fkey',
             'FOREIGN KEY ("establishmentId") REFERENCES "Establishment"("id") ON DELETE CASCADE ON UPDATE CASCADE'),
            ('EquipeShiftSwap', 'EquipeShiftSwap_establishmentId_requesterId_fkey',
             'FOREIGN KEY ("establishmentId", "requesterId") REFERENCES "EquipeEmployee"("establishmentId", "id") ON DELETE RESTRICT ON UPDATE CASCADE'),
            ('EquipeShiftSwap', 'EquipeShiftSwap_establishmentId_targetId_fkey',
             'FOREIGN KEY ("establishmentId", "targetId") REFERENCES "EquipeEmployee"("establishmentId", "id") ON DELETE RESTRICT ON UPDATE CASCADE'),
            ('EquipeShiftSwap', 'EquipeShiftSwap_establishmentId_requesterId_shiftId_fkey',
             'FOREIGN KEY ("establishmentId", "requesterId", "shiftId") REFERENCES "EquipeShift"("establishmentId", "employeeId", "id") ON DELETE RESTRICT ON UPDATE CASCADE'),
            ('EquipeShiftSwap', 'EquipeShiftSwap_establishmentId_targetId_targetShiftId_fkey',
             'FOREIGN KEY ("establishmentId", "targetId", "targetShiftId") REFERENCES "EquipeShift"("establishmentId", "employeeId", "id") ON DELETE RESTRICT ON UPDATE CASCADE'),
            ('EquipeTask', 'EquipeTask_establishmentId_fkey',
             'FOREIGN KEY ("establishmentId") REFERENCES "Establishment"("id") ON DELETE CASCADE ON UPDATE CASCADE'),
            ('EquipeTask', 'EquipeTask_establishmentId_assigneeEmployeeId_fkey',
             'FOREIGN KEY ("establishmentId", "assigneeEmployeeId") REFERENCES "EquipeEmployee"("establishmentId", "id") ON DELETE RESTRICT ON UPDATE CASCADE'),
            ('EquipeTask', 'EquipeTask_establishmentId_assigneeRoleId_fkey',
             'FOREIGN KEY ("establishmentId", "assigneeRoleId") REFERENCES "EquipeRole"("establishmentId", "id") ON DELETE RESTRICT ON UPDATE CASCADE'),
            ('EquipeAnnouncement', 'EquipeAnnouncement_establishmentId_fkey',
             'FOREIGN KEY ("establishmentId") REFERENCES "Establishment"("id") ON DELETE CASCADE ON UPDATE CASCADE'),
            ('EquipeAnnouncement', 'EquipeAnnouncement_establishmentId_audienceRoleId_fkey',
             'FOREIGN KEY ("establishmentId", "audienceRoleId") REFERENCES "EquipeRole"("establishmentId", "id") ON DELETE RESTRICT ON UPDATE CASCADE'),
            ('EquipeAnnouncement', 'EquipeAnnouncement_establishmentId_audienceEmployeeId_fkey',
             'FOREIGN KEY ("establishmentId", "audienceEmployeeId") REFERENCES "EquipeEmployee"("establishmentId", "id") ON DELETE RESTRICT ON UPDATE CASCADE'),
            ('EquipeAnnouncementRead', 'EquipeAnnouncementRead_establishmentId_fkey',
             'FOREIGN KEY ("establishmentId") REFERENCES "Establishment"("id") ON DELETE CASCADE ON UPDATE CASCADE'),
            ('EquipeAnnouncementRead', 'EquipeAnnouncementRead_establishmentId_announcementId_fkey',
             'FOREIGN KEY ("establishmentId", "announcementId") REFERENCES "EquipeAnnouncement"("establishmentId", "id") ON DELETE CASCADE ON UPDATE CASCADE'),
            ('EquipeAnnouncementRead', 'EquipeAnnouncementRead_establishmentId_employeeId_fkey',
             'FOREIGN KEY ("establishmentId", "employeeId") REFERENCES "EquipeEmployee"("establishmentId", "id") ON DELETE RESTRICT ON UPDATE CASCADE'),
            ('EquipeCommissionRule', 'EquipeCommissionRule_establishmentId_fkey',
             'FOREIGN KEY ("establishmentId") REFERENCES "Establishment"("id") ON DELETE CASCADE ON UPDATE CASCADE'),
            ('EquipeCommissionRule', 'EquipeCommissionRule_establishmentId_targetEmployeeId_fkey',
             'FOREIGN KEY ("establishmentId", "targetEmployeeId") REFERENCES "EquipeEmployee"("establishmentId", "id") ON DELETE RESTRICT ON UPDATE CASCADE'),
            ('EquipeCommissionRule', 'EquipeCommissionRule_establishmentId_targetRoleId_fkey',
             'FOREIGN KEY ("establishmentId", "targetRoleId") REFERENCES "EquipeRole"("establishmentId", "id") ON DELETE RESTRICT ON UPDATE CASCADE'),
            ('EquipeCommissionEntry', 'EquipeCommissionEntry_establishmentId_fkey',
             'FOREIGN KEY ("establishmentId") REFERENCES "Establishment"("id") ON DELETE CASCADE ON UPDATE CASCADE'),
            ('EquipeCommissionEntry', 'EquipeCommissionEntry_establishmentId_employeeId_fkey',
             'FOREIGN KEY ("establishmentId", "employeeId") REFERENCES "EquipeEmployee"("establishmentId", "id") ON DELETE RESTRICT ON UPDATE CASCADE'),
            ('EquipeCommissionEntry', 'EquipeCommissionEntry_establishmentId_ruleId_fkey',
             'FOREIGN KEY ("establishmentId", "ruleId") REFERENCES "EquipeCommissionRule"("establishmentId", "id") ON DELETE RESTRICT ON UPDATE CASCADE'),
            ('EquipeAuditEvent', 'EquipeAuditEvent_establishmentId_fkey',
             'FOREIGN KEY ("establishmentId") REFERENCES "Establishment"("id") ON DELETE CASCADE ON UPDATE CASCADE')
        ) AS t(tbl, conname, ddl)
    LOOP
        IF NOT EXISTS (
            SELECT 1 FROM pg_constraint
            WHERE conname = fk.conname
              AND conrelid = format('%I', fk.tbl)::regclass
        ) THEN
            EXECUTE format('ALTER TABLE %I ADD CONSTRAINT %I %s', fk.tbl, fk.conname, fk.ddl);
        END IF;
    END LOOP;
END $$;

-- CHECKs de domínio (o Prisma não expressa; preservar em migrations futuras).
DO $$
DECLARE
    chk RECORD;
BEGIN
    FOR chk IN
        SELECT * FROM (VALUES
            ('EquipeEmployee', 'EquipeEmployee_status_check',
             'CHECK ("status" IN (''invited'', ''active'', ''inactive'') AND "email" = lower("email"))'),
            ('EquipeEmployee', 'EquipeEmployee_schedule_check',
             'CHECK ("dailyHours" > 0 AND "dailyHours" <= 16 AND "weeklyHours" > 0 AND "weeklyHours" <= 60 AND "breakMinutes" >= 0 AND "sessionVersion" >= 1 AND "shiftStart" ~ ''^([01][0-9]|2[0-3]):[0-5][0-9]$'' AND "shiftEnd" ~ ''^([01][0-9]|2[0-3]):[0-5][0-9]$'' AND "shiftStart" <> "shiftEnd")'),
            ('EquipeSession', 'EquipeSession_version_check',
             'CHECK ("sessionVersion" >= 1)'),
            ('EquipeTimeEntry', 'EquipeTimeEntry_kind_status_check',
             'CHECK ("kind" IN (''clock_in'', ''break_start'', ''break_end'', ''clock_out'') AND "status" IN (''confirmed'', ''pending_offline'', ''rejected'') AND "source" IN (''online'', ''offline''))'),
            ('EquipeTimeEntry', 'EquipeTimeEntry_offline_check',
             'CHECK (("status" <> ''pending_offline'' OR ("source" = ''offline'' AND "serverAt" IS NULL)) AND ("source" <> ''online'' OR "serverAt" IS NOT NULL))'),
            ('EquipeTimeCorrection', 'EquipeTimeCorrection_status_check',
             'CHECK ("status" IN (''pending'', ''approved'', ''rejected'') AND (("status" = ''pending'' AND "decidedAt" IS NULL) OR ("status" <> ''pending'' AND "decidedAt" IS NOT NULL AND "decidedByEmployeeId" IS NOT NULL)))'),
            ('EquipeShift', 'EquipeShift_kind_status_check',
             'CHECK ("kind" IN (''work'', ''day_off'') AND "status" IN (''scheduled'', ''cancelled'') AND "startTime" ~ ''^([01][0-9]|2[0-3]):[0-5][0-9]$'' AND "endTime" ~ ''^([01][0-9]|2[0-3]):[0-5][0-9]$'' AND ("kind" <> ''work'' OR "startTime" <> "endTime"))'),
            ('EquipeShiftSwap', 'EquipeShiftSwap_status_check',
             'CHECK ("status" IN (''pending_target'', ''pending_manager'', ''approved'', ''rejected'', ''cancelled'') AND "requesterId" <> "targetId")'),
            ('EquipeTask', 'EquipeTask_assignee_check',
             'CHECK (("assigneeType" = ''employee'' AND "assigneeEmployeeId" IS NOT NULL AND "assigneeRoleId" IS NULL) OR ("assigneeType" = ''role'' AND "assigneeRoleId" IS NOT NULL AND "assigneeEmployeeId" IS NULL))'),
            ('EquipeTask', 'EquipeTask_priority_status_check',
             'CHECK ("priority" IN (''low'', ''normal'', ''high'', ''urgent'') AND "status" IN (''pending'', ''in_progress'', ''awaiting_confirmation'', ''completed'', ''cancelled''))'),
            ('EquipeAnnouncement', 'EquipeAnnouncement_audience_check',
             'CHECK (("audienceType" = ''all'' AND "audienceRoleId" IS NULL AND "audienceEmployeeId" IS NULL) OR ("audienceType" = ''role'' AND "audienceRoleId" IS NOT NULL AND "audienceEmployeeId" IS NULL) OR ("audienceType" = ''employee'' AND "audienceEmployeeId" IS NOT NULL AND "audienceRoleId" IS NULL))'),
            ('EquipeAnnouncement', 'EquipeAnnouncement_expires_check',
             'CHECK ("expiresAt" IS NULL OR "expiresAt" > "publishedAt")'),
            ('EquipeCommissionRule', 'EquipeCommissionRule_target_check',
             'CHECK (("targetType" = ''employee'' AND "targetEmployeeId" IS NOT NULL AND "targetRoleId" IS NULL) OR ("targetType" = ''role'' AND "targetRoleId" IS NOT NULL AND "targetEmployeeId" IS NULL))'),
            ('EquipeCommissionRule', 'EquipeCommissionRule_kind_check',
             'CHECK (("kind" = ''percent'' AND "percent" IS NOT NULL AND "percent" > 0 AND "percent" <= 100 AND "fixedCents" IS NULL) OR ("kind" = ''fixed_per_sale'' AND "fixedCents" IS NOT NULL AND "fixedCents" > 0 AND "percent" IS NULL))'),
            ('EquipeCommissionRule', 'EquipeCommissionRule_effective_check',
             'CHECK ("effectiveTo" IS NULL OR "effectiveTo" > "effectiveFrom")'),
            ('EquipeCommissionEntry', 'EquipeCommissionEntry_amounts_check',
             'CHECK ("saleAmountCents" > 0 AND "amountCents" >= 0 AND "status" IN (''accrued'', ''reversed''))'),
            ('EquipeCommissionEntry', 'EquipeCommissionEntry_reversal_check',
             'CHECK (("status" = ''accrued'' AND "reversedByEmployeeId" IS NULL AND "reversedAt" IS NULL AND "reversalReason" IS NULL) OR ("status" = ''reversed'' AND "reversedByEmployeeId" IS NOT NULL AND "reversedAt" IS NOT NULL AND "reversalReason" IS NOT NULL AND "reversalReason" IN (''cancelled'', ''refunded'')))'),
            ('EquipeAuditEvent', 'EquipeAuditEvent_action_check',
             'CHECK (length(trim("action")) > 0 AND length(trim("targetId")) > 0)')
        ) AS t(tbl, conname, ddl)
    LOOP
        IF NOT EXISTS (
            SELECT 1 FROM pg_constraint
            WHERE conname = chk.conname
              AND conrelid = format('%I', chk.tbl)::regclass
        ) THEN
            EXECUTE format('ALTER TABLE %I ADD CONSTRAINT %I %s', chk.tbl, chk.conname, chk.ddl);
        END IF;
    END LOOP;
END $$;
