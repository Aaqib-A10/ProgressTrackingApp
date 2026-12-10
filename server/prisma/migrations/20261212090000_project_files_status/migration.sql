-- AlterTable
ALTER TABLE "PmFile" ADD COLUMN     "approvedAt" TIMESTAMP(3),
ADD COLUMN     "approvedById" TEXT,
ADD COLUMN     "categoryId" TEXT,
ADD COLUMN     "status" TEXT,
ADD COLUMN     "statusAt" TIMESTAMP(3),
ADD COLUMN     "statusById" TEXT;

-- CreateTable
CREATE TABLE "PmFileCategory" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL DEFAULT '',
    "projectId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "color" TEXT NOT NULL DEFAULT 'slate',
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PmFileCategory_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "PmFileCategory_companyId_idx" ON "PmFileCategory"("companyId");

-- CreateIndex
CREATE UNIQUE INDEX "PmFileCategory_projectId_name_key" ON "PmFileCategory"("projectId", "name");

-- CreateIndex
CREATE INDEX "PmFile_projectId_categoryId_idx" ON "PmFile"("projectId", "categoryId");

-- AddForeignKey
ALTER TABLE "PmFile" ADD CONSTRAINT "PmFile_statusById_fkey" FOREIGN KEY ("statusById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PmFile" ADD CONSTRAINT "PmFile_approvedById_fkey" FOREIGN KEY ("approvedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PmFile" ADD CONSTRAINT "PmFile_categoryId_fkey" FOREIGN KEY ("categoryId") REFERENCES "PmFileCategory"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PmFileCategory" ADD CONSTRAINT "PmFileCategory_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PmFileCategory" ADD CONSTRAINT "PmFileCategory_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "PmProject"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PmFileCategory" ADD CONSTRAINT "PmFileCategory_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- The company walls of PmFile (now also its category, status setter and approver) and PmFileCategory (src/scripts/companyWallsSql.ts).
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
