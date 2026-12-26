-- What each invoice took from stock when it was issued, given back if it is cancelled.
CREATE TABLE "DocumentStockMovement" (
    "companyId" TEXT NOT NULL,
    "documentId" TEXT NOT NULL,
    "articleId" TEXT NOT NULL,
    "quantity" INTEGER NOT NULL,

    CONSTRAINT "DocumentStockMovement_pkey" PRIMARY KEY ("documentId","articleId")
);

CREATE INDEX "DocumentStockMovement_companyId_idx" ON "DocumentStockMovement"("companyId");

ALTER TABLE "DocumentStockMovement" ADD CONSTRAINT "DocumentStockMovement_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "DocumentStockMovement" ADD CONSTRAINT "DocumentStockMovement_documentId_fkey" FOREIGN KEY ("documentId") REFERENCES "DocumentInstance"("id") ON DELETE CASCADE ON UPDATE CASCADE;
