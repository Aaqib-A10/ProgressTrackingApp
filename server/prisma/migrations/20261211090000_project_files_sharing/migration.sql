-- Project Files, stages 2 to 4 (11 Dec 2026): locked folders, sharing with colleagues, earlier versions,
-- links for people outside the company (switch project-files-links, off by default), and the words inside PDFs.

-- AlterEnum
ALTER TYPE "NotificationType" ADD VALUE 'FILE_SHARED';

-- AlterTable
ALTER TABLE "PmFolder" ADD COLUMN     "locked" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "PmFile" ADD COLUMN     "textAt" TIMESTAMP(3),
ADD COLUMN     "textContent" TEXT,
ADD COLUMN     "version" INTEGER NOT NULL DEFAULT 1,
ADD COLUMN     "versionAt" TIMESTAMP(3),
ADD COLUMN     "versionById" TEXT;

-- CreateTable
CREATE TABLE "PmFolderAccess" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL DEFAULT '',
    "folderId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PmFolderAccess_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PmFileShare" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL DEFAULT '',
    "projectId" TEXT NOT NULL,
    "fileId" TEXT,
    "folderId" TEXT,
    "userId" TEXT NOT NULL,
    "sharedById" TEXT NOT NULL,
    "canEdit" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PmFileShare_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PmFileVersion" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL DEFAULT '',
    "fileId" TEXT NOT NULL,
    "number" INTEGER NOT NULL,
    "name" TEXT NOT NULL,
    "storedName" TEXT NOT NULL,
    "mimeType" TEXT,
    "size" INTEGER NOT NULL DEFAULT 0,
    "uploadedById" TEXT NOT NULL,
    "uploadedAt" TIMESTAMP(3) NOT NULL,
    "replacedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PmFileVersion_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PmFileLink" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL DEFAULT '',
    "projectId" TEXT NOT NULL,
    "fileId" TEXT,
    "folderId" TEXT,
    "token" TEXT NOT NULL,
    "passwordHash" TEXT,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "revokedAt" TIMESTAMP(3),
    "createdById" TEXT NOT NULL,
    "views" INTEGER NOT NULL DEFAULT 0,
    "downloads" INTEGER NOT NULL DEFAULT 0,
    "lastUsedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PmFileLink_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "PmFolderAccess_userId_idx" ON "PmFolderAccess"("userId");

-- CreateIndex
CREATE INDEX "PmFolderAccess_companyId_idx" ON "PmFolderAccess"("companyId");

-- CreateIndex
CREATE UNIQUE INDEX "PmFolderAccess_folderId_userId_key" ON "PmFolderAccess"("folderId", "userId");

-- CreateIndex
CREATE INDEX "PmFileShare_userId_idx" ON "PmFileShare"("userId");

-- CreateIndex
CREATE INDEX "PmFileShare_projectId_idx" ON "PmFileShare"("projectId");

-- CreateIndex
CREATE INDEX "PmFileShare_companyId_idx" ON "PmFileShare"("companyId");

-- CreateIndex
CREATE UNIQUE INDEX "PmFileShare_fileId_userId_key" ON "PmFileShare"("fileId", "userId");

-- CreateIndex
CREATE UNIQUE INDEX "PmFileShare_folderId_userId_key" ON "PmFileShare"("folderId", "userId");

-- CreateIndex
CREATE INDEX "PmFileVersion_companyId_idx" ON "PmFileVersion"("companyId");

-- CreateIndex
CREATE UNIQUE INDEX "PmFileVersion_fileId_number_key" ON "PmFileVersion"("fileId", "number");

-- CreateIndex
CREATE UNIQUE INDEX "PmFileLink_token_key" ON "PmFileLink"("token");

-- CreateIndex
CREATE INDEX "PmFileLink_projectId_idx" ON "PmFileLink"("projectId");

-- CreateIndex
CREATE INDEX "PmFileLink_fileId_idx" ON "PmFileLink"("fileId");

-- CreateIndex
CREATE INDEX "PmFileLink_folderId_idx" ON "PmFileLink"("folderId");

-- CreateIndex
CREATE INDEX "PmFileLink_companyId_idx" ON "PmFileLink"("companyId");

-- AddForeignKey
ALTER TABLE "PmFolderAccess" ADD CONSTRAINT "PmFolderAccess_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PmFolderAccess" ADD CONSTRAINT "PmFolderAccess_folderId_fkey" FOREIGN KEY ("folderId") REFERENCES "PmFolder"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PmFolderAccess" ADD CONSTRAINT "PmFolderAccess_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PmFileShare" ADD CONSTRAINT "PmFileShare_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PmFileShare" ADD CONSTRAINT "PmFileShare_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "PmProject"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PmFileShare" ADD CONSTRAINT "PmFileShare_fileId_fkey" FOREIGN KEY ("fileId") REFERENCES "PmFile"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PmFileShare" ADD CONSTRAINT "PmFileShare_folderId_fkey" FOREIGN KEY ("folderId") REFERENCES "PmFolder"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PmFileShare" ADD CONSTRAINT "PmFileShare_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PmFileShare" ADD CONSTRAINT "PmFileShare_sharedById_fkey" FOREIGN KEY ("sharedById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PmFileVersion" ADD CONSTRAINT "PmFileVersion_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PmFileVersion" ADD CONSTRAINT "PmFileVersion_fileId_fkey" FOREIGN KEY ("fileId") REFERENCES "PmFile"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PmFileVersion" ADD CONSTRAINT "PmFileVersion_uploadedById_fkey" FOREIGN KEY ("uploadedById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PmFileLink" ADD CONSTRAINT "PmFileLink_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PmFileLink" ADD CONSTRAINT "PmFileLink_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "PmProject"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PmFileLink" ADD CONSTRAINT "PmFileLink_fileId_fkey" FOREIGN KEY ("fileId") REFERENCES "PmFile"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PmFileLink" ADD CONSTRAINT "PmFileLink_folderId_fkey" FOREIGN KEY ("folderId") REFERENCES "PmFolder"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PmFileLink" ADD CONSTRAINT "PmFileLink_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- The company wall on each new table (src/scripts/companyWallsSql.ts).
CREATE OR REPLACE FUNCTION "mq_wall_PmFolderAccess"() RETURNS trigger AS $$
DECLARE c TEXT;
BEGIN
  IF TG_OP = 'UPDATE' AND NEW."companyId" IS DISTINCT FROM OLD."companyId" THEN
    RAISE EXCEPTION 'metriq company wall: a PmFolderAccess row cannot move to another company' USING ERRCODE = 'P0420';
  END IF;
  IF NEW."companyId" IS NULL OR NEW."companyId" = '' THEN
    IF c IS NULL AND NEW."folderId" IS NOT NULL THEN SELECT "companyId" INTO c FROM "PmFolder" WHERE "id" = NEW."folderId"; END IF;
    IF c IS NULL AND NEW."userId" IS NOT NULL THEN SELECT "companyId" INTO c FROM "User" WHERE "id" = NEW."userId"; END IF;
    NEW."companyId" := COALESCE(c, 'company-1');
    c := NULL;
  END IF;
  IF NEW."folderId" IS NOT NULL AND (TG_OP = 'INSERT' OR NEW."folderId" IS DISTINCT FROM OLD."folderId") THEN
    SELECT "companyId" INTO c FROM "PmFolder" WHERE "id" = NEW."folderId";
    IF c IS NOT NULL AND c <> NEW."companyId" THEN RAISE EXCEPTION 'metriq company wall: PmFolderAccess.folderId points at another company' USING ERRCODE = 'P0420'; END IF;
  END IF;
  IF NEW."userId" IS NOT NULL AND (TG_OP = 'INSERT' OR NEW."userId" IS DISTINCT FROM OLD."userId") THEN
    SELECT "companyId" INTO c FROM "User" WHERE "id" = NEW."userId";
    IF c IS NOT NULL AND c <> NEW."companyId" THEN RAISE EXCEPTION 'metriq company wall: PmFolderAccess.userId points at another company' USING ERRCODE = 'P0420'; END IF;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
DROP TRIGGER IF EXISTS "PmFolderAccess_company_wall" ON "PmFolderAccess";
CREATE TRIGGER "PmFolderAccess_company_wall" BEFORE INSERT OR UPDATE ON "PmFolderAccess" FOR EACH ROW EXECUTE FUNCTION "mq_wall_PmFolderAccess"();

CREATE OR REPLACE FUNCTION "mq_wall_PmFileShare"() RETURNS trigger AS $$
DECLARE c TEXT;
BEGIN
  IF TG_OP = 'UPDATE' AND NEW."companyId" IS DISTINCT FROM OLD."companyId" THEN
    RAISE EXCEPTION 'metriq company wall: a PmFileShare row cannot move to another company' USING ERRCODE = 'P0420';
  END IF;
  IF NEW."companyId" IS NULL OR NEW."companyId" = '' THEN
    IF c IS NULL AND NEW."projectId" IS NOT NULL THEN SELECT "companyId" INTO c FROM "PmProject" WHERE "id" = NEW."projectId"; END IF;
    IF c IS NULL AND NEW."fileId" IS NOT NULL THEN SELECT "companyId" INTO c FROM "PmFile" WHERE "id" = NEW."fileId"; END IF;
    IF c IS NULL AND NEW."folderId" IS NOT NULL THEN SELECT "companyId" INTO c FROM "PmFolder" WHERE "id" = NEW."folderId"; END IF;
    IF c IS NULL AND NEW."userId" IS NOT NULL THEN SELECT "companyId" INTO c FROM "User" WHERE "id" = NEW."userId"; END IF;
    IF c IS NULL AND NEW."sharedById" IS NOT NULL THEN SELECT "companyId" INTO c FROM "User" WHERE "id" = NEW."sharedById"; END IF;
    NEW."companyId" := COALESCE(c, 'company-1');
    c := NULL;
  END IF;
  IF NEW."projectId" IS NOT NULL AND (TG_OP = 'INSERT' OR NEW."projectId" IS DISTINCT FROM OLD."projectId") THEN
    SELECT "companyId" INTO c FROM "PmProject" WHERE "id" = NEW."projectId";
    IF c IS NOT NULL AND c <> NEW."companyId" THEN RAISE EXCEPTION 'metriq company wall: PmFileShare.projectId points at another company' USING ERRCODE = 'P0420'; END IF;
  END IF;
  IF NEW."fileId" IS NOT NULL AND (TG_OP = 'INSERT' OR NEW."fileId" IS DISTINCT FROM OLD."fileId") THEN
    SELECT "companyId" INTO c FROM "PmFile" WHERE "id" = NEW."fileId";
    IF c IS NOT NULL AND c <> NEW."companyId" THEN RAISE EXCEPTION 'metriq company wall: PmFileShare.fileId points at another company' USING ERRCODE = 'P0420'; END IF;
  END IF;
  IF NEW."folderId" IS NOT NULL AND (TG_OP = 'INSERT' OR NEW."folderId" IS DISTINCT FROM OLD."folderId") THEN
    SELECT "companyId" INTO c FROM "PmFolder" WHERE "id" = NEW."folderId";
    IF c IS NOT NULL AND c <> NEW."companyId" THEN RAISE EXCEPTION 'metriq company wall: PmFileShare.folderId points at another company' USING ERRCODE = 'P0420'; END IF;
  END IF;
  IF NEW."userId" IS NOT NULL AND (TG_OP = 'INSERT' OR NEW."userId" IS DISTINCT FROM OLD."userId") THEN
    SELECT "companyId" INTO c FROM "User" WHERE "id" = NEW."userId";
    IF c IS NOT NULL AND c <> NEW."companyId" THEN RAISE EXCEPTION 'metriq company wall: PmFileShare.userId points at another company' USING ERRCODE = 'P0420'; END IF;
  END IF;
  IF NEW."sharedById" IS NOT NULL AND (TG_OP = 'INSERT' OR NEW."sharedById" IS DISTINCT FROM OLD."sharedById") THEN
    SELECT "companyId" INTO c FROM "User" WHERE "id" = NEW."sharedById";
    IF c IS NOT NULL AND c <> NEW."companyId" THEN RAISE EXCEPTION 'metriq company wall: PmFileShare.sharedById points at another company' USING ERRCODE = 'P0420'; END IF;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
DROP TRIGGER IF EXISTS "PmFileShare_company_wall" ON "PmFileShare";
CREATE TRIGGER "PmFileShare_company_wall" BEFORE INSERT OR UPDATE ON "PmFileShare" FOR EACH ROW EXECUTE FUNCTION "mq_wall_PmFileShare"();

CREATE OR REPLACE FUNCTION "mq_wall_PmFileVersion"() RETURNS trigger AS $$
DECLARE c TEXT;
BEGIN
  IF TG_OP = 'UPDATE' AND NEW."companyId" IS DISTINCT FROM OLD."companyId" THEN
    RAISE EXCEPTION 'metriq company wall: a PmFileVersion row cannot move to another company' USING ERRCODE = 'P0420';
  END IF;
  IF NEW."companyId" IS NULL OR NEW."companyId" = '' THEN
    IF c IS NULL AND NEW."fileId" IS NOT NULL THEN SELECT "companyId" INTO c FROM "PmFile" WHERE "id" = NEW."fileId"; END IF;
    IF c IS NULL AND NEW."uploadedById" IS NOT NULL THEN SELECT "companyId" INTO c FROM "User" WHERE "id" = NEW."uploadedById"; END IF;
    NEW."companyId" := COALESCE(c, 'company-1');
    c := NULL;
  END IF;
  IF NEW."fileId" IS NOT NULL AND (TG_OP = 'INSERT' OR NEW."fileId" IS DISTINCT FROM OLD."fileId") THEN
    SELECT "companyId" INTO c FROM "PmFile" WHERE "id" = NEW."fileId";
    IF c IS NOT NULL AND c <> NEW."companyId" THEN RAISE EXCEPTION 'metriq company wall: PmFileVersion.fileId points at another company' USING ERRCODE = 'P0420'; END IF;
  END IF;
  IF NEW."uploadedById" IS NOT NULL AND (TG_OP = 'INSERT' OR NEW."uploadedById" IS DISTINCT FROM OLD."uploadedById") THEN
    SELECT "companyId" INTO c FROM "User" WHERE "id" = NEW."uploadedById";
    IF c IS NOT NULL AND c <> NEW."companyId" THEN RAISE EXCEPTION 'metriq company wall: PmFileVersion.uploadedById points at another company' USING ERRCODE = 'P0420'; END IF;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
DROP TRIGGER IF EXISTS "PmFileVersion_company_wall" ON "PmFileVersion";
CREATE TRIGGER "PmFileVersion_company_wall" BEFORE INSERT OR UPDATE ON "PmFileVersion" FOR EACH ROW EXECUTE FUNCTION "mq_wall_PmFileVersion"();

CREATE OR REPLACE FUNCTION "mq_wall_PmFileLink"() RETURNS trigger AS $$
DECLARE c TEXT;
BEGIN
  IF TG_OP = 'UPDATE' AND NEW."companyId" IS DISTINCT FROM OLD."companyId" THEN
    RAISE EXCEPTION 'metriq company wall: a PmFileLink row cannot move to another company' USING ERRCODE = 'P0420';
  END IF;
  IF NEW."companyId" IS NULL OR NEW."companyId" = '' THEN
    IF c IS NULL AND NEW."projectId" IS NOT NULL THEN SELECT "companyId" INTO c FROM "PmProject" WHERE "id" = NEW."projectId"; END IF;
    IF c IS NULL AND NEW."fileId" IS NOT NULL THEN SELECT "companyId" INTO c FROM "PmFile" WHERE "id" = NEW."fileId"; END IF;
    IF c IS NULL AND NEW."folderId" IS NOT NULL THEN SELECT "companyId" INTO c FROM "PmFolder" WHERE "id" = NEW."folderId"; END IF;
    IF c IS NULL AND NEW."createdById" IS NOT NULL THEN SELECT "companyId" INTO c FROM "User" WHERE "id" = NEW."createdById"; END IF;
    NEW."companyId" := COALESCE(c, 'company-1');
    c := NULL;
  END IF;
  IF NEW."projectId" IS NOT NULL AND (TG_OP = 'INSERT' OR NEW."projectId" IS DISTINCT FROM OLD."projectId") THEN
    SELECT "companyId" INTO c FROM "PmProject" WHERE "id" = NEW."projectId";
    IF c IS NOT NULL AND c <> NEW."companyId" THEN RAISE EXCEPTION 'metriq company wall: PmFileLink.projectId points at another company' USING ERRCODE = 'P0420'; END IF;
  END IF;
  IF NEW."fileId" IS NOT NULL AND (TG_OP = 'INSERT' OR NEW."fileId" IS DISTINCT FROM OLD."fileId") THEN
    SELECT "companyId" INTO c FROM "PmFile" WHERE "id" = NEW."fileId";
    IF c IS NOT NULL AND c <> NEW."companyId" THEN RAISE EXCEPTION 'metriq company wall: PmFileLink.fileId points at another company' USING ERRCODE = 'P0420'; END IF;
  END IF;
  IF NEW."folderId" IS NOT NULL AND (TG_OP = 'INSERT' OR NEW."folderId" IS DISTINCT FROM OLD."folderId") THEN
    SELECT "companyId" INTO c FROM "PmFolder" WHERE "id" = NEW."folderId";
    IF c IS NOT NULL AND c <> NEW."companyId" THEN RAISE EXCEPTION 'metriq company wall: PmFileLink.folderId points at another company' USING ERRCODE = 'P0420'; END IF;
  END IF;
  IF NEW."createdById" IS NOT NULL AND (TG_OP = 'INSERT' OR NEW."createdById" IS DISTINCT FROM OLD."createdById") THEN
    SELECT "companyId" INTO c FROM "User" WHERE "id" = NEW."createdById";
    IF c IS NOT NULL AND c <> NEW."companyId" THEN RAISE EXCEPTION 'metriq company wall: PmFileLink.createdById points at another company' USING ERRCODE = 'P0420'; END IF;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
DROP TRIGGER IF EXISTS "PmFileLink_company_wall" ON "PmFileLink";
CREATE TRIGGER "PmFileLink_company_wall" BEFORE INSERT OR UPDATE ON "PmFileLink" FOR EACH ROW EXECUTE FUNCTION "mq_wall_PmFileLink"();

