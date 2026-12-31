-- AlterTable
ALTER TABLE "DocumentAuthorityEvent" ADD COLUMN     "attempt" INTEGER NOT NULL DEFAULT 0;

-- DropIndex
DROP INDEX "DocumentAuthorityEvent_documentId_providerId_statusCode_sub_key";

-- CreateIndex
CREATE UNIQUE INDEX "DocumentAuthorityEvent_documentId_providerId_statusCode_sub_key" ON "DocumentAuthorityEvent"("documentId", "providerId", "statusCode", "subjectKey", "attempt");
