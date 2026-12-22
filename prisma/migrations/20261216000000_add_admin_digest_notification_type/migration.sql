-- Add ADMIN_DIGEST to the NotificationType enum (weekly platform admin billing digest)
ALTER TYPE "NotificationType" ADD VALUE IF NOT EXISTS 'ADMIN_DIGEST';
