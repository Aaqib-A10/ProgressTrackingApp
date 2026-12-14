-- A page handed to someone, or sent to someone for approval, becomes a task for that person: the task
-- remembers which page it is about (fileId) and why it was made (fileRole: HOLDER or REVIEW).
-- Two new, empty columns on PmTask; no existing row is changed.
-- And one new kind of notification: a project you were in was deleted.

-- AlterEnum
ALTER TYPE "NotificationType" ADD VALUE 'PROJECT_DELETED';

-- AlterTable
ALTER TABLE "PmTask" ADD COLUMN     "fileId" TEXT,
ADD COLUMN     "fileRole" TEXT;

-- CreateIndex
CREATE INDEX "PmTask_fileId_idx" ON "PmTask"("fileId");

-- AddForeignKey
ALTER TABLE "PmTask" ADD CONSTRAINT "PmTask_fileId_fkey" FOREIGN KEY ("fileId") REFERENCES "PmFile"("id") ON DELETE SET NULL ON UPDATE CASCADE;
