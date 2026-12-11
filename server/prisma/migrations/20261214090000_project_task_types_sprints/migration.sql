-- AlterTable
ALTER TABLE "PmProject" ADD COLUMN     "agile" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "PmTask" ADD COLUMN     "acceptance" TEXT,
ADD COLUMN     "parentId" TEXT,
ADD COLUMN     "points" DOUBLE PRECISION,
ADD COLUMN     "sprintId" TEXT,
ADD COLUMN     "type" TEXT NOT NULL DEFAULT 'TASK';

-- CreateTable
CREATE TABLE "PmSprint" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL DEFAULT '',
    "projectId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "goal" TEXT,
    "startAt" TIMESTAMP(3),
    "endAt" TIMESTAMP(3),
    "state" TEXT NOT NULL DEFAULT 'PLANNED',
    "startedAt" TIMESTAMP(3),
    "completedAt" TIMESTAMP(3),
    "summary" JSONB,
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "PmSprint_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "PmSprint_projectId_state_idx" ON "PmSprint"("projectId", "state");

-- CreateIndex
CREATE INDEX "PmSprint_companyId_idx" ON "PmSprint"("companyId");

-- CreateIndex
CREATE INDEX "PmTask_parentId_idx" ON "PmTask"("parentId");

-- CreateIndex
CREATE INDEX "PmTask_sprintId_idx" ON "PmTask"("sprintId");

-- AddForeignKey
ALTER TABLE "PmTask" ADD CONSTRAINT "PmTask_parentId_fkey" FOREIGN KEY ("parentId") REFERENCES "PmTask"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PmTask" ADD CONSTRAINT "PmTask_sprintId_fkey" FOREIGN KEY ("sprintId") REFERENCES "PmSprint"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PmSprint" ADD CONSTRAINT "PmSprint_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PmSprint" ADD CONSTRAINT "PmSprint_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "PmProject"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PmSprint" ADD CONSTRAINT "PmSprint_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Company walls (see scripts/companyWallsSql.ts)
CREATE OR REPLACE FUNCTION "mq_wall_PmTask"() RETURNS trigger AS $$
DECLARE c TEXT;
BEGIN
  IF TG_OP = 'UPDATE' AND NEW."companyId" IS DISTINCT FROM OLD."companyId" THEN
    RAISE EXCEPTION 'metriq company wall: a PmTask row cannot move to another company' USING ERRCODE = 'P0420';
  END IF;
  IF NEW."companyId" IS NULL OR NEW."companyId" = '' THEN
    IF c IS NULL AND NEW."projectId" IS NOT NULL THEN SELECT "companyId" INTO c FROM "PmProject" WHERE "id" = NEW."projectId"; END IF;
    IF c IS NULL AND NEW."columnId" IS NOT NULL THEN SELECT "companyId" INTO c FROM "PmColumn" WHERE "id" = NEW."columnId"; END IF;
    IF c IS NULL AND NEW."createdById" IS NOT NULL THEN SELECT "companyId" INTO c FROM "User" WHERE "id" = NEW."createdById"; END IF;
    IF c IS NULL AND NEW."parentId" IS NOT NULL THEN SELECT "companyId" INTO c FROM "PmTask" WHERE "id" = NEW."parentId"; END IF;
    IF c IS NULL AND NEW."sprintId" IS NOT NULL THEN SELECT "companyId" INTO c FROM "PmSprint" WHERE "id" = NEW."sprintId"; END IF;
    NEW."companyId" := COALESCE(c, 'company-1');
    c := NULL;
  END IF;
  IF NEW."projectId" IS NOT NULL AND (TG_OP = 'INSERT' OR NEW."projectId" IS DISTINCT FROM OLD."projectId") THEN
    SELECT "companyId" INTO c FROM "PmProject" WHERE "id" = NEW."projectId";
    IF c IS NOT NULL AND c <> NEW."companyId" THEN RAISE EXCEPTION 'metriq company wall: PmTask.projectId points at another company' USING ERRCODE = 'P0420'; END IF;
  END IF;
  IF NEW."columnId" IS NOT NULL AND (TG_OP = 'INSERT' OR NEW."columnId" IS DISTINCT FROM OLD."columnId") THEN
    SELECT "companyId" INTO c FROM "PmColumn" WHERE "id" = NEW."columnId";
    IF c IS NOT NULL AND c <> NEW."companyId" THEN RAISE EXCEPTION 'metriq company wall: PmTask.columnId points at another company' USING ERRCODE = 'P0420'; END IF;
  END IF;
  IF NEW."createdById" IS NOT NULL AND (TG_OP = 'INSERT' OR NEW."createdById" IS DISTINCT FROM OLD."createdById") THEN
    SELECT "companyId" INTO c FROM "User" WHERE "id" = NEW."createdById";
    IF c IS NOT NULL AND c <> NEW."companyId" THEN RAISE EXCEPTION 'metriq company wall: PmTask.createdById points at another company' USING ERRCODE = 'P0420'; END IF;
  END IF;
  IF NEW."parentId" IS NOT NULL AND (TG_OP = 'INSERT' OR NEW."parentId" IS DISTINCT FROM OLD."parentId") THEN
    SELECT "companyId" INTO c FROM "PmTask" WHERE "id" = NEW."parentId";
    IF c IS NOT NULL AND c <> NEW."companyId" THEN RAISE EXCEPTION 'metriq company wall: PmTask.parentId points at another company' USING ERRCODE = 'P0420'; END IF;
  END IF;
  IF NEW."sprintId" IS NOT NULL AND (TG_OP = 'INSERT' OR NEW."sprintId" IS DISTINCT FROM OLD."sprintId") THEN
    SELECT "companyId" INTO c FROM "PmSprint" WHERE "id" = NEW."sprintId";
    IF c IS NOT NULL AND c <> NEW."companyId" THEN RAISE EXCEPTION 'metriq company wall: PmTask.sprintId points at another company' USING ERRCODE = 'P0420'; END IF;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
DROP TRIGGER IF EXISTS "PmTask_company_wall" ON "PmTask";
CREATE TRIGGER "PmTask_company_wall" BEFORE INSERT OR UPDATE ON "PmTask" FOR EACH ROW EXECUTE FUNCTION "mq_wall_PmTask"();


CREATE OR REPLACE FUNCTION "mq_wall_PmSprint"() RETURNS trigger AS $$
DECLARE c TEXT;
BEGIN
  IF TG_OP = 'UPDATE' AND NEW."companyId" IS DISTINCT FROM OLD."companyId" THEN
    RAISE EXCEPTION 'metriq company wall: a PmSprint row cannot move to another company' USING ERRCODE = 'P0420';
  END IF;
  IF NEW."companyId" IS NULL OR NEW."companyId" = '' THEN
    IF c IS NULL AND NEW."projectId" IS NOT NULL THEN SELECT "companyId" INTO c FROM "PmProject" WHERE "id" = NEW."projectId"; END IF;
    IF c IS NULL AND NEW."createdById" IS NOT NULL THEN SELECT "companyId" INTO c FROM "User" WHERE "id" = NEW."createdById"; END IF;
    NEW."companyId" := COALESCE(c, 'company-1');
    c := NULL;
  END IF;
  IF NEW."projectId" IS NOT NULL AND (TG_OP = 'INSERT' OR NEW."projectId" IS DISTINCT FROM OLD."projectId") THEN
    SELECT "companyId" INTO c FROM "PmProject" WHERE "id" = NEW."projectId";
    IF c IS NOT NULL AND c <> NEW."companyId" THEN RAISE EXCEPTION 'metriq company wall: PmSprint.projectId points at another company' USING ERRCODE = 'P0420'; END IF;
  END IF;
  IF NEW."createdById" IS NOT NULL AND (TG_OP = 'INSERT' OR NEW."createdById" IS DISTINCT FROM OLD."createdById") THEN
    SELECT "companyId" INTO c FROM "User" WHERE "id" = NEW."createdById";
    IF c IS NOT NULL AND c <> NEW."companyId" THEN RAISE EXCEPTION 'metriq company wall: PmSprint.createdById points at another company' USING ERRCODE = 'P0420'; END IF;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
DROP TRIGGER IF EXISTS "PmSprint_company_wall" ON "PmSprint";
CREATE TRIGGER "PmSprint_company_wall" BEFORE INSERT OR UPDATE ON "PmSprint" FOR EACH ROW EXECUTE FUNCTION "mq_wall_PmSprint"();

