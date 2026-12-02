-- Add PUBLISH_BLOCKED to the NotificationType enum
ALTER TYPE "NotificationType" ADD VALUE IF NOT EXISTS 'PUBLISH_BLOCKED';
