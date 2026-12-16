-- Social Media Management (December 2026): time tracking on project tasks and social posts, files in a post's
-- comments, a media library, templates, a posting schedule, saved hashtags and variables, the comments under the
-- posts of connected accounts (Engagement), and webhooks of a social project. New tables and new, empty columns
-- only: no row is changed.

-- AlterTable
ALTER TABLE "BrandProfile" ADD COLUMN     "commentsAt" TIMESTAMP(3);

-- AlterTable
ALTER TABLE "PmTask" ADD COLUMN     "remainingMinutes" INTEGER;

-- AlterTable
ALTER TABLE "Webhook" ADD COLUMN     "brandId" TEXT,
ADD COLUMN     "name" TEXT;

-- AlterTable
ALTER TABLE "WebhookDelivery" ADD COLUMN     "body" TEXT;

-- AlterTable
ALTER TABLE "SocialPost" ADD COLUMN     "estimateMinutes" INTEGER,
ADD COLUMN     "remainingMinutes" INTEGER;

-- AlterTable
ALTER TABLE "SocialPostComment" ADD COLUMN     "assetIds" TEXT[] DEFAULT ARRAY[]::TEXT[];

-- CreateTable
CREATE TABLE "SocialPostTime" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL DEFAULT '',
    "postId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "startedAt" TIMESTAMP(3) NOT NULL,
    "minutes" INTEGER NOT NULL,
    "note" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SocialPostTime_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SocialCommentFile" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL DEFAULT '',
    "postId" TEXT NOT NULL,
    "commentId" TEXT,
    "name" TEXT NOT NULL,
    "storedName" TEXT NOT NULL,
    "mimeType" TEXT,
    "size" INTEGER NOT NULL DEFAULT 0,
    "width" INTEGER,
    "height" INTEGER,
    "uploadedById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SocialCommentFile_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SocialMedia" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL DEFAULT '',
    "brandId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "storedName" TEXT NOT NULL,
    "mimeType" TEXT,
    "size" INTEGER NOT NULL DEFAULT 0,
    "width" INTEGER,
    "height" INTEGER,
    "durationMs" INTEGER,
    "source" TEXT NOT NULL DEFAULT 'UPLOAD',
    "credit" TEXT,
    "creditUrl" TEXT,
    "uploadedById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SocialMedia_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SocialTemplate" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL DEFAULT '',
    "brandId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "format" TEXT NOT NULL DEFAULT 'IMAGE',
    "caption" TEXT,
    "hashtags" TEXT,
    "firstComment" TEXT,
    "link" TEXT,
    "mediaIds" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "SocialTemplate_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SocialSlot" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL DEFAULT '',
    "brandId" TEXT NOT NULL,
    "weekday" INTEGER NOT NULL,
    "minute" INTEGER NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SocialSlot_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SocialSnippet" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL DEFAULT '',
    "brandId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "body" TEXT NOT NULL,
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "SocialSnippet_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SocialNetComment" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL DEFAULT '',
    "brandId" TEXT NOT NULL,
    "profileId" TEXT NOT NULL,
    "externalId" TEXT NOT NULL,
    "postExternalId" TEXT NOT NULL,
    "postUrl" TEXT,
    "postText" TEXT,
    "parentExternalId" TEXT,
    "authorName" TEXT NOT NULL,
    "authorExternalId" TEXT,
    "mine" BOOLEAN NOT NULL DEFAULT false,
    "text" TEXT NOT NULL,
    "postedAt" TIMESTAMP(3) NOT NULL,
    "likes" INTEGER,
    "state" TEXT NOT NULL DEFAULT 'OPEN',
    "doneById" TEXT,
    "doneAt" TIMESTAMP(3),
    "replyText" TEXT,
    "repliedAt" TIMESTAMP(3),
    "repliedById" TEXT,
    "replyExternalId" TEXT,
    "fetchedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SocialNetComment_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "SocialPostTime_postId_idx" ON "SocialPostTime"("postId");

-- CreateIndex
CREATE INDEX "SocialPostTime_userId_startedAt_idx" ON "SocialPostTime"("userId", "startedAt");

-- CreateIndex
CREATE INDEX "SocialPostTime_companyId_idx" ON "SocialPostTime"("companyId");

-- CreateIndex
CREATE INDEX "SocialCommentFile_postId_idx" ON "SocialCommentFile"("postId");

-- CreateIndex
CREATE INDEX "SocialCommentFile_commentId_idx" ON "SocialCommentFile"("commentId");

-- CreateIndex
CREATE INDEX "SocialCommentFile_companyId_idx" ON "SocialCommentFile"("companyId");

-- CreateIndex
CREATE INDEX "SocialMedia_brandId_createdAt_idx" ON "SocialMedia"("brandId", "createdAt");

-- CreateIndex
CREATE INDEX "SocialMedia_companyId_idx" ON "SocialMedia"("companyId");

-- CreateIndex
CREATE INDEX "SocialTemplate_brandId_idx" ON "SocialTemplate"("brandId");

-- CreateIndex
CREATE INDEX "SocialTemplate_companyId_idx" ON "SocialTemplate"("companyId");

-- CreateIndex
CREATE INDEX "SocialSlot_companyId_idx" ON "SocialSlot"("companyId");

-- CreateIndex
CREATE UNIQUE INDEX "SocialSlot_brandId_weekday_minute_key" ON "SocialSlot"("brandId", "weekday", "minute");

-- CreateIndex
CREATE INDEX "SocialSnippet_companyId_idx" ON "SocialSnippet"("companyId");

-- CreateIndex
CREATE UNIQUE INDEX "SocialSnippet_brandId_kind_name_key" ON "SocialSnippet"("brandId", "kind", "name");

-- CreateIndex
CREATE INDEX "SocialNetComment_brandId_state_postedAt_idx" ON "SocialNetComment"("brandId", "state", "postedAt");

-- CreateIndex
CREATE INDEX "SocialNetComment_companyId_idx" ON "SocialNetComment"("companyId");

-- CreateIndex
CREATE UNIQUE INDEX "SocialNetComment_profileId_externalId_key" ON "SocialNetComment"("profileId", "externalId");

-- AddForeignKey
ALTER TABLE "Webhook" ADD CONSTRAINT "Webhook_brandId_fkey" FOREIGN KEY ("brandId") REFERENCES "Brand"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SocialPostTime" ADD CONSTRAINT "SocialPostTime_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SocialPostTime" ADD CONSTRAINT "SocialPostTime_postId_fkey" FOREIGN KEY ("postId") REFERENCES "SocialPost"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SocialPostTime" ADD CONSTRAINT "SocialPostTime_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SocialCommentFile" ADD CONSTRAINT "SocialCommentFile_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SocialCommentFile" ADD CONSTRAINT "SocialCommentFile_postId_fkey" FOREIGN KEY ("postId") REFERENCES "SocialPost"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SocialCommentFile" ADD CONSTRAINT "SocialCommentFile_commentId_fkey" FOREIGN KEY ("commentId") REFERENCES "SocialPostComment"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SocialCommentFile" ADD CONSTRAINT "SocialCommentFile_uploadedById_fkey" FOREIGN KEY ("uploadedById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SocialMedia" ADD CONSTRAINT "SocialMedia_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SocialMedia" ADD CONSTRAINT "SocialMedia_brandId_fkey" FOREIGN KEY ("brandId") REFERENCES "Brand"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SocialMedia" ADD CONSTRAINT "SocialMedia_uploadedById_fkey" FOREIGN KEY ("uploadedById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SocialTemplate" ADD CONSTRAINT "SocialTemplate_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SocialTemplate" ADD CONSTRAINT "SocialTemplate_brandId_fkey" FOREIGN KEY ("brandId") REFERENCES "Brand"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SocialTemplate" ADD CONSTRAINT "SocialTemplate_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SocialSlot" ADD CONSTRAINT "SocialSlot_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SocialSlot" ADD CONSTRAINT "SocialSlot_brandId_fkey" FOREIGN KEY ("brandId") REFERENCES "Brand"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SocialSnippet" ADD CONSTRAINT "SocialSnippet_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SocialSnippet" ADD CONSTRAINT "SocialSnippet_brandId_fkey" FOREIGN KEY ("brandId") REFERENCES "Brand"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SocialNetComment" ADD CONSTRAINT "SocialNetComment_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SocialNetComment" ADD CONSTRAINT "SocialNetComment_brandId_fkey" FOREIGN KEY ("brandId") REFERENCES "Brand"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SocialNetComment" ADD CONSTRAINT "SocialNetComment_profileId_fkey" FOREIGN KEY ("profileId") REFERENCES "BrandProfile"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- The company wall of each new table, and of Webhook (it can now belong to a social project).

CREATE OR REPLACE FUNCTION "mq_wall_Webhook"() RETURNS trigger AS $$
DECLARE c TEXT;
BEGIN
  IF TG_OP = 'UPDATE' AND NEW."companyId" IS DISTINCT FROM OLD."companyId" THEN
    RAISE EXCEPTION 'metriq company wall: a Webhook row cannot move to another company' USING ERRCODE = 'P0420';
  END IF;
  IF NEW."companyId" IS NULL OR NEW."companyId" = '' THEN
    IF c IS NULL AND NEW."brandId" IS NOT NULL THEN SELECT "companyId" INTO c FROM "Brand" WHERE "id" = NEW."brandId"; END IF;
    NEW."companyId" := COALESCE(c, 'company-1');
    c := NULL;
  END IF;
  IF NEW."brandId" IS NOT NULL AND (TG_OP = 'INSERT' OR NEW."brandId" IS DISTINCT FROM OLD."brandId") THEN
    SELECT "companyId" INTO c FROM "Brand" WHERE "id" = NEW."brandId";
    IF c IS NOT NULL AND c <> NEW."companyId" THEN RAISE EXCEPTION 'metriq company wall: Webhook.brandId points at another company' USING ERRCODE = 'P0420'; END IF;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
DROP TRIGGER IF EXISTS "Webhook_company_wall" ON "Webhook";
CREATE TRIGGER "Webhook_company_wall" BEFORE INSERT OR UPDATE ON "Webhook" FOR EACH ROW EXECUTE FUNCTION "mq_wall_Webhook"();

CREATE OR REPLACE FUNCTION "mq_wall_SocialPostTime"() RETURNS trigger AS $$
DECLARE c TEXT;
BEGIN
  IF TG_OP = 'UPDATE' AND NEW."companyId" IS DISTINCT FROM OLD."companyId" THEN
    RAISE EXCEPTION 'metriq company wall: a SocialPostTime row cannot move to another company' USING ERRCODE = 'P0420';
  END IF;
  IF NEW."companyId" IS NULL OR NEW."companyId" = '' THEN
    IF c IS NULL AND NEW."postId" IS NOT NULL THEN SELECT "companyId" INTO c FROM "SocialPost" WHERE "id" = NEW."postId"; END IF;
    IF c IS NULL AND NEW."userId" IS NOT NULL THEN SELECT "companyId" INTO c FROM "User" WHERE "id" = NEW."userId"; END IF;
    NEW."companyId" := COALESCE(c, 'company-1');
    c := NULL;
  END IF;
  IF NEW."postId" IS NOT NULL AND (TG_OP = 'INSERT' OR NEW."postId" IS DISTINCT FROM OLD."postId") THEN
    SELECT "companyId" INTO c FROM "SocialPost" WHERE "id" = NEW."postId";
    IF c IS NOT NULL AND c <> NEW."companyId" THEN RAISE EXCEPTION 'metriq company wall: SocialPostTime.postId points at another company' USING ERRCODE = 'P0420'; END IF;
  END IF;
  IF NEW."userId" IS NOT NULL AND (TG_OP = 'INSERT' OR NEW."userId" IS DISTINCT FROM OLD."userId") THEN
    SELECT "companyId" INTO c FROM "User" WHERE "id" = NEW."userId";
    IF c IS NOT NULL AND c <> NEW."companyId" THEN RAISE EXCEPTION 'metriq company wall: SocialPostTime.userId points at another company' USING ERRCODE = 'P0420'; END IF;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
DROP TRIGGER IF EXISTS "SocialPostTime_company_wall" ON "SocialPostTime";
CREATE TRIGGER "SocialPostTime_company_wall" BEFORE INSERT OR UPDATE ON "SocialPostTime" FOR EACH ROW EXECUTE FUNCTION "mq_wall_SocialPostTime"();

CREATE OR REPLACE FUNCTION "mq_wall_SocialCommentFile"() RETURNS trigger AS $$
DECLARE c TEXT;
BEGIN
  IF TG_OP = 'UPDATE' AND NEW."companyId" IS DISTINCT FROM OLD."companyId" THEN
    RAISE EXCEPTION 'metriq company wall: a SocialCommentFile row cannot move to another company' USING ERRCODE = 'P0420';
  END IF;
  IF NEW."companyId" IS NULL OR NEW."companyId" = '' THEN
    IF c IS NULL AND NEW."postId" IS NOT NULL THEN SELECT "companyId" INTO c FROM "SocialPost" WHERE "id" = NEW."postId"; END IF;
    IF c IS NULL AND NEW."commentId" IS NOT NULL THEN SELECT "companyId" INTO c FROM "SocialPostComment" WHERE "id" = NEW."commentId"; END IF;
    IF c IS NULL AND NEW."uploadedById" IS NOT NULL THEN SELECT "companyId" INTO c FROM "User" WHERE "id" = NEW."uploadedById"; END IF;
    NEW."companyId" := COALESCE(c, 'company-1');
    c := NULL;
  END IF;
  IF NEW."postId" IS NOT NULL AND (TG_OP = 'INSERT' OR NEW."postId" IS DISTINCT FROM OLD."postId") THEN
    SELECT "companyId" INTO c FROM "SocialPost" WHERE "id" = NEW."postId";
    IF c IS NOT NULL AND c <> NEW."companyId" THEN RAISE EXCEPTION 'metriq company wall: SocialCommentFile.postId points at another company' USING ERRCODE = 'P0420'; END IF;
  END IF;
  IF NEW."commentId" IS NOT NULL AND (TG_OP = 'INSERT' OR NEW."commentId" IS DISTINCT FROM OLD."commentId") THEN
    SELECT "companyId" INTO c FROM "SocialPostComment" WHERE "id" = NEW."commentId";
    IF c IS NOT NULL AND c <> NEW."companyId" THEN RAISE EXCEPTION 'metriq company wall: SocialCommentFile.commentId points at another company' USING ERRCODE = 'P0420'; END IF;
  END IF;
  IF NEW."uploadedById" IS NOT NULL AND (TG_OP = 'INSERT' OR NEW."uploadedById" IS DISTINCT FROM OLD."uploadedById") THEN
    SELECT "companyId" INTO c FROM "User" WHERE "id" = NEW."uploadedById";
    IF c IS NOT NULL AND c <> NEW."companyId" THEN RAISE EXCEPTION 'metriq company wall: SocialCommentFile.uploadedById points at another company' USING ERRCODE = 'P0420'; END IF;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
DROP TRIGGER IF EXISTS "SocialCommentFile_company_wall" ON "SocialCommentFile";
CREATE TRIGGER "SocialCommentFile_company_wall" BEFORE INSERT OR UPDATE ON "SocialCommentFile" FOR EACH ROW EXECUTE FUNCTION "mq_wall_SocialCommentFile"();

CREATE OR REPLACE FUNCTION "mq_wall_SocialMedia"() RETURNS trigger AS $$
DECLARE c TEXT;
BEGIN
  IF TG_OP = 'UPDATE' AND NEW."companyId" IS DISTINCT FROM OLD."companyId" THEN
    RAISE EXCEPTION 'metriq company wall: a SocialMedia row cannot move to another company' USING ERRCODE = 'P0420';
  END IF;
  IF NEW."companyId" IS NULL OR NEW."companyId" = '' THEN
    IF c IS NULL AND NEW."brandId" IS NOT NULL THEN SELECT "companyId" INTO c FROM "Brand" WHERE "id" = NEW."brandId"; END IF;
    IF c IS NULL AND NEW."uploadedById" IS NOT NULL THEN SELECT "companyId" INTO c FROM "User" WHERE "id" = NEW."uploadedById"; END IF;
    NEW."companyId" := COALESCE(c, 'company-1');
    c := NULL;
  END IF;
  IF NEW."brandId" IS NOT NULL AND (TG_OP = 'INSERT' OR NEW."brandId" IS DISTINCT FROM OLD."brandId") THEN
    SELECT "companyId" INTO c FROM "Brand" WHERE "id" = NEW."brandId";
    IF c IS NOT NULL AND c <> NEW."companyId" THEN RAISE EXCEPTION 'metriq company wall: SocialMedia.brandId points at another company' USING ERRCODE = 'P0420'; END IF;
  END IF;
  IF NEW."uploadedById" IS NOT NULL AND (TG_OP = 'INSERT' OR NEW."uploadedById" IS DISTINCT FROM OLD."uploadedById") THEN
    SELECT "companyId" INTO c FROM "User" WHERE "id" = NEW."uploadedById";
    IF c IS NOT NULL AND c <> NEW."companyId" THEN RAISE EXCEPTION 'metriq company wall: SocialMedia.uploadedById points at another company' USING ERRCODE = 'P0420'; END IF;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
DROP TRIGGER IF EXISTS "SocialMedia_company_wall" ON "SocialMedia";
CREATE TRIGGER "SocialMedia_company_wall" BEFORE INSERT OR UPDATE ON "SocialMedia" FOR EACH ROW EXECUTE FUNCTION "mq_wall_SocialMedia"();

CREATE OR REPLACE FUNCTION "mq_wall_SocialTemplate"() RETURNS trigger AS $$
DECLARE c TEXT;
BEGIN
  IF TG_OP = 'UPDATE' AND NEW."companyId" IS DISTINCT FROM OLD."companyId" THEN
    RAISE EXCEPTION 'metriq company wall: a SocialTemplate row cannot move to another company' USING ERRCODE = 'P0420';
  END IF;
  IF NEW."companyId" IS NULL OR NEW."companyId" = '' THEN
    IF c IS NULL AND NEW."brandId" IS NOT NULL THEN SELECT "companyId" INTO c FROM "Brand" WHERE "id" = NEW."brandId"; END IF;
    IF c IS NULL AND NEW."createdById" IS NOT NULL THEN SELECT "companyId" INTO c FROM "User" WHERE "id" = NEW."createdById"; END IF;
    NEW."companyId" := COALESCE(c, 'company-1');
    c := NULL;
  END IF;
  IF NEW."brandId" IS NOT NULL AND (TG_OP = 'INSERT' OR NEW."brandId" IS DISTINCT FROM OLD."brandId") THEN
    SELECT "companyId" INTO c FROM "Brand" WHERE "id" = NEW."brandId";
    IF c IS NOT NULL AND c <> NEW."companyId" THEN RAISE EXCEPTION 'metriq company wall: SocialTemplate.brandId points at another company' USING ERRCODE = 'P0420'; END IF;
  END IF;
  IF NEW."createdById" IS NOT NULL AND (TG_OP = 'INSERT' OR NEW."createdById" IS DISTINCT FROM OLD."createdById") THEN
    SELECT "companyId" INTO c FROM "User" WHERE "id" = NEW."createdById";
    IF c IS NOT NULL AND c <> NEW."companyId" THEN RAISE EXCEPTION 'metriq company wall: SocialTemplate.createdById points at another company' USING ERRCODE = 'P0420'; END IF;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
DROP TRIGGER IF EXISTS "SocialTemplate_company_wall" ON "SocialTemplate";
CREATE TRIGGER "SocialTemplate_company_wall" BEFORE INSERT OR UPDATE ON "SocialTemplate" FOR EACH ROW EXECUTE FUNCTION "mq_wall_SocialTemplate"();

CREATE OR REPLACE FUNCTION "mq_wall_SocialSlot"() RETURNS trigger AS $$
DECLARE c TEXT;
BEGIN
  IF TG_OP = 'UPDATE' AND NEW."companyId" IS DISTINCT FROM OLD."companyId" THEN
    RAISE EXCEPTION 'metriq company wall: a SocialSlot row cannot move to another company' USING ERRCODE = 'P0420';
  END IF;
  IF NEW."companyId" IS NULL OR NEW."companyId" = '' THEN
    IF c IS NULL AND NEW."brandId" IS NOT NULL THEN SELECT "companyId" INTO c FROM "Brand" WHERE "id" = NEW."brandId"; END IF;
    NEW."companyId" := COALESCE(c, 'company-1');
    c := NULL;
  END IF;
  IF NEW."brandId" IS NOT NULL AND (TG_OP = 'INSERT' OR NEW."brandId" IS DISTINCT FROM OLD."brandId") THEN
    SELECT "companyId" INTO c FROM "Brand" WHERE "id" = NEW."brandId";
    IF c IS NOT NULL AND c <> NEW."companyId" THEN RAISE EXCEPTION 'metriq company wall: SocialSlot.brandId points at another company' USING ERRCODE = 'P0420'; END IF;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
DROP TRIGGER IF EXISTS "SocialSlot_company_wall" ON "SocialSlot";
CREATE TRIGGER "SocialSlot_company_wall" BEFORE INSERT OR UPDATE ON "SocialSlot" FOR EACH ROW EXECUTE FUNCTION "mq_wall_SocialSlot"();

CREATE OR REPLACE FUNCTION "mq_wall_SocialSnippet"() RETURNS trigger AS $$
DECLARE c TEXT;
BEGIN
  IF TG_OP = 'UPDATE' AND NEW."companyId" IS DISTINCT FROM OLD."companyId" THEN
    RAISE EXCEPTION 'metriq company wall: a SocialSnippet row cannot move to another company' USING ERRCODE = 'P0420';
  END IF;
  IF NEW."companyId" IS NULL OR NEW."companyId" = '' THEN
    IF c IS NULL AND NEW."brandId" IS NOT NULL THEN SELECT "companyId" INTO c FROM "Brand" WHERE "id" = NEW."brandId"; END IF;
    NEW."companyId" := COALESCE(c, 'company-1');
    c := NULL;
  END IF;
  IF NEW."brandId" IS NOT NULL AND (TG_OP = 'INSERT' OR NEW."brandId" IS DISTINCT FROM OLD."brandId") THEN
    SELECT "companyId" INTO c FROM "Brand" WHERE "id" = NEW."brandId";
    IF c IS NOT NULL AND c <> NEW."companyId" THEN RAISE EXCEPTION 'metriq company wall: SocialSnippet.brandId points at another company' USING ERRCODE = 'P0420'; END IF;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
DROP TRIGGER IF EXISTS "SocialSnippet_company_wall" ON "SocialSnippet";
CREATE TRIGGER "SocialSnippet_company_wall" BEFORE INSERT OR UPDATE ON "SocialSnippet" FOR EACH ROW EXECUTE FUNCTION "mq_wall_SocialSnippet"();

CREATE OR REPLACE FUNCTION "mq_wall_SocialNetComment"() RETURNS trigger AS $$
DECLARE c TEXT;
BEGIN
  IF TG_OP = 'UPDATE' AND NEW."companyId" IS DISTINCT FROM OLD."companyId" THEN
    RAISE EXCEPTION 'metriq company wall: a SocialNetComment row cannot move to another company' USING ERRCODE = 'P0420';
  END IF;
  IF NEW."companyId" IS NULL OR NEW."companyId" = '' THEN
    IF c IS NULL AND NEW."brandId" IS NOT NULL THEN SELECT "companyId" INTO c FROM "Brand" WHERE "id" = NEW."brandId"; END IF;
    IF c IS NULL AND NEW."profileId" IS NOT NULL THEN SELECT "companyId" INTO c FROM "BrandProfile" WHERE "id" = NEW."profileId"; END IF;
    NEW."companyId" := COALESCE(c, 'company-1');
    c := NULL;
  END IF;
  IF NEW."brandId" IS NOT NULL AND (TG_OP = 'INSERT' OR NEW."brandId" IS DISTINCT FROM OLD."brandId") THEN
    SELECT "companyId" INTO c FROM "Brand" WHERE "id" = NEW."brandId";
    IF c IS NOT NULL AND c <> NEW."companyId" THEN RAISE EXCEPTION 'metriq company wall: SocialNetComment.brandId points at another company' USING ERRCODE = 'P0420'; END IF;
  END IF;
  IF NEW."profileId" IS NOT NULL AND (TG_OP = 'INSERT' OR NEW."profileId" IS DISTINCT FROM OLD."profileId") THEN
    SELECT "companyId" INTO c FROM "BrandProfile" WHERE "id" = NEW."profileId";
    IF c IS NOT NULL AND c <> NEW."companyId" THEN RAISE EXCEPTION 'metriq company wall: SocialNetComment.profileId points at another company' USING ERRCODE = 'P0420'; END IF;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
DROP TRIGGER IF EXISTS "SocialNetComment_company_wall" ON "SocialNetComment";
CREATE TRIGGER "SocialNetComment_company_wall" BEFORE INSERT OR UPDATE ON "SocialNetComment" FOR EACH ROW EXECUTE FUNCTION "mq_wall_SocialNetComment"();
