-- The company wall of PmTask again, now that a task can point at a file (PmTask.fileId, added in
-- 20261219090000_page_tasks_project_delete): a task cannot point at a file of another company. Made by
-- src/scripts/companyWallsSql.ts. No row is changed.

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
    IF c IS NULL AND NEW."fileId" IS NOT NULL THEN SELECT "companyId" INTO c FROM "PmFile" WHERE "id" = NEW."fileId"; END IF;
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
  IF NEW."fileId" IS NOT NULL AND (TG_OP = 'INSERT' OR NEW."fileId" IS DISTINCT FROM OLD."fileId") THEN
    SELECT "companyId" INTO c FROM "PmFile" WHERE "id" = NEW."fileId";
    IF c IS NOT NULL AND c <> NEW."companyId" THEN RAISE EXCEPTION 'metriq company wall: PmTask.fileId points at another company' USING ERRCODE = 'P0420'; END IF;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
DROP TRIGGER IF EXISTS "PmTask_company_wall" ON "PmTask";
CREATE TRIGGER "PmTask_company_wall" BEFORE INSERT OR UPDATE ON "PmTask" FOR EACH ROW EXECUTE FUNCTION "mq_wall_PmTask"();
