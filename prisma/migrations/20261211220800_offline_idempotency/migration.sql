ALTER TABLE "Order"
ADD COLUMN "publicRequestId" TEXT;

CREATE UNIQUE INDEX "Order_publicRequestId_key" ON "Order"("publicRequestId");
