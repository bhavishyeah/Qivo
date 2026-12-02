-- Add BILLING_NOTICE to the NotificationType enum
ALTER TYPE "NotificationType" ADD VALUE IF NOT EXISTS 'BILLING_NOTICE';
