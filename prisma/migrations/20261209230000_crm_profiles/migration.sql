CREATE TABLE "CrmProfile" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "passwordHash" TEXT NOT NULL,
    "authVersion" INTEGER NOT NULL DEFAULT 0,
    "setupTokenHash" TEXT,
    "setupTokenExpiresAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CrmProfile_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "CrmProfile_email_key" ON "CrmProfile"("email");
CREATE UNIQUE INDEX "CrmProfile_setupTokenHash_key" ON "CrmProfile"("setupTokenHash");
