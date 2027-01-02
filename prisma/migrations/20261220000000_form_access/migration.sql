-- "Who can respond" access gate. Idempotent, additive and rollback-safe: two
-- new tables, no change to existing tables. A form with no FormAccess row is
-- open to anyone, so no backfill is needed.
CREATE TABLE IF NOT EXISTS "FormAccess" (
  "formId" TEXT NOT NULL,
  "mode" TEXT NOT NULL DEFAULT 'anyone',
  "domains" JSONB,
  "codeHash" TEXT,
  "codeSalt" TEXT,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "FormAccess_pkey" PRIMARY KEY ("formId")
);

CREATE TABLE IF NOT EXISTS "FormAccessEntry" (
  "id" TEXT NOT NULL,
  "formId" TEXT NOT NULL,
  "kind" TEXT NOT NULL,
  "key" TEXT NOT NULL,
  "label" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "FormAccessEntry_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "FormAccessEntry_formId_kind_key_key" ON "FormAccessEntry"("formId", "kind", "key");
CREATE INDEX IF NOT EXISTS "FormAccessEntry_formId_kind_idx" ON "FormAccessEntry"("formId", "kind");

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'FormAccess_formId_fkey') THEN
    ALTER TABLE "FormAccess" ADD CONSTRAINT "FormAccess_formId_fkey"
      FOREIGN KEY ("formId") REFERENCES "Form"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'FormAccessEntry_formId_fkey') THEN
    ALTER TABLE "FormAccessEntry" ADD CONSTRAINT "FormAccessEntry_formId_fkey"
      FOREIGN KEY ("formId") REFERENCES "Form"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
END $$;