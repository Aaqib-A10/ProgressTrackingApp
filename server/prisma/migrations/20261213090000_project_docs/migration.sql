-- AlterEnum
-- This migration adds more than one value to an enum.
-- With PostgreSQL versions 11 and earlier, this is not possible
-- in a single migration. This can be worked around by creating
-- multiple migrations, each migration adding only one value to
-- the enum.


ALTER TYPE "NotificationType" ADD VALUE 'FILE_REVIEW_REQUESTED';
ALTER TYPE "NotificationType" ADD VALUE 'FILE_REVIEWED';
ALTER TYPE "NotificationType" ADD VALUE 'FILE_ASSIGNED';
ALTER TYPE "NotificationType" ADD VALUE 'FILE_CHANGED';
ALTER TYPE "NotificationType" ADD VALUE 'FILE_COMMENT';

-- AlterTable
ALTER TABLE "PmFile" ADD COLUMN     "assignedAt" TIMESTAMP(3),
ADD COLUMN     "assignedById" TEXT,
ADD COLUMN     "assigneeId" TEXT,
ADD COLUMN     "position" DOUBLE PRECISION NOT NULL DEFAULT 0;

-- AlterTable
ALTER TABLE "PmFileCategory" ADD COLUMN     "position" DOUBLE PRECISION NOT NULL DEFAULT 0;

-- CreateTable
CREATE TABLE "PmDoc" (
    "fileId" TEXT NOT NULL,
    "companyId" TEXT NOT NULL DEFAULT '',
    "content" JSONB NOT NULL,
    "words" INTEGER NOT NULL DEFAULT 0,
    "revision" INTEGER NOT NULL DEFAULT 1,
    "submittedRevision" INTEGER,
    "approvedRevision" INTEGER,
    "liveRevision" INTEGER,
    "metaTitle" TEXT,
    "metaDescription" TEXT,
    "pageUrl" TEXT,
    "editingById" TEXT,
    "editingAt" TIMESTAMP(3),
    "updatedById" TEXT,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PmDoc_pkey" PRIMARY KEY ("fileId")
);

-- CreateTable
CREATE TABLE "PmDocRevision" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL DEFAULT '',
    "fileId" TEXT NOT NULL,
    "number" INTEGER NOT NULL,
    "content" JSONB NOT NULL,
    "words" INTEGER NOT NULL DEFAULT 0,
    "added" INTEGER,
    "removed" INTEGER,
    "changes" INTEGER,
    "kind" TEXT NOT NULL DEFAULT 'EDIT',
    "label" TEXT,
    "sealed" BOOLEAN NOT NULL DEFAULT false,
    "authorId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "savedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PmDocRevision_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PmDocSeen" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL DEFAULT '',
    "fileId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "revision" INTEGER NOT NULL,
    "at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PmDocSeen_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PmDocComment" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL DEFAULT '',
    "fileId" TEXT NOT NULL,
    "parentId" TEXT,
    "authorId" TEXT NOT NULL,
    "body" TEXT NOT NULL,
    "quote" TEXT,
    "resolvedAt" TIMESTAMP(3),
    "resolvedById" TEXT,
    "editedAt" TIMESTAMP(3),
    "deletedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PmDocComment_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PmDocImage" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL DEFAULT '',
    "fileId" TEXT NOT NULL,
    "storedName" TEXT NOT NULL,
    "mimeType" TEXT NOT NULL,
    "size" INTEGER NOT NULL DEFAULT 0,
    "uploadedById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PmDocImage_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PmFileEvent" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL DEFAULT '',
    "projectId" TEXT NOT NULL,
    "fileId" TEXT,
    "fileName" TEXT NOT NULL,
    "fileKind" TEXT NOT NULL DEFAULT 'FILE',
    "categoryName" TEXT,
    "type" TEXT NOT NULL,
    "actorId" TEXT NOT NULL,
    "note" TEXT,
    "data" JSONB,
    "at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PmFileEvent_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "PmDoc_companyId_idx" ON "PmDoc"("companyId");

-- CreateIndex
CREATE INDEX "PmDocRevision_companyId_idx" ON "PmDocRevision"("companyId");

-- CreateIndex
CREATE UNIQUE INDEX "PmDocRevision_fileId_number_key" ON "PmDocRevision"("fileId", "number");

-- CreateIndex
CREATE INDEX "PmDocSeen_companyId_idx" ON "PmDocSeen"("companyId");

-- CreateIndex
CREATE UNIQUE INDEX "PmDocSeen_fileId_userId_key" ON "PmDocSeen"("fileId", "userId");

-- CreateIndex
CREATE INDEX "PmDocComment_fileId_idx" ON "PmDocComment"("fileId");

-- CreateIndex
CREATE INDEX "PmDocComment_companyId_idx" ON "PmDocComment"("companyId");

-- CreateIndex
CREATE INDEX "PmDocImage_fileId_idx" ON "PmDocImage"("fileId");

-- CreateIndex
CREATE INDEX "PmDocImage_companyId_idx" ON "PmDocImage"("companyId");

-- CreateIndex
CREATE INDEX "PmFileEvent_projectId_at_idx" ON "PmFileEvent"("projectId", "at");

-- CreateIndex
CREATE INDEX "PmFileEvent_fileId_at_idx" ON "PmFileEvent"("fileId", "at");

-- CreateIndex
CREATE INDEX "PmFileEvent_actorId_at_idx" ON "PmFileEvent"("actorId", "at");

-- CreateIndex
CREATE INDEX "PmFileEvent_companyId_idx" ON "PmFileEvent"("companyId");

-- AddForeignKey
ALTER TABLE "PmFile" ADD CONSTRAINT "PmFile_assigneeId_fkey" FOREIGN KEY ("assigneeId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PmDoc" ADD CONSTRAINT "PmDoc_fileId_fkey" FOREIGN KEY ("fileId") REFERENCES "PmFile"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PmDoc" ADD CONSTRAINT "PmDoc_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PmDoc" ADD CONSTRAINT "PmDoc_editingById_fkey" FOREIGN KEY ("editingById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PmDoc" ADD CONSTRAINT "PmDoc_updatedById_fkey" FOREIGN KEY ("updatedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PmDocRevision" ADD CONSTRAINT "PmDocRevision_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PmDocRevision" ADD CONSTRAINT "PmDocRevision_fileId_fkey" FOREIGN KEY ("fileId") REFERENCES "PmFile"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PmDocRevision" ADD CONSTRAINT "PmDocRevision_authorId_fkey" FOREIGN KEY ("authorId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PmDocSeen" ADD CONSTRAINT "PmDocSeen_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PmDocSeen" ADD CONSTRAINT "PmDocSeen_fileId_fkey" FOREIGN KEY ("fileId") REFERENCES "PmFile"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PmDocSeen" ADD CONSTRAINT "PmDocSeen_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PmDocComment" ADD CONSTRAINT "PmDocComment_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PmDocComment" ADD CONSTRAINT "PmDocComment_fileId_fkey" FOREIGN KEY ("fileId") REFERENCES "PmFile"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PmDocComment" ADD CONSTRAINT "PmDocComment_parentId_fkey" FOREIGN KEY ("parentId") REFERENCES "PmDocComment"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PmDocComment" ADD CONSTRAINT "PmDocComment_authorId_fkey" FOREIGN KEY ("authorId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PmDocImage" ADD CONSTRAINT "PmDocImage_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PmDocImage" ADD CONSTRAINT "PmDocImage_fileId_fkey" FOREIGN KEY ("fileId") REFERENCES "PmFile"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PmDocImage" ADD CONSTRAINT "PmDocImage_uploadedById_fkey" FOREIGN KEY ("uploadedById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PmFileEvent" ADD CONSTRAINT "PmFileEvent_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PmFileEvent" ADD CONSTRAINT "PmFileEvent_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "PmProject"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PmFileEvent" ADD CONSTRAINT "PmFileEvent_fileId_fkey" FOREIGN KEY ("fileId") REFERENCES "PmFile"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PmFileEvent" ADD CONSTRAINT "PmFileEvent_actorId_fkey" FOREIGN KEY ("actorId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Company walls (see scripts/companyWallsSql.ts)
CREATE OR REPLACE FUNCTION "mq_wall_PmFile"() RETURNS trigger AS $$
DECLARE c TEXT;
BEGIN
  IF TG_OP = 'UPDATE' AND NEW."companyId" IS DISTINCT FROM OLD."companyId" THEN
    RAISE EXCEPTION 'metriq company wall: a PmFile row cannot move to another company' USING ERRCODE = 'P0420';
  END IF;
  IF NEW."companyId" IS NULL OR NEW."companyId" = '' THEN
    IF c IS NULL AND NEW."projectId" IS NOT NULL THEN SELECT "companyId" INTO c FROM "PmProject" WHERE "id" = NEW."projectId"; END IF;
    IF c IS NULL AND NEW."folderId" IS NOT NULL THEN SELECT "companyId" INTO c FROM "PmFolder" WHERE "id" = NEW."folderId"; END IF;
    IF c IS NULL AND NEW."uploadedById" IS NOT NULL THEN SELECT "companyId" INTO c FROM "User" WHERE "id" = NEW."uploadedById"; END IF;
    IF c IS NULL AND NEW."statusById" IS NOT NULL THEN SELECT "companyId" INTO c FROM "User" WHERE "id" = NEW."statusById"; END IF;
    IF c IS NULL AND NEW."approvedById" IS NOT NULL THEN SELECT "companyId" INTO c FROM "User" WHERE "id" = NEW."approvedById"; END IF;
    IF c IS NULL AND NEW."categoryId" IS NOT NULL THEN SELECT "companyId" INTO c FROM "PmFileCategory" WHERE "id" = NEW."categoryId"; END IF;
    IF c IS NULL AND NEW."assigneeId" IS NOT NULL THEN SELECT "companyId" INTO c FROM "User" WHERE "id" = NEW."assigneeId"; END IF;
    NEW."companyId" := COALESCE(c, 'company-1');
    c := NULL;
  END IF;
  IF NEW."projectId" IS NOT NULL AND (TG_OP = 'INSERT' OR NEW."projectId" IS DISTINCT FROM OLD."projectId") THEN
    SELECT "companyId" INTO c FROM "PmProject" WHERE "id" = NEW."projectId";
    IF c IS NOT NULL AND c <> NEW."companyId" THEN RAISE EXCEPTION 'metriq company wall: PmFile.projectId points at another company' USING ERRCODE = 'P0420'; END IF;
  END IF;
  IF NEW."folderId" IS NOT NULL AND (TG_OP = 'INSERT' OR NEW."folderId" IS DISTINCT FROM OLD."folderId") THEN
    SELECT "companyId" INTO c FROM "PmFolder" WHERE "id" = NEW."folderId";
    IF c IS NOT NULL AND c <> NEW."companyId" THEN RAISE EXCEPTION 'metriq company wall: PmFile.folderId points at another company' USING ERRCODE = 'P0420'; END IF;
  END IF;
  IF NEW."uploadedById" IS NOT NULL AND (TG_OP = 'INSERT' OR NEW."uploadedById" IS DISTINCT FROM OLD."uploadedById") THEN
    SELECT "companyId" INTO c FROM "User" WHERE "id" = NEW."uploadedById";
    IF c IS NOT NULL AND c <> NEW."companyId" THEN RAISE EXCEPTION 'metriq company wall: PmFile.uploadedById points at another company' USING ERRCODE = 'P0420'; END IF;
  END IF;
  IF NEW."statusById" IS NOT NULL AND (TG_OP = 'INSERT' OR NEW."statusById" IS DISTINCT FROM OLD."statusById") THEN
    SELECT "companyId" INTO c FROM "User" WHERE "id" = NEW."statusById";
    IF c IS NOT NULL AND c <> NEW."companyId" THEN RAISE EXCEPTION 'metriq company wall: PmFile.statusById points at another company' USING ERRCODE = 'P0420'; END IF;
  END IF;
  IF NEW."approvedById" IS NOT NULL AND (TG_OP = 'INSERT' OR NEW."approvedById" IS DISTINCT FROM OLD."approvedById") THEN
    SELECT "companyId" INTO c FROM "User" WHERE "id" = NEW."approvedById";
    IF c IS NOT NULL AND c <> NEW."companyId" THEN RAISE EXCEPTION 'metriq company wall: PmFile.approvedById points at another company' USING ERRCODE = 'P0420'; END IF;
  END IF;
  IF NEW."categoryId" IS NOT NULL AND (TG_OP = 'INSERT' OR NEW."categoryId" IS DISTINCT FROM OLD."categoryId") THEN
    SELECT "companyId" INTO c FROM "PmFileCategory" WHERE "id" = NEW."categoryId";
    IF c IS NOT NULL AND c <> NEW."companyId" THEN RAISE EXCEPTION 'metriq company wall: PmFile.categoryId points at another company' USING ERRCODE = 'P0420'; END IF;
  END IF;
  IF NEW."assigneeId" IS NOT NULL AND (TG_OP = 'INSERT' OR NEW."assigneeId" IS DISTINCT FROM OLD."assigneeId") THEN
    SELECT "companyId" INTO c FROM "User" WHERE "id" = NEW."assigneeId";
    IF c IS NOT NULL AND c <> NEW."companyId" THEN RAISE EXCEPTION 'metriq company wall: PmFile.assigneeId points at another company' USING ERRCODE = 'P0420'; END IF;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
DROP TRIGGER IF EXISTS "PmFile_company_wall" ON "PmFile";
CREATE TRIGGER "PmFile_company_wall" BEFORE INSERT OR UPDATE ON "PmFile" FOR EACH ROW EXECUTE FUNCTION "mq_wall_PmFile"();


CREATE OR REPLACE FUNCTION "mq_wall_PmFileCategory"() RETURNS trigger AS $$
DECLARE c TEXT;
BEGIN
  IF TG_OP = 'UPDATE' AND NEW."companyId" IS DISTINCT FROM OLD."companyId" THEN
    RAISE EXCEPTION 'metriq company wall: a PmFileCategory row cannot move to another company' USING ERRCODE = 'P0420';
  END IF;
  IF NEW."companyId" IS NULL OR NEW."companyId" = '' THEN
    IF c IS NULL AND NEW."projectId" IS NOT NULL THEN SELECT "companyId" INTO c FROM "PmProject" WHERE "id" = NEW."projectId"; END IF;
    IF c IS NULL AND NEW."createdById" IS NOT NULL THEN SELECT "companyId" INTO c FROM "User" WHERE "id" = NEW."createdById"; END IF;
    NEW."companyId" := COALESCE(c, 'company-1');
    c := NULL;
  END IF;
  IF NEW."projectId" IS NOT NULL AND (TG_OP = 'INSERT' OR NEW."projectId" IS DISTINCT FROM OLD."projectId") THEN
    SELECT "companyId" INTO c FROM "PmProject" WHERE "id" = NEW."projectId";
    IF c IS NOT NULL AND c <> NEW."companyId" THEN RAISE EXCEPTION 'metriq company wall: PmFileCategory.projectId points at another company' USING ERRCODE = 'P0420'; END IF;
  END IF;
  IF NEW."createdById" IS NOT NULL AND (TG_OP = 'INSERT' OR NEW."createdById" IS DISTINCT FROM OLD."createdById") THEN
    SELECT "companyId" INTO c FROM "User" WHERE "id" = NEW."createdById";
    IF c IS NOT NULL AND c <> NEW."companyId" THEN RAISE EXCEPTION 'metriq company wall: PmFileCategory.createdById points at another company' USING ERRCODE = 'P0420'; END IF;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
DROP TRIGGER IF EXISTS "PmFileCategory_company_wall" ON "PmFileCategory";
CREATE TRIGGER "PmFileCategory_company_wall" BEFORE INSERT OR UPDATE ON "PmFileCategory" FOR EACH ROW EXECUTE FUNCTION "mq_wall_PmFileCategory"();


CREATE OR REPLACE FUNCTION "mq_wall_PmDoc"() RETURNS trigger AS $$
DECLARE c TEXT;
BEGIN
  IF TG_OP = 'UPDATE' AND NEW."companyId" IS DISTINCT FROM OLD."companyId" THEN
    RAISE EXCEPTION 'metriq company wall: a PmDoc row cannot move to another company' USING ERRCODE = 'P0420';
  END IF;
  IF NEW."companyId" IS NULL OR NEW."companyId" = '' THEN
    IF c IS NULL AND NEW."fileId" IS NOT NULL THEN SELECT "companyId" INTO c FROM "PmFile" WHERE "id" = NEW."fileId"; END IF;
    IF c IS NULL AND NEW."editingById" IS NOT NULL THEN SELECT "companyId" INTO c FROM "User" WHERE "id" = NEW."editingById"; END IF;
    IF c IS NULL AND NEW."updatedById" IS NOT NULL THEN SELECT "companyId" INTO c FROM "User" WHERE "id" = NEW."updatedById"; END IF;
    NEW."companyId" := COALESCE(c, 'company-1');
    c := NULL;
  END IF;
  IF NEW."fileId" IS NOT NULL AND (TG_OP = 'INSERT' OR NEW."fileId" IS DISTINCT FROM OLD."fileId") THEN
    SELECT "companyId" INTO c FROM "PmFile" WHERE "id" = NEW."fileId";
    IF c IS NOT NULL AND c <> NEW."companyId" THEN RAISE EXCEPTION 'metriq company wall: PmDoc.fileId points at another company' USING ERRCODE = 'P0420'; END IF;
  END IF;
  IF NEW."editingById" IS NOT NULL AND (TG_OP = 'INSERT' OR NEW."editingById" IS DISTINCT FROM OLD."editingById") THEN
    SELECT "companyId" INTO c FROM "User" WHERE "id" = NEW."editingById";
    IF c IS NOT NULL AND c <> NEW."companyId" THEN RAISE EXCEPTION 'metriq company wall: PmDoc.editingById points at another company' USING ERRCODE = 'P0420'; END IF;
  END IF;
  IF NEW."updatedById" IS NOT NULL AND (TG_OP = 'INSERT' OR NEW."updatedById" IS DISTINCT FROM OLD."updatedById") THEN
    SELECT "companyId" INTO c FROM "User" WHERE "id" = NEW."updatedById";
    IF c IS NOT NULL AND c <> NEW."companyId" THEN RAISE EXCEPTION 'metriq company wall: PmDoc.updatedById points at another company' USING ERRCODE = 'P0420'; END IF;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
DROP TRIGGER IF EXISTS "PmDoc_company_wall" ON "PmDoc";
CREATE TRIGGER "PmDoc_company_wall" BEFORE INSERT OR UPDATE ON "PmDoc" FOR EACH ROW EXECUTE FUNCTION "mq_wall_PmDoc"();


CREATE OR REPLACE FUNCTION "mq_wall_PmDocRevision"() RETURNS trigger AS $$
DECLARE c TEXT;
BEGIN
  IF TG_OP = 'UPDATE' AND NEW."companyId" IS DISTINCT FROM OLD."companyId" THEN
    RAISE EXCEPTION 'metriq company wall: a PmDocRevision row cannot move to another company' USING ERRCODE = 'P0420';
  END IF;
  IF NEW."companyId" IS NULL OR NEW."companyId" = '' THEN
    IF c IS NULL AND NEW."fileId" IS NOT NULL THEN SELECT "companyId" INTO c FROM "PmFile" WHERE "id" = NEW."fileId"; END IF;
    IF c IS NULL AND NEW."authorId" IS NOT NULL THEN SELECT "companyId" INTO c FROM "User" WHERE "id" = NEW."authorId"; END IF;
    NEW."companyId" := COALESCE(c, 'company-1');
    c := NULL;
  END IF;
  IF NEW."fileId" IS NOT NULL AND (TG_OP = 'INSERT' OR NEW."fileId" IS DISTINCT FROM OLD."fileId") THEN
    SELECT "companyId" INTO c FROM "PmFile" WHERE "id" = NEW."fileId";
    IF c IS NOT NULL AND c <> NEW."companyId" THEN RAISE EXCEPTION 'metriq company wall: PmDocRevision.fileId points at another company' USING ERRCODE = 'P0420'; END IF;
  END IF;
  IF NEW."authorId" IS NOT NULL AND (TG_OP = 'INSERT' OR NEW."authorId" IS DISTINCT FROM OLD."authorId") THEN
    SELECT "companyId" INTO c FROM "User" WHERE "id" = NEW."authorId";
    IF c IS NOT NULL AND c <> NEW."companyId" THEN RAISE EXCEPTION 'metriq company wall: PmDocRevision.authorId points at another company' USING ERRCODE = 'P0420'; END IF;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
DROP TRIGGER IF EXISTS "PmDocRevision_company_wall" ON "PmDocRevision";
CREATE TRIGGER "PmDocRevision_company_wall" BEFORE INSERT OR UPDATE ON "PmDocRevision" FOR EACH ROW EXECUTE FUNCTION "mq_wall_PmDocRevision"();


CREATE OR REPLACE FUNCTION "mq_wall_PmDocSeen"() RETURNS trigger AS $$
DECLARE c TEXT;
BEGIN
  IF TG_OP = 'UPDATE' AND NEW."companyId" IS DISTINCT FROM OLD."companyId" THEN
    RAISE EXCEPTION 'metriq company wall: a PmDocSeen row cannot move to another company' USING ERRCODE = 'P0420';
  END IF;
  IF NEW."companyId" IS NULL OR NEW."companyId" = '' THEN
    IF c IS NULL AND NEW."fileId" IS NOT NULL THEN SELECT "companyId" INTO c FROM "PmFile" WHERE "id" = NEW."fileId"; END IF;
    IF c IS NULL AND NEW."userId" IS NOT NULL THEN SELECT "companyId" INTO c FROM "User" WHERE "id" = NEW."userId"; END IF;
    NEW."companyId" := COALESCE(c, 'company-1');
    c := NULL;
  END IF;
  IF NEW."fileId" IS NOT NULL AND (TG_OP = 'INSERT' OR NEW."fileId" IS DISTINCT FROM OLD."fileId") THEN
    SELECT "companyId" INTO c FROM "PmFile" WHERE "id" = NEW."fileId";
    IF c IS NOT NULL AND c <> NEW."companyId" THEN RAISE EXCEPTION 'metriq company wall: PmDocSeen.fileId points at another company' USING ERRCODE = 'P0420'; END IF;
  END IF;
  IF NEW."userId" IS NOT NULL AND (TG_OP = 'INSERT' OR NEW."userId" IS DISTINCT FROM OLD."userId") THEN
    SELECT "companyId" INTO c FROM "User" WHERE "id" = NEW."userId";
    IF c IS NOT NULL AND c <> NEW."companyId" THEN RAISE EXCEPTION 'metriq company wall: PmDocSeen.userId points at another company' USING ERRCODE = 'P0420'; END IF;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
DROP TRIGGER IF EXISTS "PmDocSeen_company_wall" ON "PmDocSeen";
CREATE TRIGGER "PmDocSeen_company_wall" BEFORE INSERT OR UPDATE ON "PmDocSeen" FOR EACH ROW EXECUTE FUNCTION "mq_wall_PmDocSeen"();


CREATE OR REPLACE FUNCTION "mq_wall_PmDocComment"() RETURNS trigger AS $$
DECLARE c TEXT;
BEGIN
  IF TG_OP = 'UPDATE' AND NEW."companyId" IS DISTINCT FROM OLD."companyId" THEN
    RAISE EXCEPTION 'metriq company wall: a PmDocComment row cannot move to another company' USING ERRCODE = 'P0420';
  END IF;
  IF NEW."companyId" IS NULL OR NEW."companyId" = '' THEN
    IF c IS NULL AND NEW."fileId" IS NOT NULL THEN SELECT "companyId" INTO c FROM "PmFile" WHERE "id" = NEW."fileId"; END IF;
    IF c IS NULL AND NEW."parentId" IS NOT NULL THEN SELECT "companyId" INTO c FROM "PmDocComment" WHERE "id" = NEW."parentId"; END IF;
    IF c IS NULL AND NEW."authorId" IS NOT NULL THEN SELECT "companyId" INTO c FROM "User" WHERE "id" = NEW."authorId"; END IF;
    NEW."companyId" := COALESCE(c, 'company-1');
    c := NULL;
  END IF;
  IF NEW."fileId" IS NOT NULL AND (TG_OP = 'INSERT' OR NEW."fileId" IS DISTINCT FROM OLD."fileId") THEN
    SELECT "companyId" INTO c FROM "PmFile" WHERE "id" = NEW."fileId";
    IF c IS NOT NULL AND c <> NEW."companyId" THEN RAISE EXCEPTION 'metriq company wall: PmDocComment.fileId points at another company' USING ERRCODE = 'P0420'; END IF;
  END IF;
  IF NEW."parentId" IS NOT NULL AND (TG_OP = 'INSERT' OR NEW."parentId" IS DISTINCT FROM OLD."parentId") THEN
    SELECT "companyId" INTO c FROM "PmDocComment" WHERE "id" = NEW."parentId";
    IF c IS NOT NULL AND c <> NEW."companyId" THEN RAISE EXCEPTION 'metriq company wall: PmDocComment.parentId points at another company' USING ERRCODE = 'P0420'; END IF;
  END IF;
  IF NEW."authorId" IS NOT NULL AND (TG_OP = 'INSERT' OR NEW."authorId" IS DISTINCT FROM OLD."authorId") THEN
    SELECT "companyId" INTO c FROM "User" WHERE "id" = NEW."authorId";
    IF c IS NOT NULL AND c <> NEW."companyId" THEN RAISE EXCEPTION 'metriq company wall: PmDocComment.authorId points at another company' USING ERRCODE = 'P0420'; END IF;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
DROP TRIGGER IF EXISTS "PmDocComment_company_wall" ON "PmDocComment";
CREATE TRIGGER "PmDocComment_company_wall" BEFORE INSERT OR UPDATE ON "PmDocComment" FOR EACH ROW EXECUTE FUNCTION "mq_wall_PmDocComment"();


CREATE OR REPLACE FUNCTION "mq_wall_PmDocImage"() RETURNS trigger AS $$
DECLARE c TEXT;
BEGIN
  IF TG_OP = 'UPDATE' AND NEW."companyId" IS DISTINCT FROM OLD."companyId" THEN
    RAISE EXCEPTION 'metriq company wall: a PmDocImage row cannot move to another company' USING ERRCODE = 'P0420';
  END IF;
  IF NEW."companyId" IS NULL OR NEW."companyId" = '' THEN
    IF c IS NULL AND NEW."fileId" IS NOT NULL THEN SELECT "companyId" INTO c FROM "PmFile" WHERE "id" = NEW."fileId"; END IF;
    IF c IS NULL AND NEW."uploadedById" IS NOT NULL THEN SELECT "companyId" INTO c FROM "User" WHERE "id" = NEW."uploadedById"; END IF;
    NEW."companyId" := COALESCE(c, 'company-1');
    c := NULL;
  END IF;
  IF NEW."fileId" IS NOT NULL AND (TG_OP = 'INSERT' OR NEW."fileId" IS DISTINCT FROM OLD."fileId") THEN
    SELECT "companyId" INTO c FROM "PmFile" WHERE "id" = NEW."fileId";
    IF c IS NOT NULL AND c <> NEW."companyId" THEN RAISE EXCEPTION 'metriq company wall: PmDocImage.fileId points at another company' USING ERRCODE = 'P0420'; END IF;
  END IF;
  IF NEW."uploadedById" IS NOT NULL AND (TG_OP = 'INSERT' OR NEW."uploadedById" IS DISTINCT FROM OLD."uploadedById") THEN
    SELECT "companyId" INTO c FROM "User" WHERE "id" = NEW."uploadedById";
    IF c IS NOT NULL AND c <> NEW."companyId" THEN RAISE EXCEPTION 'metriq company wall: PmDocImage.uploadedById points at another company' USING ERRCODE = 'P0420'; END IF;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
DROP TRIGGER IF EXISTS "PmDocImage_company_wall" ON "PmDocImage";
CREATE TRIGGER "PmDocImage_company_wall" BEFORE INSERT OR UPDATE ON "PmDocImage" FOR EACH ROW EXECUTE FUNCTION "mq_wall_PmDocImage"();


CREATE OR REPLACE FUNCTION "mq_wall_PmFileEvent"() RETURNS trigger AS $$
DECLARE c TEXT;
BEGIN
  IF TG_OP = 'UPDATE' AND NEW."companyId" IS DISTINCT FROM OLD."companyId" THEN
    RAISE EXCEPTION 'metriq company wall: a PmFileEvent row cannot move to another company' USING ERRCODE = 'P0420';
  END IF;
  IF NEW."companyId" IS NULL OR NEW."companyId" = '' THEN
    IF c IS NULL AND NEW."projectId" IS NOT NULL THEN SELECT "companyId" INTO c FROM "PmProject" WHERE "id" = NEW."projectId"; END IF;
    IF c IS NULL AND NEW."fileId" IS NOT NULL THEN SELECT "companyId" INTO c FROM "PmFile" WHERE "id" = NEW."fileId"; END IF;
    IF c IS NULL AND NEW."actorId" IS NOT NULL THEN SELECT "companyId" INTO c FROM "User" WHERE "id" = NEW."actorId"; END IF;
    NEW."companyId" := COALESCE(c, 'company-1');
    c := NULL;
  END IF;
  IF NEW."projectId" IS NOT NULL AND (TG_OP = 'INSERT' OR NEW."projectId" IS DISTINCT FROM OLD."projectId") THEN
    SELECT "companyId" INTO c FROM "PmProject" WHERE "id" = NEW."projectId";
    IF c IS NOT NULL AND c <> NEW."companyId" THEN RAISE EXCEPTION 'metriq company wall: PmFileEvent.projectId points at another company' USING ERRCODE = 'P0420'; END IF;
  END IF;
  IF NEW."fileId" IS NOT NULL AND (TG_OP = 'INSERT' OR NEW."fileId" IS DISTINCT FROM OLD."fileId") THEN
    SELECT "companyId" INTO c FROM "PmFile" WHERE "id" = NEW."fileId";
    IF c IS NOT NULL AND c <> NEW."companyId" THEN RAISE EXCEPTION 'metriq company wall: PmFileEvent.fileId points at another company' USING ERRCODE = 'P0420'; END IF;
  END IF;
  IF NEW."actorId" IS NOT NULL AND (TG_OP = 'INSERT' OR NEW."actorId" IS DISTINCT FROM OLD."actorId") THEN
    SELECT "companyId" INTO c FROM "User" WHERE "id" = NEW."actorId";
    IF c IS NOT NULL AND c <> NEW."companyId" THEN RAISE EXCEPTION 'metriq company wall: PmFileEvent.actorId points at another company' USING ERRCODE = 'P0420'; END IF;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
DROP TRIGGER IF EXISTS "PmFileEvent_company_wall" ON "PmFileEvent";
CREATE TRIGGER "PmFileEvent_company_wall" BEFORE INSERT OR UPDATE ON "PmFileEvent" FOR EACH ROW EXECUTE FUNCTION "mq_wall_PmFileEvent"();

