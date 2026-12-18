-- Pins in chat (Dec 2026).
-- A message pinned in its chat (everyone in the chat sees it in the pinned bar), and a chat pinned
-- to the top of one person's own chat list. Only new columns on existing chat tables, so no new
-- company wall is needed (those tables already have theirs).

-- AlterTable
ALTER TABLE "ChatConversation" ADD COLUMN     "pinsVersion" INTEGER NOT NULL DEFAULT 0;

-- AlterTable
ALTER TABLE "ChatMember" ADD COLUMN     "pinnedAt" TIMESTAMP(3);

-- AlterTable
ALTER TABLE "ChatMessage" ADD COLUMN     "pinnedAt" TIMESTAMP(3),
ADD COLUMN     "pinnedById" TEXT;

-- CreateIndex
CREATE INDEX "ChatMessage_conversationId_pinnedAt_idx" ON "ChatMessage"("conversationId", "pinnedAt");
