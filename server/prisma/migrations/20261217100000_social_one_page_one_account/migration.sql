-- Social workspace, connecting accounts: one page or channel of a network is one account in a company.
--
-- Tied to two accounts, a page's followers and posts would be counted twice in Growth, and a post sent to both
-- would go out on the page twice. The server refuses it; this index makes sure of it when two people connect
-- the same page in the same second.
--
-- An account that is not connected has no "externalId" (NULL), and two NULLs are not equal for a unique index,
-- so every account that exists today is left as it is.
--
-- Rows: should two accounts hold the same page already (the tie is new, so only on a copy used for trying it
-- out), the one tied later lets go of the tie. Its counts and its posts stay. No row leaves the table.

UPDATE "BrandProfile" b
SET "externalId" = NULL, "externalName" = NULL, "connectionId" = NULL, "tokenBox" = NULL, "linkedAt" = NULL
WHERE b."externalId" IS NOT NULL
  AND EXISTS (
    SELECT 1 FROM "BrandProfile" o
    WHERE o."companyId" = b."companyId" AND o."platform" = b."platform" AND o."externalId" = b."externalId"
      AND (COALESCE(o."linkedAt", o."createdAt"), o."id") < (COALESCE(b."linkedAt", b."createdAt"), b."id")
  );

-- CreateIndex
CREATE UNIQUE INDEX "BrandProfile_companyId_platform_externalId_key" ON "BrandProfile"("companyId", "platform", "externalId");
