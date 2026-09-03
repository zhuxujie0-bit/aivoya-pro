-- Persist per-user Unibox state and one content-addressed translation cache entry per message.
CREATE UNIQUE INDEX "Conversation_tenantId_id_key" ON "Conversation"("tenantId", "id");

CREATE TABLE "ConversationUserState" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "conversationId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "starred" BOOLEAN NOT NULL DEFAULT false,
    "readAt" TIMESTAMP(3),
    "archivedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ConversationUserState_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "ConversationUserState_conversationId_userId_key" ON "ConversationUserState"("conversationId", "userId");
CREATE INDEX "ConversationUserState_tenantId_userId_starred_idx" ON "ConversationUserState"("tenantId", "userId", "starred");
CREATE INDEX "ConversationUserState_tenantId_userId_archivedAt_idx" ON "ConversationUserState"("tenantId", "userId", "archivedAt");

ALTER TABLE "ConversationUserState"
ADD CONSTRAINT "ConversationUserState_tenantId_conversationId_fkey"
FOREIGN KEY ("tenantId", "conversationId") REFERENCES "Conversation"("tenantId", "id")
ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "Message"
ADD COLUMN "translatedText" TEXT,
ADD COLUMN "translatedLanguage" TEXT,
ADD COLUMN "translationSourceHash" TEXT,
ADD COLUMN "translatedAt" TIMESTAMP(3);
