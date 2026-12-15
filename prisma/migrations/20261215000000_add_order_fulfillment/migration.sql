BEGIN;

CREATE TYPE "FulfillmentStatus" AS ENUM (
    'QUEUED'
);

CREATE TYPE "FulfillmentExecutionMode" AS ENUM (
    'SIMULATED'
);

CREATE TABLE "OrderFulfillment" (
    "orderId" UUID NOT NULL,
    "paymentId" UUID NOT NULL,
    "settlementEventId" UUID NOT NULL,
    "status" "FulfillmentStatus" NOT NULL DEFAULT 'QUEUED',
    "executionMode" "FulfillmentExecutionMode"
        NOT NULL DEFAULT 'SIMULATED',
    "purchaseSnapshot" JSONB NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL
        DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL
        DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "OrderFulfillment_pkey"
        PRIMARY KEY ("orderId"),

    CONSTRAINT "OrderFulfillment_orderId_fkey"
        FOREIGN KEY ("orderId")
        REFERENCES "Order"("id")
        ON DELETE RESTRICT ON UPDATE RESTRICT,

    CONSTRAINT "OrderFulfillment_paymentId_fkey"
        FOREIGN KEY ("paymentId")
        REFERENCES "Payment"("id")
        ON DELETE RESTRICT ON UPDATE RESTRICT,

    CONSTRAINT "OrderFulfillment_settlementEventId_fkey"
        FOREIGN KEY ("settlementEventId")
        REFERENCES "PaymentEvent"("id")
        ON DELETE RESTRICT ON UPDATE RESTRICT
);

CREATE UNIQUE INDEX "OrderFulfillment_paymentId_key"
ON "OrderFulfillment" ("paymentId");

CREATE UNIQUE INDEX "OrderFulfillment_settlementEventId_key"
ON "OrderFulfillment" ("settlementEventId");

CREATE INDEX "OrderFulfillment_status_createdAt_idx"
ON "OrderFulfillment" ("status", "createdAt");


-- Only verified sandbox payments may create fulfillment jobs.

CREATE FUNCTION "validate_order_fulfillment"()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF NOT EXISTS (
        SELECT 1
        FROM "Order" o
        JOIN "Payment" p
          ON p."orderId" = o."id"
        JOIN "PaymentEvent" e
          ON e."id" = p."settlementEventId"
        WHERE o."id" = NEW."orderId"
          AND p."id" = NEW."paymentId"
          AND e."id" = NEW."settlementEventId"
          AND o."mode" = 'PAYABLE'
          AND o."status" = 'PAID'
          AND o."paymentEnvironment" = 'SANDBOX'
          AND p."environment" = 'SANDBOX'
          AND p."purpose" = 'ORDER_PAYMENT'
          AND p."status" = 'SUCCEEDED'
          AND p."customerId" = o."customerId"
          AND p."expectedAmountCents" = o."sellingPriceCents"
          AND p."currency" = o."currency"
          AND e."environment" = 'SANDBOX'
          AND e."source" = 'RECONCILIATION'
          AND e."processingStatus" = 'PROCESSED'
    ) THEN
        RAISE EXCEPTION
            'Fulfillment requires matching settled sandbox payment'
            USING ERRCODE = '23514';
    END IF;

    RETURN NEW;
END;
$$;

CREATE TRIGGER "OrderFulfillment_eligibility_guard"
BEFORE INSERT ON "OrderFulfillment"
FOR EACH ROW
EXECUTE FUNCTION "validate_order_fulfillment"();


-- Prevent changing the identity and purchase snapshot.

CREATE FUNCTION "protect_fulfillment_identity"()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF NEW."orderId" IS DISTINCT FROM OLD."orderId"
       OR NEW."paymentId" IS DISTINCT FROM OLD."paymentId"
       OR NEW."settlementEventId"
            IS DISTINCT FROM OLD."settlementEventId"
       OR NEW."executionMode"
            IS DISTINCT FROM OLD."executionMode"
       OR NEW."purchaseSnapshot"
            IS DISTINCT FROM OLD."purchaseSnapshot"
    THEN
        RAISE EXCEPTION
            'Fulfillment identity is immutable'
            USING ERRCODE = '23514';
    END IF;

    RETURN NEW;
END;
$$;

CREATE TRIGGER "OrderFulfillment_identity_guard"
BEFORE UPDATE ON "OrderFulfillment"
FOR EACH ROW
EXECUTE FUNCTION "protect_fulfillment_identity"();

COMMIT;
