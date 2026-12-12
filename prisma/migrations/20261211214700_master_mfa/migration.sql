CREATE TABLE "MasterMfaEnrollment" (
    "id" TEXT NOT NULL DEFAULT 'master',
    "secretEncrypted" TEXT NOT NULL,
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "MasterMfaEnrollment_pkey" PRIMARY KEY ("id")
);
