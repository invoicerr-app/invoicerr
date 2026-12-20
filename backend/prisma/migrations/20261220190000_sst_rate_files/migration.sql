-- Streamlined Sales Tax rate and boundary files, loaded by `npm run sales-tax:import-sst`. Empty until
-- an operator imports them; an empty table leaves every invoice on the state base rate, as before.
CREATE TABLE "SstBoundary" (
    "id" SERIAL NOT NULL,
    "stateFips" TEXT NOT NULL,
    "recordType" TEXT NOT NULL,
    "low" TEXT NOT NULL,
    "high" TEXT NOT NULL,
    "beginDate" TEXT NOT NULL,
    "endDate" TEXT NOT NULL,
    "jurisdictions" JSONB NOT NULL,

    CONSTRAINT "SstBoundary_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "SstRate" (
    "id" SERIAL NOT NULL,
    "stateFips" TEXT NOT NULL,
    "jurisdictionType" TEXT NOT NULL,
    "jurisdictionCode" TEXT NOT NULL,
    "intrastateRate" TEXT NOT NULL,
    "interstateRate" TEXT NOT NULL,
    "beginDate" TEXT NOT NULL,
    "endDate" TEXT NOT NULL,

    CONSTRAINT "SstRate_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "SstBoundary_stateFips_recordType_low_idx" ON "SstBoundary"("stateFips", "recordType", "low");

CREATE INDEX "SstRate_stateFips_jurisdictionCode_idx" ON "SstRate"("stateFips", "jurisdictionCode");
