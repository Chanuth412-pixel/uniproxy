BEGIN;

ALTER TABLE "Payment" ADD COLUMN "deliverySuspendedAt" TIMESTAMPTZ(3);

ALTER TABLE "Payment" ADD CONSTRAINT "Payment_delivery_suspension_check" CHECK (
    "deliverySuspendedAt" IS NULL OR (
        "environment" = 'SANDBOX' AND "purpose" = 'ORDER_PAYMENT' AND "status" = 'SUCCEEDED'
        AND "completedAt" IS NOT NULL AND "deliverySuspendedAt" >= "completedAt"
    )
);

UPDATE "Payment" p SET "deliverySuspendedAt" = GREATEST(CURRENT_TIMESTAMP, p."completedAt")
WHERE p."environment" = 'SANDBOX' AND p."purpose" = 'ORDER_PAYMENT' AND p."status" = 'SUCCEEDED'
    AND EXISTS (
        SELECT 1 FROM "PaymentEvent" settled JOIN "PaymentEvent" refund
            ON refund."providerPaymentRecordId" = settled."providerPaymentRecordId"
        WHERE settled."id" = p."settlementEventId" AND refund."environment" = 'SANDBOX'
            AND refund."source" = 'RECONCILIATION' AND refund."payload"->>'payment_status' = 'refunded'
    );

CREATE FUNCTION "protect_payment_delivery_suspension"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF OLD."deliverySuspendedAt" IS NOT NULL AND NEW."deliverySuspendedAt" IS DISTINCT FROM OLD."deliverySuspendedAt" THEN
        RAISE EXCEPTION 'Payment delivery suspension is immutable' USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
END;
$$;

CREATE TRIGGER "Payment_delivery_suspension_guard" BEFORE UPDATE ON "Payment"
FOR EACH ROW EXECUTE FUNCTION "protect_payment_delivery_suspension"();

CREATE FUNCTION "protect_payable_order_snapshot"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF OLD."mode" = 'PAYABLE' AND
        (to_jsonb(NEW) - 'status' - 'updatedAt') IS DISTINCT FROM (to_jsonb(OLD) - 'status' - 'updatedAt') THEN
        RAISE EXCEPTION 'Payable order snapshot is immutable' USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
END;
$$;

CREATE TRIGGER "Order_payable_snapshot_guard" BEFORE UPDATE ON "Order"
FOR EACH ROW EXECUTE FUNCTION "protect_payable_order_snapshot"();

ALTER TABLE "OrderFulfillment" DROP CONSTRAINT "OrderFulfillment_result_check";
ALTER TABLE "OrderFulfillment" ADD CONSTRAINT "OrderFulfillment_result_check" CHECK (
    ("status" = 'QUEUED' AND "simulatedReference" IS NULL AND "processedAt" IS NULL AND "failureCode" IS NULL)
    OR ("status" = 'COMPLETED' AND "simulatedReference" IS NOT NULL
        AND "simulatedReference" = 'simulated-' || "orderId"::text AND "processedAt" IS NOT NULL AND "failureCode" IS NULL)
    OR ("status" = 'REVIEW_REQUIRED' AND "simulatedReference" IS NULL AND "processedAt" IS NOT NULL
        AND "failureCode" IS NOT NULL AND "failureCode" IN ('INVALID_SNAPSHOT', 'PAYMENT_REFUNDED'))
);

-- Revisit older callbacks once the stored invoice matches both identifiers.
UPDATE "PaymentEvent" e SET "processingStatus" = 'PENDING', "reasonCode" = NULL, "processedAt" = NULL
WHERE e."environment" = 'SANDBOX' AND e."source" = 'IPN'
    AND e."processingStatus" = 'REVIEW_REQUIRED' AND e."reasonCode" = 'invoice_not_found'
    AND EXISTS (
        SELECT 1 FROM "PaymentAttempt" a WHERE a."environment" = e."environment"
            AND a."creationStatus" = 'CREATED' AND a."reference" = e."attemptReference"
            AND a."providerInvoiceId" = e."providerInvoiceId"
    );

COMMIT;
