-- Social workspace, a clean start (plan 2026-12-social).
-- A brand is a social project only once someone starts it in the Social workspace. The copy of
-- 16 Dec had turned every brand into a project with its old accounts and planner posts; the social
-- team sets its projects up itself instead.
ALTER TABLE "Brand" ADD COLUMN "socialOn" BOOLEAN NOT NULL DEFAULT false;

-- Projects people started in the Social workspace themselves stay as they are.
UPDATE "Brand" b SET "socialOn" = true
WHERE EXISTS (
  SELECT 1 FROM "AuditLog" a
  WHERE a."action" = 'social.project.create' AND a."entityType" = 'Brand' AND a."entityId" = b."id"
);

-- What the copy put under the other brands leaves Social. The brands themselves stay (Ads, SEO and
-- Content rows hang on them), and so do the old planner's own rows ("MarketingTask").
DELETE FROM "SocialPostEvent" e USING "Brand" b WHERE b."id" = e."brandId" AND NOT b."socialOn";
DELETE FROM "SocialPost" p USING "Brand" b WHERE b."id" = p."brandId" AND NOT b."socialOn";
DELETE FROM "SocialAccountStat" s USING "Brand" b WHERE b."id" = s."brandId" AND NOT b."socialOn";
DELETE FROM "SocialPillar" x USING "Brand" b WHERE b."id" = x."brandId" AND NOT b."socialOn";
DELETE FROM "SocialMember" m USING "Brand" b WHERE b."id" = m."brandId" AND NOT b."socialOn";
DELETE FROM "BrandProfile" p USING "Brand" b WHERE b."id" = p."brandId" AND NOT b."socialOn";
