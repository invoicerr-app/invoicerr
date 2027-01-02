-- Who manages this instance when INSTANCE_OPERATOR_EMAILS is not set: the account created first.
-- Stored rather than recomputed, so that deleting that account never hands the role to the next one.
CREATE TABLE "instance_owner" (
    "id" TEXT NOT NULL DEFAULT 'instance',
    "userId" TEXT NOT NULL,
    "recordedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "instance_owner_pkey" PRIMARY KEY ("id")
);

-- Existing instances: the oldest account there is today. A fresh install has none yet and records it
-- on the first read instead.
INSERT INTO "instance_owner" ("userId")
SELECT "id" FROM "user" ORDER BY "createdAt", "id" LIMIT 1;
