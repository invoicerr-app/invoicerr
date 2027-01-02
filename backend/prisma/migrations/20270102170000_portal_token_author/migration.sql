-- AlterTable
ALTER TABLE "ClientPortalToken" ADD COLUMN "createdByUserId" TEXT;

-- CreateIndex
CREATE INDEX "ClientPortalToken_companyId_createdByUserId_idx" ON "ClientPortalToken"("companyId", "createdByUserId");
