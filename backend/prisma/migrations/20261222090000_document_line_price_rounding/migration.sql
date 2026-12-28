-- The line net is now rounded once, on price x quantity. A document already issued keeps the total it
-- was issued, paid and declared with. Drafts take the new rule, and so do imported documents, whose
-- reference total is the original issuer's (price x quantity). A received invoice is the supplier's.
ALTER TABLE "DocumentInstance" ADD COLUMN "linePriceRoundedFirst" BOOLEAN NOT NULL DEFAULT false;

UPDATE "DocumentInstance" SET "linePriceRoundedFirst" = true
WHERE "status" NOT IN ('draft', 'imported') AND "typeId" <> 'received-invoice';
