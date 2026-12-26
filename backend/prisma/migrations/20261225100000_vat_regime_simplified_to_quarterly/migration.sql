-- The simplified VAT regime is no longer a declared value: a stored one would make the next declaration fail.
UPDATE "Company"
SET "reportingProfile" = jsonb_set("reportingProfile", '{vatRegime}', '"REAL_QUARTERLY"')
WHERE "reportingProfile" ->> 'vatRegime' = 'SIMPLIFIED';
