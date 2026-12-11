-- AlterEnum
-- This migration adds more than one value to an enum.
-- With PostgreSQL versions 11 and earlier, this is not possible
-- in a single migration. This can be worked around by creating
-- multiple migrations, each migration adding only one value to
-- the enum.


ALTER TYPE "NotificationType" ADD VALUE 'SOCIAL_POST_ASSIGNED';
ALTER TYPE "NotificationType" ADD VALUE 'SOCIAL_REVIEW_REQUESTED';
ALTER TYPE "NotificationType" ADD VALUE 'SOCIAL_REVIEWED';
ALTER TYPE "NotificationType" ADD VALUE 'SOCIAL_POST_UPDATE';
ALTER TYPE "NotificationType" ADD VALUE 'SOCIAL_COMMENT';

-- AlterTable
ALTER TABLE "Brand" ADD COLUMN     "about" TEXT,
ADD COLUMN     "color" TEXT;

-- CreateTable
CREATE TABLE "SocialMember" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL DEFAULT '',
    "brandId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "role" TEXT NOT NULL DEFAULT 'MEMBER',
    "job" TEXT NOT NULL DEFAULT 'SOCIAL',
    "addedById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SocialMember_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SocialPillar" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL DEFAULT '',
    "brandId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "color" TEXT NOT NULL DEFAULT 'blue',
    "position" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SocialPillar_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SocialPost" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL DEFAULT '',
    "brandId" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "format" TEXT NOT NULL DEFAULT 'IMAGE',
    "stage" TEXT NOT NULL DEFAULT 'DRAFT',
    "caption" TEXT,
    "hashtags" TEXT,
    "firstComment" TEXT,
    "link" TEXT,
    "pillarId" TEXT,
    "brief" TEXT,
    "briefSize" TEXT,
    "briefLink" TEXT,
    "createdById" TEXT,
    "ownerId" TEXT,
    "designerId" TEXT,
    "designDueAt" TIMESTAMP(3),
    "designReadyAt" TIMESTAMP(3),
    "round" INTEGER NOT NULL DEFAULT 0,
    "reviewerId" TEXT,
    "sentAt" TIMESTAMP(3),
    "sentById" TEXT,
    "approvedById" TEXT,
    "approvedAt" TIMESTAMP(3),
    "changedAfterApproval" BOOLEAN NOT NULL DEFAULT false,
    "changesNote" TEXT,
    "scheduledAt" TIMESTAMP(3),
    "publishedAt" TIMESTAMP(3),
    "position" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "archivedAt" TIMESTAMP(3),
    "legacyTaskId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "SocialPost_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SocialPostTarget" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL DEFAULT '',
    "postId" TEXT NOT NULL,
    "profileId" TEXT NOT NULL,
    "caption" TEXT,
    "publishedUrl" TEXT,
    "reach" INTEGER,
    "views" INTEGER,
    "likes" INTEGER,
    "comments" INTEGER,
    "shares" INTEGER,
    "saves" INTEGER,
    "clicks" INTEGER,
    "metricsAt" TIMESTAMP(3),
    "metricsById" TEXT,

    CONSTRAINT "SocialPostTarget_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SocialAsset" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL DEFAULT '',
    "postId" TEXT NOT NULL,
    "round" INTEGER NOT NULL DEFAULT 1,
    "position" INTEGER NOT NULL DEFAULT 0,
    "name" TEXT NOT NULL,
    "storedName" TEXT,
    "url" TEXT,
    "mimeType" TEXT,
    "size" INTEGER NOT NULL DEFAULT 0,
    "uploadedById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SocialAsset_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SocialPostComment" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL DEFAULT '',
    "postId" TEXT NOT NULL,
    "authorId" TEXT NOT NULL,
    "body" TEXT NOT NULL,
    "mentions" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SocialPostComment_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SocialPostEvent" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL DEFAULT '',
    "brandId" TEXT NOT NULL,
    "postId" TEXT,
    "postTitle" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "actorId" TEXT NOT NULL,
    "subjectId" TEXT,
    "note" TEXT,
    "data" JSONB,
    "at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SocialPostEvent_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SocialAccountStat" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL DEFAULT '',
    "profileId" TEXT NOT NULL,
    "brandId" TEXT NOT NULL,
    "date" DATE NOT NULL,
    "followers" INTEGER NOT NULL,
    "reach" INTEGER,
    "views" INTEGER,
    "engagements" INTEGER,
    "clicks" INTEGER,
    "note" TEXT,
    "source" TEXT NOT NULL DEFAULT 'MANUAL',
    "enteredById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "SocialAccountStat_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "SocialMember_userId_idx" ON "SocialMember"("userId");

-- CreateIndex
CREATE INDEX "SocialMember_companyId_idx" ON "SocialMember"("companyId");

-- CreateIndex
CREATE UNIQUE INDEX "SocialMember_brandId_userId_key" ON "SocialMember"("brandId", "userId");

-- CreateIndex
CREATE INDEX "SocialPillar_companyId_idx" ON "SocialPillar"("companyId");

-- CreateIndex
CREATE UNIQUE INDEX "SocialPillar_brandId_name_key" ON "SocialPillar"("brandId", "name");

-- CreateIndex
CREATE UNIQUE INDEX "SocialPost_legacyTaskId_key" ON "SocialPost"("legacyTaskId");

-- CreateIndex
CREATE INDEX "SocialPost_brandId_stage_idx" ON "SocialPost"("brandId", "stage");

-- CreateIndex
CREATE INDEX "SocialPost_brandId_scheduledAt_idx" ON "SocialPost"("brandId", "scheduledAt");

-- CreateIndex
CREATE INDEX "SocialPost_designerId_idx" ON "SocialPost"("designerId");

-- CreateIndex
CREATE INDEX "SocialPost_reviewerId_idx" ON "SocialPost"("reviewerId");

-- CreateIndex
CREATE INDEX "SocialPost_companyId_idx" ON "SocialPost"("companyId");

-- CreateIndex
CREATE INDEX "SocialPostTarget_profileId_idx" ON "SocialPostTarget"("profileId");

-- CreateIndex
CREATE INDEX "SocialPostTarget_companyId_idx" ON "SocialPostTarget"("companyId");

-- CreateIndex
CREATE UNIQUE INDEX "SocialPostTarget_postId_profileId_key" ON "SocialPostTarget"("postId", "profileId");

-- CreateIndex
CREATE INDEX "SocialAsset_postId_round_idx" ON "SocialAsset"("postId", "round");

-- CreateIndex
CREATE INDEX "SocialAsset_companyId_idx" ON "SocialAsset"("companyId");

-- CreateIndex
CREATE INDEX "SocialPostComment_postId_createdAt_idx" ON "SocialPostComment"("postId", "createdAt");

-- CreateIndex
CREATE INDEX "SocialPostComment_companyId_idx" ON "SocialPostComment"("companyId");

-- CreateIndex
CREATE INDEX "SocialPostEvent_brandId_at_idx" ON "SocialPostEvent"("brandId", "at");

-- CreateIndex
CREATE INDEX "SocialPostEvent_postId_at_idx" ON "SocialPostEvent"("postId", "at");

-- CreateIndex
CREATE INDEX "SocialPostEvent_actorId_at_idx" ON "SocialPostEvent"("actorId", "at");

-- CreateIndex
CREATE INDEX "SocialPostEvent_companyId_idx" ON "SocialPostEvent"("companyId");

-- CreateIndex
CREATE INDEX "SocialAccountStat_brandId_date_idx" ON "SocialAccountStat"("brandId", "date");

-- CreateIndex
CREATE INDEX "SocialAccountStat_companyId_idx" ON "SocialAccountStat"("companyId");

-- CreateIndex
CREATE UNIQUE INDEX "SocialAccountStat_profileId_date_key" ON "SocialAccountStat"("profileId", "date");

-- AddForeignKey
ALTER TABLE "SocialMember" ADD CONSTRAINT "SocialMember_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SocialMember" ADD CONSTRAINT "SocialMember_brandId_fkey" FOREIGN KEY ("brandId") REFERENCES "Brand"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SocialMember" ADD CONSTRAINT "SocialMember_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SocialPillar" ADD CONSTRAINT "SocialPillar_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SocialPillar" ADD CONSTRAINT "SocialPillar_brandId_fkey" FOREIGN KEY ("brandId") REFERENCES "Brand"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SocialPost" ADD CONSTRAINT "SocialPost_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SocialPost" ADD CONSTRAINT "SocialPost_brandId_fkey" FOREIGN KEY ("brandId") REFERENCES "Brand"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SocialPost" ADD CONSTRAINT "SocialPost_pillarId_fkey" FOREIGN KEY ("pillarId") REFERENCES "SocialPillar"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SocialPost" ADD CONSTRAINT "SocialPost_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SocialPost" ADD CONSTRAINT "SocialPost_ownerId_fkey" FOREIGN KEY ("ownerId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SocialPost" ADD CONSTRAINT "SocialPost_designerId_fkey" FOREIGN KEY ("designerId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SocialPost" ADD CONSTRAINT "SocialPost_reviewerId_fkey" FOREIGN KEY ("reviewerId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SocialPost" ADD CONSTRAINT "SocialPost_approvedById_fkey" FOREIGN KEY ("approvedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SocialPostTarget" ADD CONSTRAINT "SocialPostTarget_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SocialPostTarget" ADD CONSTRAINT "SocialPostTarget_postId_fkey" FOREIGN KEY ("postId") REFERENCES "SocialPost"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SocialPostTarget" ADD CONSTRAINT "SocialPostTarget_profileId_fkey" FOREIGN KEY ("profileId") REFERENCES "BrandProfile"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SocialAsset" ADD CONSTRAINT "SocialAsset_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SocialAsset" ADD CONSTRAINT "SocialAsset_postId_fkey" FOREIGN KEY ("postId") REFERENCES "SocialPost"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SocialAsset" ADD CONSTRAINT "SocialAsset_uploadedById_fkey" FOREIGN KEY ("uploadedById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SocialPostComment" ADD CONSTRAINT "SocialPostComment_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SocialPostComment" ADD CONSTRAINT "SocialPostComment_postId_fkey" FOREIGN KEY ("postId") REFERENCES "SocialPost"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SocialPostComment" ADD CONSTRAINT "SocialPostComment_authorId_fkey" FOREIGN KEY ("authorId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SocialPostEvent" ADD CONSTRAINT "SocialPostEvent_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SocialPostEvent" ADD CONSTRAINT "SocialPostEvent_brandId_fkey" FOREIGN KEY ("brandId") REFERENCES "Brand"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SocialPostEvent" ADD CONSTRAINT "SocialPostEvent_postId_fkey" FOREIGN KEY ("postId") REFERENCES "SocialPost"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SocialPostEvent" ADD CONSTRAINT "SocialPostEvent_actorId_fkey" FOREIGN KEY ("actorId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SocialAccountStat" ADD CONSTRAINT "SocialAccountStat_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SocialAccountStat" ADD CONSTRAINT "SocialAccountStat_profileId_fkey" FOREIGN KEY ("profileId") REFERENCES "BrandProfile"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SocialAccountStat" ADD CONSTRAINT "SocialAccountStat_brandId_fkey" FOREIGN KEY ("brandId") REFERENCES "Brand"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SocialAccountStat" ADD CONSTRAINT "SocialAccountStat_enteredById_fkey" FOREIGN KEY ("enteredById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Company walls (see scripts/companyWallsSql.ts)
CREATE OR REPLACE FUNCTION "mq_wall_SocialMember"() RETURNS trigger AS $$
DECLARE c TEXT;
BEGIN
  IF TG_OP = 'UPDATE' AND NEW."companyId" IS DISTINCT FROM OLD."companyId" THEN
    RAISE EXCEPTION 'metriq company wall: a SocialMember row cannot move to another company' USING ERRCODE = 'P0420';
  END IF;
  IF NEW."companyId" IS NULL OR NEW."companyId" = '' THEN
    IF c IS NULL AND NEW."brandId" IS NOT NULL THEN SELECT "companyId" INTO c FROM "Brand" WHERE "id" = NEW."brandId"; END IF;
    IF c IS NULL AND NEW."userId" IS NOT NULL THEN SELECT "companyId" INTO c FROM "User" WHERE "id" = NEW."userId"; END IF;
    NEW."companyId" := COALESCE(c, 'company-1');
    c := NULL;
  END IF;
  IF NEW."brandId" IS NOT NULL AND (TG_OP = 'INSERT' OR NEW."brandId" IS DISTINCT FROM OLD."brandId") THEN
    SELECT "companyId" INTO c FROM "Brand" WHERE "id" = NEW."brandId";
    IF c IS NOT NULL AND c <> NEW."companyId" THEN RAISE EXCEPTION 'metriq company wall: SocialMember.brandId points at another company' USING ERRCODE = 'P0420'; END IF;
  END IF;
  IF NEW."userId" IS NOT NULL AND (TG_OP = 'INSERT' OR NEW."userId" IS DISTINCT FROM OLD."userId") THEN
    SELECT "companyId" INTO c FROM "User" WHERE "id" = NEW."userId";
    IF c IS NOT NULL AND c <> NEW."companyId" THEN RAISE EXCEPTION 'metriq company wall: SocialMember.userId points at another company' USING ERRCODE = 'P0420'; END IF;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
DROP TRIGGER IF EXISTS "SocialMember_company_wall" ON "SocialMember";
CREATE TRIGGER "SocialMember_company_wall" BEFORE INSERT OR UPDATE ON "SocialMember" FOR EACH ROW EXECUTE FUNCTION "mq_wall_SocialMember"();


CREATE OR REPLACE FUNCTION "mq_wall_SocialPillar"() RETURNS trigger AS $$
DECLARE c TEXT;
BEGIN
  IF TG_OP = 'UPDATE' AND NEW."companyId" IS DISTINCT FROM OLD."companyId" THEN
    RAISE EXCEPTION 'metriq company wall: a SocialPillar row cannot move to another company' USING ERRCODE = 'P0420';
  END IF;
  IF NEW."companyId" IS NULL OR NEW."companyId" = '' THEN
    IF c IS NULL AND NEW."brandId" IS NOT NULL THEN SELECT "companyId" INTO c FROM "Brand" WHERE "id" = NEW."brandId"; END IF;
    NEW."companyId" := COALESCE(c, 'company-1');
    c := NULL;
  END IF;
  IF NEW."brandId" IS NOT NULL AND (TG_OP = 'INSERT' OR NEW."brandId" IS DISTINCT FROM OLD."brandId") THEN
    SELECT "companyId" INTO c FROM "Brand" WHERE "id" = NEW."brandId";
    IF c IS NOT NULL AND c <> NEW."companyId" THEN RAISE EXCEPTION 'metriq company wall: SocialPillar.brandId points at another company' USING ERRCODE = 'P0420'; END IF;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
DROP TRIGGER IF EXISTS "SocialPillar_company_wall" ON "SocialPillar";
CREATE TRIGGER "SocialPillar_company_wall" BEFORE INSERT OR UPDATE ON "SocialPillar" FOR EACH ROW EXECUTE FUNCTION "mq_wall_SocialPillar"();


CREATE OR REPLACE FUNCTION "mq_wall_SocialPost"() RETURNS trigger AS $$
DECLARE c TEXT;
BEGIN
  IF TG_OP = 'UPDATE' AND NEW."companyId" IS DISTINCT FROM OLD."companyId" THEN
    RAISE EXCEPTION 'metriq company wall: a SocialPost row cannot move to another company' USING ERRCODE = 'P0420';
  END IF;
  IF NEW."companyId" IS NULL OR NEW."companyId" = '' THEN
    IF c IS NULL AND NEW."brandId" IS NOT NULL THEN SELECT "companyId" INTO c FROM "Brand" WHERE "id" = NEW."brandId"; END IF;
    IF c IS NULL AND NEW."pillarId" IS NOT NULL THEN SELECT "companyId" INTO c FROM "SocialPillar" WHERE "id" = NEW."pillarId"; END IF;
    IF c IS NULL AND NEW."createdById" IS NOT NULL THEN SELECT "companyId" INTO c FROM "User" WHERE "id" = NEW."createdById"; END IF;
    IF c IS NULL AND NEW."ownerId" IS NOT NULL THEN SELECT "companyId" INTO c FROM "User" WHERE "id" = NEW."ownerId"; END IF;
    IF c IS NULL AND NEW."designerId" IS NOT NULL THEN SELECT "companyId" INTO c FROM "User" WHERE "id" = NEW."designerId"; END IF;
    IF c IS NULL AND NEW."reviewerId" IS NOT NULL THEN SELECT "companyId" INTO c FROM "User" WHERE "id" = NEW."reviewerId"; END IF;
    IF c IS NULL AND NEW."approvedById" IS NOT NULL THEN SELECT "companyId" INTO c FROM "User" WHERE "id" = NEW."approvedById"; END IF;
    NEW."companyId" := COALESCE(c, 'company-1');
    c := NULL;
  END IF;
  IF NEW."brandId" IS NOT NULL AND (TG_OP = 'INSERT' OR NEW."brandId" IS DISTINCT FROM OLD."brandId") THEN
    SELECT "companyId" INTO c FROM "Brand" WHERE "id" = NEW."brandId";
    IF c IS NOT NULL AND c <> NEW."companyId" THEN RAISE EXCEPTION 'metriq company wall: SocialPost.brandId points at another company' USING ERRCODE = 'P0420'; END IF;
  END IF;
  IF NEW."pillarId" IS NOT NULL AND (TG_OP = 'INSERT' OR NEW."pillarId" IS DISTINCT FROM OLD."pillarId") THEN
    SELECT "companyId" INTO c FROM "SocialPillar" WHERE "id" = NEW."pillarId";
    IF c IS NOT NULL AND c <> NEW."companyId" THEN RAISE EXCEPTION 'metriq company wall: SocialPost.pillarId points at another company' USING ERRCODE = 'P0420'; END IF;
  END IF;
  IF NEW."createdById" IS NOT NULL AND (TG_OP = 'INSERT' OR NEW."createdById" IS DISTINCT FROM OLD."createdById") THEN
    SELECT "companyId" INTO c FROM "User" WHERE "id" = NEW."createdById";
    IF c IS NOT NULL AND c <> NEW."companyId" THEN RAISE EXCEPTION 'metriq company wall: SocialPost.createdById points at another company' USING ERRCODE = 'P0420'; END IF;
  END IF;
  IF NEW."ownerId" IS NOT NULL AND (TG_OP = 'INSERT' OR NEW."ownerId" IS DISTINCT FROM OLD."ownerId") THEN
    SELECT "companyId" INTO c FROM "User" WHERE "id" = NEW."ownerId";
    IF c IS NOT NULL AND c <> NEW."companyId" THEN RAISE EXCEPTION 'metriq company wall: SocialPost.ownerId points at another company' USING ERRCODE = 'P0420'; END IF;
  END IF;
  IF NEW."designerId" IS NOT NULL AND (TG_OP = 'INSERT' OR NEW."designerId" IS DISTINCT FROM OLD."designerId") THEN
    SELECT "companyId" INTO c FROM "User" WHERE "id" = NEW."designerId";
    IF c IS NOT NULL AND c <> NEW."companyId" THEN RAISE EXCEPTION 'metriq company wall: SocialPost.designerId points at another company' USING ERRCODE = 'P0420'; END IF;
  END IF;
  IF NEW."reviewerId" IS NOT NULL AND (TG_OP = 'INSERT' OR NEW."reviewerId" IS DISTINCT FROM OLD."reviewerId") THEN
    SELECT "companyId" INTO c FROM "User" WHERE "id" = NEW."reviewerId";
    IF c IS NOT NULL AND c <> NEW."companyId" THEN RAISE EXCEPTION 'metriq company wall: SocialPost.reviewerId points at another company' USING ERRCODE = 'P0420'; END IF;
  END IF;
  IF NEW."approvedById" IS NOT NULL AND (TG_OP = 'INSERT' OR NEW."approvedById" IS DISTINCT FROM OLD."approvedById") THEN
    SELECT "companyId" INTO c FROM "User" WHERE "id" = NEW."approvedById";
    IF c IS NOT NULL AND c <> NEW."companyId" THEN RAISE EXCEPTION 'metriq company wall: SocialPost.approvedById points at another company' USING ERRCODE = 'P0420'; END IF;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
DROP TRIGGER IF EXISTS "SocialPost_company_wall" ON "SocialPost";
CREATE TRIGGER "SocialPost_company_wall" BEFORE INSERT OR UPDATE ON "SocialPost" FOR EACH ROW EXECUTE FUNCTION "mq_wall_SocialPost"();


CREATE OR REPLACE FUNCTION "mq_wall_SocialPostTarget"() RETURNS trigger AS $$
DECLARE c TEXT;
BEGIN
  IF TG_OP = 'UPDATE' AND NEW."companyId" IS DISTINCT FROM OLD."companyId" THEN
    RAISE EXCEPTION 'metriq company wall: a SocialPostTarget row cannot move to another company' USING ERRCODE = 'P0420';
  END IF;
  IF NEW."companyId" IS NULL OR NEW."companyId" = '' THEN
    IF c IS NULL AND NEW."postId" IS NOT NULL THEN SELECT "companyId" INTO c FROM "SocialPost" WHERE "id" = NEW."postId"; END IF;
    IF c IS NULL AND NEW."profileId" IS NOT NULL THEN SELECT "companyId" INTO c FROM "BrandProfile" WHERE "id" = NEW."profileId"; END IF;
    NEW."companyId" := COALESCE(c, 'company-1');
    c := NULL;
  END IF;
  IF NEW."postId" IS NOT NULL AND (TG_OP = 'INSERT' OR NEW."postId" IS DISTINCT FROM OLD."postId") THEN
    SELECT "companyId" INTO c FROM "SocialPost" WHERE "id" = NEW."postId";
    IF c IS NOT NULL AND c <> NEW."companyId" THEN RAISE EXCEPTION 'metriq company wall: SocialPostTarget.postId points at another company' USING ERRCODE = 'P0420'; END IF;
  END IF;
  IF NEW."profileId" IS NOT NULL AND (TG_OP = 'INSERT' OR NEW."profileId" IS DISTINCT FROM OLD."profileId") THEN
    SELECT "companyId" INTO c FROM "BrandProfile" WHERE "id" = NEW."profileId";
    IF c IS NOT NULL AND c <> NEW."companyId" THEN RAISE EXCEPTION 'metriq company wall: SocialPostTarget.profileId points at another company' USING ERRCODE = 'P0420'; END IF;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
DROP TRIGGER IF EXISTS "SocialPostTarget_company_wall" ON "SocialPostTarget";
CREATE TRIGGER "SocialPostTarget_company_wall" BEFORE INSERT OR UPDATE ON "SocialPostTarget" FOR EACH ROW EXECUTE FUNCTION "mq_wall_SocialPostTarget"();


CREATE OR REPLACE FUNCTION "mq_wall_SocialAsset"() RETURNS trigger AS $$
DECLARE c TEXT;
BEGIN
  IF TG_OP = 'UPDATE' AND NEW."companyId" IS DISTINCT FROM OLD."companyId" THEN
    RAISE EXCEPTION 'metriq company wall: a SocialAsset row cannot move to another company' USING ERRCODE = 'P0420';
  END IF;
  IF NEW."companyId" IS NULL OR NEW."companyId" = '' THEN
    IF c IS NULL AND NEW."postId" IS NOT NULL THEN SELECT "companyId" INTO c FROM "SocialPost" WHERE "id" = NEW."postId"; END IF;
    IF c IS NULL AND NEW."uploadedById" IS NOT NULL THEN SELECT "companyId" INTO c FROM "User" WHERE "id" = NEW."uploadedById"; END IF;
    NEW."companyId" := COALESCE(c, 'company-1');
    c := NULL;
  END IF;
  IF NEW."postId" IS NOT NULL AND (TG_OP = 'INSERT' OR NEW."postId" IS DISTINCT FROM OLD."postId") THEN
    SELECT "companyId" INTO c FROM "SocialPost" WHERE "id" = NEW."postId";
    IF c IS NOT NULL AND c <> NEW."companyId" THEN RAISE EXCEPTION 'metriq company wall: SocialAsset.postId points at another company' USING ERRCODE = 'P0420'; END IF;
  END IF;
  IF NEW."uploadedById" IS NOT NULL AND (TG_OP = 'INSERT' OR NEW."uploadedById" IS DISTINCT FROM OLD."uploadedById") THEN
    SELECT "companyId" INTO c FROM "User" WHERE "id" = NEW."uploadedById";
    IF c IS NOT NULL AND c <> NEW."companyId" THEN RAISE EXCEPTION 'metriq company wall: SocialAsset.uploadedById points at another company' USING ERRCODE = 'P0420'; END IF;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
DROP TRIGGER IF EXISTS "SocialAsset_company_wall" ON "SocialAsset";
CREATE TRIGGER "SocialAsset_company_wall" BEFORE INSERT OR UPDATE ON "SocialAsset" FOR EACH ROW EXECUTE FUNCTION "mq_wall_SocialAsset"();


CREATE OR REPLACE FUNCTION "mq_wall_SocialPostComment"() RETURNS trigger AS $$
DECLARE c TEXT;
BEGIN
  IF TG_OP = 'UPDATE' AND NEW."companyId" IS DISTINCT FROM OLD."companyId" THEN
    RAISE EXCEPTION 'metriq company wall: a SocialPostComment row cannot move to another company' USING ERRCODE = 'P0420';
  END IF;
  IF NEW."companyId" IS NULL OR NEW."companyId" = '' THEN
    IF c IS NULL AND NEW."postId" IS NOT NULL THEN SELECT "companyId" INTO c FROM "SocialPost" WHERE "id" = NEW."postId"; END IF;
    IF c IS NULL AND NEW."authorId" IS NOT NULL THEN SELECT "companyId" INTO c FROM "User" WHERE "id" = NEW."authorId"; END IF;
    NEW."companyId" := COALESCE(c, 'company-1');
    c := NULL;
  END IF;
  IF NEW."postId" IS NOT NULL AND (TG_OP = 'INSERT' OR NEW."postId" IS DISTINCT FROM OLD."postId") THEN
    SELECT "companyId" INTO c FROM "SocialPost" WHERE "id" = NEW."postId";
    IF c IS NOT NULL AND c <> NEW."companyId" THEN RAISE EXCEPTION 'metriq company wall: SocialPostComment.postId points at another company' USING ERRCODE = 'P0420'; END IF;
  END IF;
  IF NEW."authorId" IS NOT NULL AND (TG_OP = 'INSERT' OR NEW."authorId" IS DISTINCT FROM OLD."authorId") THEN
    SELECT "companyId" INTO c FROM "User" WHERE "id" = NEW."authorId";
    IF c IS NOT NULL AND c <> NEW."companyId" THEN RAISE EXCEPTION 'metriq company wall: SocialPostComment.authorId points at another company' USING ERRCODE = 'P0420'; END IF;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
DROP TRIGGER IF EXISTS "SocialPostComment_company_wall" ON "SocialPostComment";
CREATE TRIGGER "SocialPostComment_company_wall" BEFORE INSERT OR UPDATE ON "SocialPostComment" FOR EACH ROW EXECUTE FUNCTION "mq_wall_SocialPostComment"();


CREATE OR REPLACE FUNCTION "mq_wall_SocialPostEvent"() RETURNS trigger AS $$
DECLARE c TEXT;
BEGIN
  IF TG_OP = 'UPDATE' AND NEW."companyId" IS DISTINCT FROM OLD."companyId" THEN
    RAISE EXCEPTION 'metriq company wall: a SocialPostEvent row cannot move to another company' USING ERRCODE = 'P0420';
  END IF;
  IF NEW."companyId" IS NULL OR NEW."companyId" = '' THEN
    IF c IS NULL AND NEW."brandId" IS NOT NULL THEN SELECT "companyId" INTO c FROM "Brand" WHERE "id" = NEW."brandId"; END IF;
    IF c IS NULL AND NEW."postId" IS NOT NULL THEN SELECT "companyId" INTO c FROM "SocialPost" WHERE "id" = NEW."postId"; END IF;
    IF c IS NULL AND NEW."actorId" IS NOT NULL THEN SELECT "companyId" INTO c FROM "User" WHERE "id" = NEW."actorId"; END IF;
    NEW."companyId" := COALESCE(c, 'company-1');
    c := NULL;
  END IF;
  IF NEW."brandId" IS NOT NULL AND (TG_OP = 'INSERT' OR NEW."brandId" IS DISTINCT FROM OLD."brandId") THEN
    SELECT "companyId" INTO c FROM "Brand" WHERE "id" = NEW."brandId";
    IF c IS NOT NULL AND c <> NEW."companyId" THEN RAISE EXCEPTION 'metriq company wall: SocialPostEvent.brandId points at another company' USING ERRCODE = 'P0420'; END IF;
  END IF;
  IF NEW."postId" IS NOT NULL AND (TG_OP = 'INSERT' OR NEW."postId" IS DISTINCT FROM OLD."postId") THEN
    SELECT "companyId" INTO c FROM "SocialPost" WHERE "id" = NEW."postId";
    IF c IS NOT NULL AND c <> NEW."companyId" THEN RAISE EXCEPTION 'metriq company wall: SocialPostEvent.postId points at another company' USING ERRCODE = 'P0420'; END IF;
  END IF;
  IF NEW."actorId" IS NOT NULL AND (TG_OP = 'INSERT' OR NEW."actorId" IS DISTINCT FROM OLD."actorId") THEN
    SELECT "companyId" INTO c FROM "User" WHERE "id" = NEW."actorId";
    IF c IS NOT NULL AND c <> NEW."companyId" THEN RAISE EXCEPTION 'metriq company wall: SocialPostEvent.actorId points at another company' USING ERRCODE = 'P0420'; END IF;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
DROP TRIGGER IF EXISTS "SocialPostEvent_company_wall" ON "SocialPostEvent";
CREATE TRIGGER "SocialPostEvent_company_wall" BEFORE INSERT OR UPDATE ON "SocialPostEvent" FOR EACH ROW EXECUTE FUNCTION "mq_wall_SocialPostEvent"();


CREATE OR REPLACE FUNCTION "mq_wall_SocialAccountStat"() RETURNS trigger AS $$
DECLARE c TEXT;
BEGIN
  IF TG_OP = 'UPDATE' AND NEW."companyId" IS DISTINCT FROM OLD."companyId" THEN
    RAISE EXCEPTION 'metriq company wall: a SocialAccountStat row cannot move to another company' USING ERRCODE = 'P0420';
  END IF;
  IF NEW."companyId" IS NULL OR NEW."companyId" = '' THEN
    IF c IS NULL AND NEW."profileId" IS NOT NULL THEN SELECT "companyId" INTO c FROM "BrandProfile" WHERE "id" = NEW."profileId"; END IF;
    IF c IS NULL AND NEW."brandId" IS NOT NULL THEN SELECT "companyId" INTO c FROM "Brand" WHERE "id" = NEW."brandId"; END IF;
    IF c IS NULL AND NEW."enteredById" IS NOT NULL THEN SELECT "companyId" INTO c FROM "User" WHERE "id" = NEW."enteredById"; END IF;
    NEW."companyId" := COALESCE(c, 'company-1');
    c := NULL;
  END IF;
  IF NEW."profileId" IS NOT NULL AND (TG_OP = 'INSERT' OR NEW."profileId" IS DISTINCT FROM OLD."profileId") THEN
    SELECT "companyId" INTO c FROM "BrandProfile" WHERE "id" = NEW."profileId";
    IF c IS NOT NULL AND c <> NEW."companyId" THEN RAISE EXCEPTION 'metriq company wall: SocialAccountStat.profileId points at another company' USING ERRCODE = 'P0420'; END IF;
  END IF;
  IF NEW."brandId" IS NOT NULL AND (TG_OP = 'INSERT' OR NEW."brandId" IS DISTINCT FROM OLD."brandId") THEN
    SELECT "companyId" INTO c FROM "Brand" WHERE "id" = NEW."brandId";
    IF c IS NOT NULL AND c <> NEW."companyId" THEN RAISE EXCEPTION 'metriq company wall: SocialAccountStat.brandId points at another company' USING ERRCODE = 'P0420'; END IF;
  END IF;
  IF NEW."enteredById" IS NOT NULL AND (TG_OP = 'INSERT' OR NEW."enteredById" IS DISTINCT FROM OLD."enteredById") THEN
    SELECT "companyId" INTO c FROM "User" WHERE "id" = NEW."enteredById";
    IF c IS NOT NULL AND c <> NEW."companyId" THEN RAISE EXCEPTION 'metriq company wall: SocialAccountStat.enteredById points at another company' USING ERRCODE = 'P0420'; END IF;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
DROP TRIGGER IF EXISTS "SocialAccountStat_company_wall" ON "SocialAccountStat";
CREATE TRIGGER "SocialAccountStat_company_wall" BEFORE INSERT OR UPDATE ON "SocialAccountStat" FOR EACH ROW EXECUTE FUNCTION "mq_wall_SocialAccountStat"();


-- ---------------------------------------------------------------------------
-- What is already there moves into the new workspace. Nothing is removed.
-- ---------------------------------------------------------------------------

-- The social team of each company becomes the team of its brands (now: social projects):
-- team leads and sub-department leads run them, members work in them. A brand's owner runs it too.
INSERT INTO "SocialMember" ("id", "companyId", "brandId", "userId", "role", "job", "createdAt")
SELECT 'sm_' || md5(b."id" || u."id"), b."companyId", b."id", u."id",
       CASE WHEN u."role" IN ('TEAM_LEAD', 'SUB_DEPT_LEAD') THEN 'MANAGER' ELSE 'MEMBER' END, 'SOCIAL', CURRENT_TIMESTAMP
FROM "Brand" b
JOIN "User" u ON u."departmentId" = b."departmentId" AND u."companyId" = b."companyId" AND u."isActive" = true
JOIN "SubDepartment" sd ON sd."id" = u."subDepartmentId" AND sd."slug" = 'social'
WHERE b."isActive" = true AND u."role" IN ('MEMBER', 'TEAM_LEAD', 'SUB_DEPT_LEAD')
ON CONFLICT ("brandId", "userId") DO NOTHING;

INSERT INTO "SocialMember" ("id", "companyId", "brandId", "userId", "role", "job", "createdAt")
SELECT 'sm_' || md5(b."id" || u."id"), b."companyId", b."id", u."id", 'MANAGER', 'SOCIAL', CURRENT_TIMESTAMP
FROM "Brand" b
JOIN "User" u ON u."id" = b."ownerId" AND u."companyId" = b."companyId" AND u."isActive" = true
WHERE b."isActive" = true
ON CONFLICT ("brandId", "userId") DO NOTHING;

-- The posts of the old Social Planner (a title, a platform, a status, a day) become posts of the brand's project.
-- The old rows stay where they are.
INSERT INTO "SocialPost" ("id", "companyId", "brandId", "title", "format", "stage", "caption", "ownerId", "scheduledAt", "publishedAt", "position", "legacyTaskId", "createdAt", "updatedAt")
SELECT 'sp_' || md5(t."id"), t."companyId", t."brandId", t."title", 'IMAGE',
       CASE t."status"::text WHEN 'IN_REVIEW' THEN 'REVIEW' WHEN 'SCHEDULED' THEN 'SCHEDULED' WHEN 'PUBLISHED' THEN 'PUBLISHED' ELSE 'DRAFT' END,
       t."description", t."assigneeId",
       CASE WHEN t."scheduledDate" IS NOT NULL THEN t."scheduledDate"::timestamp + interval '9 hours' END,
       CASE WHEN t."status"::text = 'PUBLISHED' THEN COALESCE(t."publishedDate", t."scheduledDate", t."updatedAt"::date)::timestamp + interval '9 hours' END,
       ROW_NUMBER() OVER (PARTITION BY t."brandId" ORDER BY t."scheduledDate" NULLS LAST, t."createdAt"),
       t."id", t."createdAt", t."updatedAt"
FROM "MarketingTask" t
JOIN "Brand" b ON b."id" = t."brandId" AND b."companyId" = t."companyId"
WHERE t."discipline"::text = 'SOCIAL'
ON CONFLICT ("legacyTaskId") DO NOTHING;

-- Each of those posts goes to the brand's account on the platform it named, when the brand has one.
INSERT INTO "SocialPostTarget" ("id", "companyId", "postId", "profileId")
SELECT DISTINCT ON (p."id") 'st_' || md5(p."id" || bp."id"), p."companyId", p."id", bp."id"
FROM "SocialPost" p
JOIN "MarketingTask" t ON t."id" = p."legacyTaskId"
JOIN "BrandProfile" bp ON bp."brandId" = p."brandId" AND bp."companyId" = p."companyId" AND bp."platform"::text = t."platform"::text
WHERE t."platform" IS NOT NULL
ORDER BY p."id", (bp."status"::text = 'ACTIVE') DESC, bp."createdAt"
ON CONFLICT ("postId", "profileId") DO NOTHING;
