-- The live link of a project file (Dec 2026): the address where it can be seen once it is live, asked for
-- when it is put live and shown as a link on its row. One new empty column, so nothing changes for what is there.
ALTER TABLE "PmFile" ADD COLUMN "liveUrl" TEXT;
