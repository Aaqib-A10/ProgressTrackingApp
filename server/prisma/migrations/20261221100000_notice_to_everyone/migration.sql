-- One new kind of notification: a notice from Metriq itself to a company or to everyone (owner console, Settings).
-- No table and no row is changed.

-- AlterEnum
ALTER TYPE "NotificationType" ADD VALUE 'ANNOUNCEMENT';
