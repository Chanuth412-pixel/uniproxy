BEGIN;

ALTER TABLE "PaymentEvent" ADD COLUMN "retryCount" INTEGER NOT NULL DEFAULT 0,
    ADD COLUMN "retryAfter" TIMESTAMPTZ(3),
    ADD CONSTRAINT "PaymentEvent_retry_count_check" CHECK ("retryCount" BETWEEN 0 AND 6);

CREATE INDEX "PaymentEvent_reconciliation_due_idx"
    ON "PaymentEvent" ("environment", "source", "processingStatus", "retryAfter");

COMMIT;
