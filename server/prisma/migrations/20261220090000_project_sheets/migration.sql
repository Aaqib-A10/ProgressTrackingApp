-- Projects: Sheets. Each project gets a Sheets tab with spreadsheets worked on inside Metriq (backlink lists,
-- content plans, budgets), opened in a full spreadsheet editor.
--
-- PmSheet holds one spreadsheet: the whole workbook as the editor keeps it (every tab, cell, formula and
-- format), a number that goes up with every save, who is working in it now (one person at a time), and when
-- it went to the Trash. PmSheetVersion holds earlier states of a sheet, kept before they are written over
-- (the newest 40 a sheet). Both go with their project when the project is deleted.
--
-- Rows: none added, none changed. Two new, empty tables.

-- CreateTable
CREATE TABLE "PmSheet" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL DEFAULT '',
    "projectId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "data" JSONB NOT NULL,
    "revision" INTEGER NOT NULL DEFAULT 1,
    "bytes" INTEGER NOT NULL DEFAULT 0,
    "tabs" INTEGER NOT NULL DEFAULT 1,
    "cells" INTEGER NOT NULL DEFAULT 0,
    "textContent" TEXT,
    "editingById" TEXT,
    "editingAt" TIMESTAMP(3),
    "createdById" TEXT NOT NULL,
    "updatedById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "deletedAt" TIMESTAMP(3),
    "deletedById" TEXT,

    CONSTRAINT "PmSheet_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PmSheetVersion" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL DEFAULT '',
    "sheetId" TEXT NOT NULL,
    "revision" INTEGER NOT NULL,
    "data" JSONB NOT NULL,
    "bytes" INTEGER NOT NULL DEFAULT 0,
    "tabs" INTEGER NOT NULL DEFAULT 1,
    "cells" INTEGER NOT NULL DEFAULT 0,
    "label" TEXT,
    "savedById" TEXT,
    "savedAt" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PmSheetVersion_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "PmSheet_companyId_idx" ON "PmSheet"("companyId");

-- CreateIndex
CREATE INDEX "PmSheet_projectId_deletedAt_idx" ON "PmSheet"("projectId", "deletedAt");

-- CreateIndex
CREATE INDEX "PmSheetVersion_companyId_idx" ON "PmSheetVersion"("companyId");

-- CreateIndex
CREATE INDEX "PmSheetVersion_sheetId_createdAt_idx" ON "PmSheetVersion"("sheetId", "createdAt");

-- AddForeignKey
ALTER TABLE "PmSheet" ADD CONSTRAINT "PmSheet_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PmSheet" ADD CONSTRAINT "PmSheet_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "PmProject"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PmSheet" ADD CONSTRAINT "PmSheet_editingById_fkey" FOREIGN KEY ("editingById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PmSheet" ADD CONSTRAINT "PmSheet_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PmSheet" ADD CONSTRAINT "PmSheet_updatedById_fkey" FOREIGN KEY ("updatedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PmSheet" ADD CONSTRAINT "PmSheet_deletedById_fkey" FOREIGN KEY ("deletedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PmSheetVersion" ADD CONSTRAINT "PmSheetVersion_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PmSheetVersion" ADD CONSTRAINT "PmSheetVersion_sheetId_fkey" FOREIGN KEY ("sheetId") REFERENCES "PmSheet"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PmSheetVersion" ADD CONSTRAINT "PmSheetVersion_savedById_fkey" FOREIGN KEY ("savedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Company walls in the database (made by src/scripts/companyWallsSql.ts) for the two new tables: a sheet
-- cannot point at a project or a person of another company, and cannot move to another company.

CREATE OR REPLACE FUNCTION "mq_wall_PmSheet"() RETURNS trigger AS $$
DECLARE c TEXT;
BEGIN
  IF TG_OP = 'UPDATE' AND NEW."companyId" IS DISTINCT FROM OLD."companyId" THEN
    RAISE EXCEPTION 'metriq company wall: a PmSheet row cannot move to another company' USING ERRCODE = 'P0420';
  END IF;
  IF NEW."companyId" IS NULL OR NEW."companyId" = '' THEN
    IF c IS NULL AND NEW."projectId" IS NOT NULL THEN SELECT "companyId" INTO c FROM "PmProject" WHERE "id" = NEW."projectId"; END IF;
    IF c IS NULL AND NEW."editingById" IS NOT NULL THEN SELECT "companyId" INTO c FROM "User" WHERE "id" = NEW."editingById"; END IF;
    IF c IS NULL AND NEW."createdById" IS NOT NULL THEN SELECT "companyId" INTO c FROM "User" WHERE "id" = NEW."createdById"; END IF;
    IF c IS NULL AND NEW."updatedById" IS NOT NULL THEN SELECT "companyId" INTO c FROM "User" WHERE "id" = NEW."updatedById"; END IF;
    IF c IS NULL AND NEW."deletedById" IS NOT NULL THEN SELECT "companyId" INTO c FROM "User" WHERE "id" = NEW."deletedById"; END IF;
    NEW."companyId" := COALESCE(c, 'company-1');
    c := NULL;
  END IF;
  IF NEW."projectId" IS NOT NULL AND (TG_OP = 'INSERT' OR NEW."projectId" IS DISTINCT FROM OLD."projectId") THEN
    SELECT "companyId" INTO c FROM "PmProject" WHERE "id" = NEW."projectId";
    IF c IS NOT NULL AND c <> NEW."companyId" THEN RAISE EXCEPTION 'metriq company wall: PmSheet.projectId points at another company' USING ERRCODE = 'P0420'; END IF;
  END IF;
  IF NEW."editingById" IS NOT NULL AND (TG_OP = 'INSERT' OR NEW."editingById" IS DISTINCT FROM OLD."editingById") THEN
    SELECT "companyId" INTO c FROM "User" WHERE "id" = NEW."editingById";
    IF c IS NOT NULL AND c <> NEW."companyId" THEN RAISE EXCEPTION 'metriq company wall: PmSheet.editingById points at another company' USING ERRCODE = 'P0420'; END IF;
  END IF;
  IF NEW."createdById" IS NOT NULL AND (TG_OP = 'INSERT' OR NEW."createdById" IS DISTINCT FROM OLD."createdById") THEN
    SELECT "companyId" INTO c FROM "User" WHERE "id" = NEW."createdById";
    IF c IS NOT NULL AND c <> NEW."companyId" THEN RAISE EXCEPTION 'metriq company wall: PmSheet.createdById points at another company' USING ERRCODE = 'P0420'; END IF;
  END IF;
  IF NEW."updatedById" IS NOT NULL AND (TG_OP = 'INSERT' OR NEW."updatedById" IS DISTINCT FROM OLD."updatedById") THEN
    SELECT "companyId" INTO c FROM "User" WHERE "id" = NEW."updatedById";
    IF c IS NOT NULL AND c <> NEW."companyId" THEN RAISE EXCEPTION 'metriq company wall: PmSheet.updatedById points at another company' USING ERRCODE = 'P0420'; END IF;
  END IF;
  IF NEW."deletedById" IS NOT NULL AND (TG_OP = 'INSERT' OR NEW."deletedById" IS DISTINCT FROM OLD."deletedById") THEN
    SELECT "companyId" INTO c FROM "User" WHERE "id" = NEW."deletedById";
    IF c IS NOT NULL AND c <> NEW."companyId" THEN RAISE EXCEPTION 'metriq company wall: PmSheet.deletedById points at another company' USING ERRCODE = 'P0420'; END IF;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
DROP TRIGGER IF EXISTS "PmSheet_company_wall" ON "PmSheet";
CREATE TRIGGER "PmSheet_company_wall" BEFORE INSERT OR UPDATE ON "PmSheet" FOR EACH ROW EXECUTE FUNCTION "mq_wall_PmSheet"();

CREATE OR REPLACE FUNCTION "mq_wall_PmSheetVersion"() RETURNS trigger AS $$
DECLARE c TEXT;
BEGIN
  IF TG_OP = 'UPDATE' AND NEW."companyId" IS DISTINCT FROM OLD."companyId" THEN
    RAISE EXCEPTION 'metriq company wall: a PmSheetVersion row cannot move to another company' USING ERRCODE = 'P0420';
  END IF;
  IF NEW."companyId" IS NULL OR NEW."companyId" = '' THEN
    IF c IS NULL AND NEW."sheetId" IS NOT NULL THEN SELECT "companyId" INTO c FROM "PmSheet" WHERE "id" = NEW."sheetId"; END IF;
    IF c IS NULL AND NEW."savedById" IS NOT NULL THEN SELECT "companyId" INTO c FROM "User" WHERE "id" = NEW."savedById"; END IF;
    NEW."companyId" := COALESCE(c, 'company-1');
    c := NULL;
  END IF;
  IF NEW."sheetId" IS NOT NULL AND (TG_OP = 'INSERT' OR NEW."sheetId" IS DISTINCT FROM OLD."sheetId") THEN
    SELECT "companyId" INTO c FROM "PmSheet" WHERE "id" = NEW."sheetId";
    IF c IS NOT NULL AND c <> NEW."companyId" THEN RAISE EXCEPTION 'metriq company wall: PmSheetVersion.sheetId points at another company' USING ERRCODE = 'P0420'; END IF;
  END IF;
  IF NEW."savedById" IS NOT NULL AND (TG_OP = 'INSERT' OR NEW."savedById" IS DISTINCT FROM OLD."savedById") THEN
    SELECT "companyId" INTO c FROM "User" WHERE "id" = NEW."savedById";
    IF c IS NOT NULL AND c <> NEW."companyId" THEN RAISE EXCEPTION 'metriq company wall: PmSheetVersion.savedById points at another company' USING ERRCODE = 'P0420'; END IF;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
DROP TRIGGER IF EXISTS "PmSheetVersion_company_wall" ON "PmSheetVersion";
CREATE TRIGGER "PmSheetVersion_company_wall" BEFORE INSERT OR UPDATE ON "PmSheetVersion" FOR EACH ROW EXECUTE FUNCTION "mq_wall_PmSheetVersion"();
