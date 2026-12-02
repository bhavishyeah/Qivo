-- CreateEnum
CREATE TYPE "OrganisationType" AS ENUM ('COLLEGE', 'SCHOOL', 'UNIVERSITY', 'COMPANY', 'CLUB', 'NGO', 'GOVERNMENT', 'OTHER');

-- CreateEnum
CREATE TYPE "OrganisationStatus" AS ENUM ('PENDING', 'ACTIVE', 'SUSPENDED', 'REJECTED');

-- CreateEnum
CREATE TYPE "OrgBillingStatus" AS ENUM ('TRIAL', 'ACTIVE', 'GRACE', 'LAPSED', 'WAIVED');

-- CreateTable
CREATE TABLE "Organisation" (
    "id" TEXT NOT NULL,
    "workspaceId" TEXT,
    "applicantUserId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "type" "OrganisationType" NOT NULL,
    "status" "OrganisationStatus" NOT NULL DEFAULT 'PENDING',
    "officialEmail" TEXT NOT NULL,
    "website" TEXT,
    "phone" TEXT NOT NULL,
    "city" TEXT NOT NULL,
    "state" TEXT NOT NULL,
    "country" TEXT NOT NULL DEFAULT 'IN',
    "contactPersonName" TEXT NOT NULL,
    "designation" TEXT,
    "description" TEXT NOT NULL,
    "formIdsToMove" JSONB,
    "adminNotes" TEXT,
    "rejectionReason" TEXT,
    "suspensionReason" TEXT,
    "approvedAt" TIMESTAMP(3),
    "approvedById" TEXT,
    "suspendedAt" TIMESTAMP(3),
    "billingStatus" "OrgBillingStatus" NOT NULL DEFAULT 'TRIAL',
    "paidUntil" TIMESTAMP(3),
    "lastBillingNoticeKind" TEXT,
    "verifiedBadge" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Organisation_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "Organisation_workspaceId_key" ON "Organisation"("workspaceId");

-- CreateIndex
CREATE INDEX "Organisation_status_idx" ON "Organisation"("status");

-- CreateIndex
CREATE INDEX "Organisation_applicantUserId_idx" ON "Organisation"("applicantUserId");

-- CreateIndex
CREATE INDEX "Organisation_paidUntil_idx" ON "Organisation"("paidUntil");

-- AddForeignKey
ALTER TABLE "Organisation" ADD CONSTRAINT "Organisation_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Organisation" ADD CONSTRAINT "Organisation_applicantUserId_fkey" FOREIGN KEY ("applicantUserId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Organisation" ADD CONSTRAINT "Organisation_approvedById_fkey" FOREIGN KEY ("approvedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;