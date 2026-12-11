-- Two corrections to what 20261216090000_social_workspace copied into the Social workspace. Only rows are changed.

-- A post of the old Social Planner marked "Scheduled" with no day was copied as a scheduled post with no time:
-- it showed on no calendar. It is a draft until someone gives it a time.
UPDATE "SocialPost"
SET "stage" = 'DRAFT'
WHERE "legacyTaskId" IS NOT NULL AND "stage" = 'SCHEDULED' AND "scheduledAt" IS NULL;

-- A brand's owner runs its project. An owner who is also in the social team was copied first as a member of the
-- team, and stayed one.
UPDATE "SocialMember" m
SET "role" = 'MANAGER'
FROM "Brand" b
WHERE b."id" = m."brandId" AND b."companyId" = m."companyId" AND b."ownerId" = m."userId" AND m."role" = 'MEMBER';
