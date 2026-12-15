-- Which of Metriq's addresses a browser registered its pop-ups on (the move from pulsetrack.online to
-- metriqofficial.com, Dec 2026). Empty for every registration made before: those are on the old address.
-- One new column that may be empty; no row is changed.
ALTER TABLE "PushSubscription" ADD COLUMN "site" TEXT;
