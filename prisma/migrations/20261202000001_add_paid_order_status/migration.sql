
BEGIN;

ALTER TYPE "OrderStatus" ADD VALUE 'PAID';

ALTER TABLE "Payment"
ADD COLUMN "settlementEventId" UUID;

CREATE UNIQUE INDEX "Payment_settlementEventId_key"
ON "Payment"("settlementEventId");

ALTER TABLE "Payment"
ADD CONSTRAINT "Payment_settlementEventId_fkey"
FOREIGN KEY ("settlementEventId")
REFERENCES "PaymentEvent"("id")
ON DELETE RESTRICT
ON UPDATE RESTRICT;

ALTER TABLE "Payment"
ADD CONSTRAINT "Payment_order_settlement_evidence_check"
CHECK (
    "purpose" <> 'ORDER_PAYMENT'
    OR "status" <> 'SUCCEEDED'
    OR "settlementEventId" IS NOT NULL
);

CREATE FUNCTION "protect_paid_order"()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF NEW."status"::text = 'PAID' THEN

        IF NEW."mode" <> 'PAYABLE' THEN
            RAISE EXCEPTION
                'Only payable orders can become paid'
                USING ERRCODE = '23514';
        END IF;

        PERFORM 1
        FROM "Payment" p
        JOIN "PaymentEvent" e
          ON e."id" = p."settlementEventId"
        JOIN "ProviderPayment" pp
          ON pp."id" = e."providerPaymentRecordId"
        JOIN "PaymentAttempt" a
          ON a."id" = pp."attemptId"
        WHERE p."orderId" = NEW."id"
          AND p."customerId" = NEW."customerId"
          AND p."environment" = NEW."paymentEnvironment"
          AND p."purpose" = 'ORDER_PAYMENT'
          AND p."status" = 'SUCCEEDED'
          AND p."completedAt" IS NOT NULL
          AND p."expectedAmountCents" = NEW."sellingPriceCents"
          AND p."currency" = NEW."currency"
          AND e."environment" = p."environment"
          AND e."source" = 'RECONCILIATION'
          AND e."processingStatus" = 'PROCESSED'
          AND e."payload"->>'payment_status' = 'finished'
          AND pp."environment" = p."environment"
          AND pp."verificationStatus" = 'VERIFIED'
          AND pp."providerStatus" = 'finished'
          AND a."paymentId" = p."id"
          AND a."creationStatus" = 'CREATED'
        FOR SHARE OF p, e, pp, a;

        IF NOT FOUND THEN
            RAISE EXCEPTION
                'Paid order requires successful payment evidence'
                USING ERRCODE = '23514';
        END IF;

    END IF;

    RETURN NEW;
END;
$$;

CREATE TRIGGER "Order_paid_status_guard"
BEFORE INSERT OR UPDATE OF "status" ON "Order"
FOR EACH ROW
EXECUTE FUNCTION "protect_paid_order"();

COMMIT;
