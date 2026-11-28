-- Data backfill for existing (pre-multi-company) single-tenant instances.
--
-- A single-tenant instance had at most one Company row and no notion of
-- membership. This migration makes that implicit assumption explicit: the
-- earliest-created company becomes the canonical tenant, every existing user
-- is attached to it as OWNER (today, every user implicitly has full access),
-- and every pre-existing api key / invitation code / client is attached to
-- that same company.
--
-- Nothing in the old schema forced a Company row before clients, api keys or
-- invitation codes existed, and onboarding only became mandatory later. An
-- instance that predates it can hold those rows with no Company at all; one
-- is created for them, with a blank profile the operator completes in
-- Settings, instead of leaving rows the next migration's SET NOT NULL would
-- reject and abort the upgrade on.
--
-- No-op on a brand-new install with no Company row and none of those rows
-- yet: the app's company-creation flow inserts its own UserCompany(OWNER) row
-- at creation time, so there is nothing to backfill for that case.
DO $$
DECLARE
  canonical_company_id TEXT;
  pdf_config_id TEXT;
BEGIN
  SELECT "id" INTO canonical_company_id FROM "Company" ORDER BY "createdAt" ASC, "id" ASC LIMIT 1;

  IF canonical_company_id IS NULL AND (
    EXISTS (SELECT 1 FROM "Client")
    OR EXISTS (SELECT 1 FROM "api_key")
    OR EXISTS (SELECT 1 FROM "invitation_code")
  ) THEN
    pdf_config_id := gen_random_uuid()::text;
    INSERT INTO "PDFConfig" ("id") VALUES (pdf_config_id);
    INSERT INTO "Company" ("id", "name", "foundedAt", "address", "postalCode", "city", "country", "phone", "email", "pDFConfigId")
    VALUES (gen_random_uuid()::text, '', now(), '', '', '', '', '', '', pdf_config_id)
    RETURNING "id" INTO canonical_company_id;
  END IF;

  IF canonical_company_id IS NOT NULL THEN
    INSERT INTO "user_company" ("id", "userId", "companyId", "role", "createdAt")
    SELECT gen_random_uuid()::text, u."id", canonical_company_id, 'OWNER', now()
    FROM "user" u
    ON CONFLICT ("userId", "companyId") DO NOTHING;

    UPDATE "api_key" SET "companyId" = canonical_company_id WHERE "companyId" IS NULL;
    UPDATE "invitation_code" SET "companyId" = canonical_company_id WHERE "companyId" IS NULL;
    UPDATE "Client" SET "companyId" = canonical_company_id WHERE "companyId" IS NULL;
  END IF;
END $$;
