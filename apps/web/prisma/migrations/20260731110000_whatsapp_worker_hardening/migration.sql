SAVEPOINT "_WhatsAppWorkerHardening";

-- Abort before any schema change when the partial unique index cannot be built.
-- The rollback also removes these temporary guard objects, so operators can
-- resolve the duplicate rows and rerun this same migration on the connection.
CREATE TEMP TABLE "_WhatsAppWorkerHardeningGuard" (
    "checked" INTEGER NOT NULL
);

CREATE TEMP TRIGGER "_WhatsAppWorkerHardeningGuard_abort_duplicates"
BEFORE INSERT ON "_WhatsAppWorkerHardeningGuard"
WHEN EXISTS (
    SELECT 1
    FROM "Message"
    WHERE "channel" = 'whatsapp'
      AND "providerMessageId" <> ''
    GROUP BY "channelAccountId", "providerMessageId"
    HAVING COUNT(*) > 1
)
BEGIN
    SELECT RAISE(ROLLBACK, 'native WhatsApp hardening migration aborted: duplicate non-empty WhatsApp provider message IDs');
END;

INSERT INTO "_WhatsAppWorkerHardeningGuard" ("checked") VALUES (1);
DROP TRIGGER "_WhatsAppWorkerHardeningGuard_abort_duplicates";
DROP TABLE "_WhatsAppWorkerHardeningGuard";

-- AlterTable
ALTER TABLE "WhatsAppEvent"
ADD COLUMN "maxAttempts" INTEGER NOT NULL DEFAULT 5;

-- CreateIndex
CREATE UNIQUE INDEX "Message_whatsapp_channelAccountId_providerMessageId_key"
ON "Message"("channelAccountId", "providerMessageId")
WHERE "channel" = 'whatsapp' AND "providerMessageId" <> '';

-- Keep a terminal send job and its pending UI message in one SQLite statement transaction.
CREATE TRIGGER "WhatsAppJob_fail_pending_message"
AFTER UPDATE OF "status" ON "WhatsAppJob"
WHEN NEW."type" = 'send-text' AND NEW."status" = 'failed'
BEGIN
  UPDATE "Message"
  SET "status" = 'failed'
  WHERE "id" = json_extract(NEW."payload", '$.messageId')
    AND "channelAccountId" = NEW."accountId"
    AND "channel" = 'whatsapp'
    AND "status" = 'pending';
END;

RELEASE SAVEPOINT "_WhatsAppWorkerHardening";
