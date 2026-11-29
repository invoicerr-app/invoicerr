-- Data backfill for existing (pre-multi-company) single-tenant instances.
--
-- Every self-hosted instance so far has had exactly one Company row and no
-- notion of membership. This migration makes that implicit assumption
-- explicit: the earliest-created company becomes the canonical tenant,
-- every existing user is attached to it as OWNER (today, every user
-- implicitly has full access), and every pre-existing api key / invitation
-- code / client is attached to that same company.
--
-- An instance with no Company row but with clients, api keys or invitation
-- codes is real: releases before the onboarding dialog, and the public API
-- at any release, accepted them before any company was set up. Those rows
-- would make the NOT NULL step of the next migration fail and block the
-- upgrade, so a placeholder company is created first for them to belong to;
-- the owner completes it in the company settings.
--
-- No-op on a brand-new install with no Company row and nothing to attach:
-- the app's company-creation flow inserts its own UserCompany(OWNER) row at
-- creation time, so there is nothing to backfill for that case.
DO $$
DECLARE
  canonical_company_id TEXT;
  pdf_config_id TEXT;
BEGIN
  SELECT "id" INTO canonical_company_id FROM "Company" ORDER BY "createdAt" ASC, "id" ASC LIMIT 1;

  IF canonical_company_id IS NULL AND (
    EXISTS (SELECT 1 FROM "Client" WHERE "companyId" IS NULL)
    OR EXISTS (SELECT 1 FROM "api_key" WHERE "companyId" IS NULL)
    OR EXISTS (SELECT 1 FROM "invitation_code" WHERE "companyId" IS NULL)
  ) THEN
    canonical_company_id := gen_random_uuid()::text;
    pdf_config_id := gen_random_uuid()::text;
    INSERT INTO "PDFConfig" ("id") VALUES (pdf_config_id);
    INSERT INTO "Company" ("id", "name", "foundedAt", "address", "postalCode", "city", "country", "phone", "email", "pDFConfigId")
    VALUES (canonical_company_id, 'My company', now(), '', '', '', '', '', '', pdf_config_id);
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
