CREATE TABLE "CrmLead" (
    "id" TEXT NOT NULL,
    "businessName" TEXT NOT NULL,
    "contactName" TEXT NOT NULL,
    "phone" TEXT NOT NULL,
    "email" TEXT,
    "city" TEXT,
    "segment" TEXT,
    "stage" TEXT NOT NULL DEFAULT 'NOVO',
    "notes" TEXT,
    "lostReason" TEXT,
    "ownerProfileId" TEXT,
    "ownerName" TEXT,
    "tenantId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "CrmLead_pkey" PRIMARY KEY ("id")
);
CREATE TABLE "CrmLeadTask" (
    "id" TEXT NOT NULL,
    "leadId" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "dueAt" TIMESTAMP(3) NOT NULL,
    "doneAt" TIMESTAMP(3),
    "ownerProfileId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "CrmLeadTask_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "CrmLead_stage_updatedAt_idx" ON "CrmLead"("stage", "updatedAt");
CREATE INDEX "CrmLead_ownerProfileId_stage_idx" ON "CrmLead"("ownerProfileId", "stage");
CREATE INDEX "CrmLeadTask_doneAt_dueAt_idx" ON "CrmLeadTask"("doneAt", "dueAt");
CREATE INDEX "CrmLeadTask_leadId_doneAt_idx" ON "CrmLeadTask"("leadId", "doneAt");
ALTER TABLE "CrmLeadTask" ADD CONSTRAINT "CrmLeadTask_leadId_fkey" FOREIGN KEY ("leadId") REFERENCES "CrmLead"("id") ON DELETE CASCADE ON UPDATE CASCADE;
GRANT SELECT, INSERT, UPDATE, DELETE ON "CrmLead", "CrmLeadTask" TO brubar_master;
