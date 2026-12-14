-- CreateTable
CREATE TABLE "FormDraw" (
    "id" TEXT NOT NULL,
    "formId" TEXT NOT NULL,
    "createdById" TEXT,
    "winnerCount" INTEGER NOT NULL,
    "eligibleCount" INTEGER NOT NULL,
    "filters" JSONB NOT NULL,
    "winnerResponseIds" JSONB NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "FormDraw_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "FormDraw_formId_idx" ON "FormDraw"("formId");

-- AddForeignKey
ALTER TABLE "FormDraw" ADD CONSTRAINT "FormDraw_formId_fkey" FOREIGN KEY ("formId") REFERENCES "Form"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FormDraw" ADD CONSTRAINT "FormDraw_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
