-- Abort before any schema change when the partial unique index cannot be built.
-- PostgreSQL raises an exception and rolls back the migration transaction.
DO $$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM "Message"
    WHERE "channel" = 'whatsapp'
      AND "providerMessageId" <> ''
    GROUP BY "channelAccountId", "providerMessageId"
    HAVING COUNT(*) > 1
  ) THEN
    RAISE EXCEPTION 'native WhatsApp hardening migration aborted: duplicate non-empty WhatsApp provider message IDs';
  END IF;
END
$$;

-- AlterTable
ALTER TABLE "WhatsAppEvent"
ADD COLUMN "maxAttempts" INTEGER NOT NULL DEFAULT 5;

-- CreateIndex
CREATE UNIQUE INDEX "Message_whatsapp_channelAccountId_providerMessageId_key"
ON "Message"("channelAccountId", "providerMessageId")
WHERE "channel" = 'whatsapp' AND "providerMessageId" <> '';

-- Keep a terminal send job and its pending UI message in one PostgreSQL trigger transaction.
CREATE FUNCTION "WhatsAppJob_fail_pending_message_fn"()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  UPDATE "Message"
  SET "status" = 'failed'
  WHERE "id" = NEW."payload"->>'messageId'
    AND "channelAccountId" = NEW."accountId"
    AND "channel" = 'whatsapp'
    AND "status" = 'pending';
  RETURN NEW;
END;
$$;

CREATE TRIGGER "WhatsAppJob_fail_pending_message"
AFTER UPDATE OF "status" ON "WhatsAppJob"
FOR EACH ROW
WHEN (NEW."type" = 'send-text' AND NEW."status" = 'failed')
EXECUTE FUNCTION "WhatsAppJob_fail_pending_message_fn"();

RELEASE SAVEPOINT "_WhatsAppWorkerHardening";
