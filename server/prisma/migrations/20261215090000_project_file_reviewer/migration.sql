-- AlterTable
ALTER TABLE "PmFile" ADD COLUMN     "reviewerId" TEXT;

-- AddForeignKey
ALTER TABLE "PmFile" ADD CONSTRAINT "PmFile_reviewerId_fkey" FOREIGN KEY ("reviewerId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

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
    IF c IS NULL AND NEW."reviewerId" IS NOT NULL THEN SELECT "companyId" INTO c FROM "User" WHERE "id" = NEW."reviewerId"; END IF;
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
  IF NEW."reviewerId" IS NOT NULL AND (TG_OP = 'INSERT' OR NEW."reviewerId" IS DISTINCT FROM OLD."reviewerId") THEN
    SELECT "companyId" INTO c FROM "User" WHERE "id" = NEW."reviewerId";
    IF c IS NOT NULL AND c <> NEW."companyId" THEN RAISE EXCEPTION 'metriq company wall: PmFile.reviewerId points at another company' USING ERRCODE = 'P0420'; END IF;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
DROP TRIGGER IF EXISTS "PmFile_company_wall" ON "PmFile";
CREATE TRIGGER "PmFile_company_wall" BEFORE INSERT OR UPDATE ON "PmFile" FOR EACH ROW EXECUTE FUNCTION "mq_wall_PmFile"();

