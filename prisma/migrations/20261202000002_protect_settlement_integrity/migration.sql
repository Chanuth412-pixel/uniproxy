
BEGIN;

-- Successful direct payments must have a paid order.
-- This check runs at the end of the transaction.

CREATE FUNCTION "check_successful_order_payment"()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF EXISTS (
        SELECT 1
        FROM "Payment" p
        WHERE p."id" = NEW."id"
          AND p."purpose" = 'ORDER_PAYMENT'
          AND p."status" = 'SUCCEEDED'
          AND NOT EXISTS (
              SELECT 1
              FROM "Order" o
              WHERE o."id" = p."orderId"
                AND o."status"::text = 'PAID'
          )
    ) THEN
        RAISE EXCEPTION
            'Successful payment requires a paid order'
            USING ERRCODE = '23514';
    END IF;

    RETURN NEW;
END;
$$;

CREATE CONSTRAINT TRIGGER "Payment_paid_order_guard"
AFTER INSERT OR UPDATE ON "Payment"
DEFERRABLE INITIALLY DEFERRED
FOR EACH ROW
EXECUTE FUNCTION "check_successful_order_payment"();


-- Protect completed direct payments.

CREATE FUNCTION "protect_settled_payment"()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF OLD."purpose" = 'ORDER_PAYMENT'
       AND OLD."status" = 'SUCCEEDED' THEN

        IF TG_OP = 'DELETE' THEN
            RAISE EXCEPTION
                'Settled payment cannot be deleted'
                USING ERRCODE = '23514';
        END IF;

        IF NEW."status" IS DISTINCT FROM OLD."status"
           OR NEW."settlementEventId"
              IS DISTINCT FROM OLD."settlementEventId" THEN
            RAISE EXCEPTION
                'Settlement identity is immutable'
                USING ERRCODE = '23514';
        END IF;

    END IF;

    IF TG_OP = 'DELETE' THEN
        RETURN OLD;
    END IF;

    RETURN NEW;
END;
$$;

CREATE TRIGGER "Payment_settlement_guard"
BEFORE UPDATE OR DELETE ON "Payment"
FOR EACH ROW
EXECUTE FUNCTION "protect_settled_payment"();


-- Prevent paid orders from returning to an unpaid state.

CREATE FUNCTION "protect_paid_order_status"()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF OLD."status"::text = 'PAID'
       AND NEW."status"::text <> 'PAID' THEN
        RAISE EXCEPTION
            'Paid order status cannot be reversed'
            USING ERRCODE = '23514';
    END IF;

    RETURN NEW;
END;
$$;

CREATE TRIGGER "Order_paid_status_immutable"
BEFORE UPDATE OF "status" ON "Order"
FOR EACH ROW
EXECUTE FUNCTION "protect_paid_order_status"();


-- Protect reconciliation evidence used for settlement.

CREATE FUNCTION "protect_settlement_evidence"()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF EXISTS (
        SELECT 1
        FROM "Payment" p
        WHERE p."settlementEventId" = OLD."id"
          AND p."purpose" = 'ORDER_PAYMENT'
          AND p."status" = 'SUCCEEDED'
    ) AND (
        NEW."processingStatus"
            IS DISTINCT FROM OLD."processingStatus"
        OR NEW."processedAt"
            IS DISTINCT FROM OLD."processedAt"
        OR NEW."providerPaymentRecordId"
            IS DISTINCT FROM OLD."providerPaymentRecordId"
    ) THEN
        RAISE EXCEPTION
            'Settlement evidence is immutable'
            USING ERRCODE = '23514';
    END IF;

    RETURN NEW;
END;
$$;

CREATE TRIGGER "PaymentEvent_settlement_guard"
BEFORE UPDATE ON "PaymentEvent"
FOR EACH ROW
EXECUTE FUNCTION "protect_settlement_evidence"();


-- Protect provider verification used for settlement.

CREATE FUNCTION "protect_settled_provider_payment"()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF EXISTS (
        SELECT 1
        FROM "Payment" p
        JOIN "PaymentEvent" e
          ON e."id" = p."settlementEventId"
        WHERE e."providerPaymentRecordId" = OLD."id"
          AND p."purpose" = 'ORDER_PAYMENT'
          AND p."status" = 'SUCCEEDED'
    ) AND (
        NEW."verificationStatus"
            IS DISTINCT FROM OLD."verificationStatus"
        OR NEW."providerStatus"
            IS DISTINCT FROM OLD."providerStatus"
        OR NEW."amountSnapshot"
            IS DISTINCT FROM OLD."amountSnapshot"
        OR NEW."refundedAt"
            IS DISTINCT FROM OLD."refundedAt"
    ) THEN
        RAISE EXCEPTION
            'Settled provider payment is immutable'
            USING ERRCODE = '23514';
    END IF;

    RETURN NEW;
END;
$$;

CREATE TRIGGER "ProviderPayment_settlement_guard"
BEFORE UPDATE ON "ProviderPayment"
FOR EACH ROW
EXECUTE FUNCTION "protect_settled_provider_payment"();

COMMIT;
