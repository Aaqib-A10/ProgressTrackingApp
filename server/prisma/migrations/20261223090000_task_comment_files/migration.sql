-- A file sent with a comment of a project task (a pasted screenshot, a picture, a PDF): it stays a file of the
-- task and remembers the comment it went out with. A new column that may be empty; no row changes.
ALTER TABLE "PmAttachment" ADD COLUMN "commentId" TEXT;

CREATE INDEX "PmAttachment_commentId_idx" ON "PmAttachment"("commentId");

ALTER TABLE "PmAttachment" ADD CONSTRAINT "PmAttachment_commentId_fkey" FOREIGN KEY ("commentId") REFERENCES "PmComment"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- The company wall of task files also checks the comment a file belongs to (written by src/scripts/companyWallsSql.ts).
CREATE OR REPLACE FUNCTION "mq_wall_PmAttachment"() RETURNS trigger AS $$
DECLARE c TEXT;
BEGIN
  IF TG_OP = 'UPDATE' AND NEW."companyId" IS DISTINCT FROM OLD."companyId" THEN
    RAISE EXCEPTION 'metriq company wall: a PmAttachment row cannot move to another company' USING ERRCODE = 'P0420';
  END IF;
  IF NEW."companyId" IS NULL OR NEW."companyId" = '' THEN
    IF c IS NULL AND NEW."taskId" IS NOT NULL THEN SELECT "companyId" INTO c FROM "PmTask" WHERE "id" = NEW."taskId"; END IF;
    IF c IS NULL AND NEW."uploadedById" IS NOT NULL THEN SELECT "companyId" INTO c FROM "User" WHERE "id" = NEW."uploadedById"; END IF;
    IF c IS NULL AND NEW."commentId" IS NOT NULL THEN SELECT "companyId" INTO c FROM "PmComment" WHERE "id" = NEW."commentId"; END IF;
    NEW."companyId" := COALESCE(c, 'company-1');
    c := NULL;
  END IF;
  IF NEW."taskId" IS NOT NULL AND (TG_OP = 'INSERT' OR NEW."taskId" IS DISTINCT FROM OLD."taskId") THEN
    SELECT "companyId" INTO c FROM "PmTask" WHERE "id" = NEW."taskId";
    IF c IS NOT NULL AND c <> NEW."companyId" THEN RAISE EXCEPTION 'metriq company wall: PmAttachment.taskId points at another company' USING ERRCODE = 'P0420'; END IF;
  END IF;
  IF NEW."uploadedById" IS NOT NULL AND (TG_OP = 'INSERT' OR NEW."uploadedById" IS DISTINCT FROM OLD."uploadedById") THEN
    SELECT "companyId" INTO c FROM "User" WHERE "id" = NEW."uploadedById";
    IF c IS NOT NULL AND c <> NEW."companyId" THEN RAISE EXCEPTION 'metriq company wall: PmAttachment.uploadedById points at another company' USING ERRCODE = 'P0420'; END IF;
  END IF;
  IF NEW."commentId" IS NOT NULL AND (TG_OP = 'INSERT' OR NEW."commentId" IS DISTINCT FROM OLD."commentId") THEN
    SELECT "companyId" INTO c FROM "PmComment" WHERE "id" = NEW."commentId";
    IF c IS NOT NULL AND c <> NEW."companyId" THEN RAISE EXCEPTION 'metriq company wall: PmAttachment.commentId points at another company' USING ERRCODE = 'P0420'; END IF;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
DROP TRIGGER IF EXISTS "PmAttachment_company_wall" ON "PmAttachment";
CREATE TRIGGER "PmAttachment_company_wall" BEFORE INSERT OR UPDATE ON "PmAttachment" FOR EACH ROW EXECUTE FUNCTION "mq_wall_PmAttachment"();
