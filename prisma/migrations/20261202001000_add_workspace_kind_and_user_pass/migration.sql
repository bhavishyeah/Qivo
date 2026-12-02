-- CreateEnum
CREATE TYPE "WorkspaceKind" AS ENUM ('PERSONAL', 'ORGANISATION');

-- CreateEnum
CREATE TYPE "PassSource" AS ENUM ('ADMIN_GRANT', 'PURCHASE');

-- AlterTable
ALTER TABLE "Workspace" ADD COLUMN     "kind" "WorkspaceKind" NOT NULL DEFAULT 'PERSONAL';

-- AlterTable
ALTER TABLE "User" ADD COLUMN     "passGrantedAt" TIMESTAMP(3),
ADD COLUMN     "passSource" "PassSource",
ADD COLUMN     "tierNote" TEXT;