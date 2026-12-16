BEGIN;

ALTER TABLE "OrderFulfillment"
ADD COLUMN "simulatedReference" TEXT,
ADD COLUMN "processedAt" TIMESTAMPTZ(3),
ADD COLUMN "failureCode" TEXT;

CREATE UNIQUE INDEX "OrderFulfillment_simulatedReference_key"
ON "OrderFulfillment" ("simulatedReference");

ALTER TABLE "OrderFulfillment"
ADD CONSTRAINT "OrderFulfillment_result_check"
CHECK (
    (
        "status" = 'QUEUED'
        AND "simulatedReference" IS NULL
        AND "processedAt" IS NULL
        AND "failureCode" IS NULL
    )
    OR
    (
        "status" = 'COMPLETED'
        AND "simulatedReference" IS NOT NULL
        AND "simulatedReference" =
            'simulated-' || "orderId"::text
        AND "processedAt" IS NOT NULL
        AND "failureCode" IS NULL
    )
    OR
    (
        "status" = 'REVIEW_REQUIRED'
        AND "simulatedReference" IS NULL
        AND "processedAt" IS NOT NULL
        AND "failureCode" IS NOT NULL
        AND "failureCode" = 'INVALID_SNAPSHOT'
    )
);

CREATE FUNCTION "protect_fulfillment_transition"()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF TG_OP = 'INSERT' THEN
        IF NEW."status" <> 'QUEUED' THEN
            RAISE EXCEPTION
                'New fulfillment jobs must be queued'
                USING ERRCODE = '23514';
        END IF;
    ELSIF OLD."status" <> 'QUEUED' THEN
        RAISE EXCEPTION
            'Processed fulfillment is immutable'
            USING ERRCODE = '23514';
    END IF;

    RETURN NEW;
END;
$$;

CREATE TRIGGER "OrderFulfillment_transition_guard"
BEFORE INSERT OR UPDATE ON "OrderFulfillment"
FOR EACH ROW
EXECUTE FUNCTION "protect_fulfillment_transition"();

COMMIT;
