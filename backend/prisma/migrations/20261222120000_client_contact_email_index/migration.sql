-- Blind index of the contact email, filled only when field encryption is enabled.
ALTER TABLE "ClientContact" ADD COLUMN "emailIdx" TEXT;

CREATE INDEX "ClientContact_emailIdx_idx" ON "ClientContact"("emailIdx");
