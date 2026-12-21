-- One automatic rate per (company, pair, reference date): two overlapping sweep passes could each
-- insert the same one. Manual rates stay unconstrained. Not expressible in schema.prisma (partial index).

-- Keep the oldest of any automatic duplicates already written.
DELETE FROM "CurrencyRate" a
USING "CurrencyRate" b
WHERE a."source" IN ('ecb', 'exchangerate-api')
  AND b."source" IN ('ecb', 'exchangerate-api')
  AND a."companyId" = b."companyId"
  AND a."from" = b."from"
  AND a."to" = b."to"
  AND a."asOf" = b."asOf"
  AND (a."createdAt", a."id") > (b."createdAt", b."id");

CREATE UNIQUE INDEX "CurrencyRate_automatic_pair_asOf_key"
  ON "CurrencyRate"("companyId", "from", "to", "asOf")
  WHERE "source" IN ('ecb', 'exchangerate-api');
