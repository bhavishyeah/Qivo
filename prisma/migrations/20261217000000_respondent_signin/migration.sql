-- Respondent sign-in at submit. Idempotent, additive and rollback-safe: every
-- new column is nullable or defaulted, so the previous API build keeps working
-- against the migrated database. No enum changes.

ALTER TABLE "User" ADD COLUMN IF NOT EXISTS "consentAt" TIMESTAMP(3);
ALTER TABLE "User" ADD COLUMN IF NOT EXISTS "consentVersion" TEXT;
ALTER TABLE "User" ADD COLUMN IF NOT EXISTS "signupSource" TEXT;

-- Google accounts that have no password are verified by Google. An account that
-- holds both a Google link and a real password is left unverified on purpose:
-- its next Google sign-in applies the pre-hijack rule in google.service.ts.
-- (Residual risk, design section 15: accounts hijacked before this deploy are
-- not cleaned up by this migration.)
UPDATE "User" SET "emailVerified" = true
  WHERE "googleId" IS NOT NULL AND "emailVerified" = false
    AND ("passwordHash" IS NULL OR "passwordHash" = 'oauth:no-password');

ALTER TABLE "Session" ADD COLUMN IF NOT EXISTS "sliding" BOOLEAN NOT NULL DEFAULT false;

ALTER TABLE "FormResponse" ADD COLUMN IF NOT EXISTS "accountKey" TEXT;
ALTER TABLE "FormResponse" ADD COLUMN IF NOT EXISTS "submissionKey" TEXT;
CREATE UNIQUE INDEX IF NOT EXISTS "FormResponse_formId_accountKey_key" ON "FormResponse"("formId", "accountKey");
CREATE UNIQUE INDEX IF NOT EXISTS "FormResponse_formId_submissionKey_key" ON "FormResponse"("formId", "submissionKey");
CREATE INDEX IF NOT EXISTS "FormResponse_respondentId_submittedAt_idx" ON "FormResponse"("respondentId", "submittedAt");

ALTER TABLE "Payment" ADD COLUMN IF NOT EXISTS "userId" TEXT;
CREATE INDEX IF NOT EXISTS "Payment_userId_idx" ON "Payment"("userId");
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'Payment_userId_fkey') THEN
    ALTER TABLE "Payment" ADD CONSTRAINT "Payment_userId_fkey"
      FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;
END $$;

CREATE TABLE IF NOT EXISTS "PlatformSetting" (
  "key" TEXT NOT NULL,
  "value" JSONB NOT NULL,
  "updatedById" TEXT,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "PlatformSetting_pkey" PRIMARY KEY ("key")
);

CREATE INDEX IF NOT EXISTS "FormAnalytics_event_createdAt_idx" ON "FormAnalytics"("event", "createdAt");
