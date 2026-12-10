-- The Member State of identification a seller established outside the EU chose when it registered
-- for the non-Union One-Stop-Shop scheme (Directive 2006/112/EC art. 358a to 369k). NULL means not
-- registered. Nullable and additive: every existing company gets NULL, which changes nothing for it.
-- No backfill: registration is a legal act of the seller that nothing in this database records.
ALTER TABLE "Company" ADD COLUMN "nonUnionOssMemberState" TEXT;
