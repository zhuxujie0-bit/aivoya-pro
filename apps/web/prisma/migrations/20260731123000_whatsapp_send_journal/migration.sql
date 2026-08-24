-- Record the outbound ambiguity boundary before invoking the provider.
ALTER TABLE "Message" ADD COLUMN "sendAttemptToken" TEXT;
ALTER TABLE "Message" ADD COLUMN "sendStartedAt" TIMESTAMP(3);
ALTER TABLE "Message" ADD COLUMN "sendReviewRequiredAt" TIMESTAMP(3);

-- A provider-accepted row from the previous worker already crossed the
-- external boundary and still owes atomic job completion/counter accounting.
UPDATE "Message"
SET "sendAttemptToken" = 'legacy-provider-accepted:' || "id",
    "sendStartedAt" = COALESCE("sentAt", "createdAt")
WHERE "channel" = 'whatsapp'
  AND "direction" = 'outgoing'
  AND "status" = 'provider-accepted'
  AND "providerMessageId" <> ''
  AND "sendAttemptToken" IS NULL;
