ALTER TABLE "Message"
DROP COLUMN "translatedAt",
DROP COLUMN "translationSourceHash",
DROP COLUMN "translatedLanguage",
DROP COLUMN "translatedText";

DROP TABLE "ConversationUserState";
DROP INDEX "Conversation_tenantId_id_key";
