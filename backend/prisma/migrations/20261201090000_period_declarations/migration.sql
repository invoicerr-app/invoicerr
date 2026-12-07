-- CreateTable
CREATE TABLE "PeriodDeclaration" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "obligationId" TEXT NOT NULL,
    "channelId" TEXT NOT NULL,
    "periodKey" TEXT NOT NULL,
    "version" INTEGER NOT NULL,
    "status" TEXT NOT NULL,
    "sourceHash" TEXT NOT NULL,
    "rowCount" INTEGER NOT NULL,
    "filename" TEXT NOT NULL,
    "exportedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "filedAt" TIMESTAMP(3),

    CONSTRAINT "PeriodDeclaration_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "PeriodDeclaration_companyId_obligationId_periodKey_version_key" ON "PeriodDeclaration"("companyId", "obligationId", "periodKey", "version");

-- AddForeignKey
ALTER TABLE "PeriodDeclaration" ADD CONSTRAINT "PeriodDeclaration_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;
