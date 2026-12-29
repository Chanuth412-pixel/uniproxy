BEGIN;

ALTER TABLE "SupplierPurchase" ADD COLUMN "rejectionReason" TEXT;
ALTER TABLE "SupplierPurchase" DROP CONSTRAINT "SupplierPurchase_status_check";
ALTER TABLE "SupplierPurchase" ADD CONSTRAINT "SupplierPurchase_status_check" CHECK (
    ("status" = 'READY') = ("dispatchStartedAt" IS NULL)
    AND ("status" IN ('CONFIRMED', 'REJECTED')) = ("resolvedAt" IS NOT NULL)
    AND ("status" <> 'CONFIRMED' OR "supplierReference" IS NOT NULL)
    AND ("supplierReference" IS NULL OR "status" IN ('UNKNOWN', 'CONFIRMED'))
    AND ("status" = 'CONFIRMED') = ("actualCostCents" IS NOT NULL)
    AND ("actualCostCents" IS NULL OR "actualCostCents" BETWEEN 1 AND "maximumCostCents")
    AND ("supplierReference" IS NULL OR "supplierReference" ~ '^[A-Za-z0-9._:-]{1,128}$')
    AND ("rejectionReason" IS NULL OR ("status" = 'REJECTED' AND "rejectionReason" IN ('INSUFFICIENT_BALANCE', 'STOCK_UNAVAILABLE', 'SUPPLIER_REJECTED')))
    AND ("resolvedAt" IS NULL OR "resolvedAt" >= "dispatchStartedAt")
);

CREATE OR REPLACE FUNCTION "protect_supplier_purchase"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF TG_OP = 'DELETE' THEN
        RAISE EXCEPTION 'Supplier purchase records are durable' USING ERRCODE = '23514';
    ELSIF TG_OP = 'INSERT' THEN
        IF NEW."status" <> 'READY' OR NOT EXISTS (
            SELECT 1 FROM "OrderFulfillment" f JOIN "Order" o ON o."id" = f."orderId"
            WHERE f."orderId" = NEW."orderId" AND f."status" = 'COMPLETED'
                AND f."executionMode" = 'SIMULATED' AND o."paymentEnvironment" = 'SANDBOX'
                AND o."pricingSource" = 'CATPROXIES_LISTED_PRICE'
                AND NEW."maximumCostCents" <= o."sellingPriceCents"
        ) THEN
            RAISE EXCEPTION 'Supplier rehearsal requires completed sandbox fulfillment' USING ERRCODE = '23514';
        END IF;
    ELSIF NEW."orderId" IS DISTINCT FROM OLD."orderId"
        OR NEW."idempotencyKey" IS DISTINCT FROM OLD."idempotencyKey"
        OR NEW."maximumCostCents" IS DISTINCT FROM OLD."maximumCostCents"
        OR NEW."requestSnapshot" IS DISTINCT FROM OLD."requestSnapshot"
        OR NEW."createdAt" IS DISTINCT FROM OLD."createdAt"
        OR (OLD."dispatchStartedAt" IS NOT NULL AND NEW."dispatchStartedAt" IS DISTINCT FROM OLD."dispatchStartedAt")
        OR (OLD."supplierReference" IS NOT NULL AND NEW."supplierReference" IS DISTINCT FROM OLD."supplierReference")
        OR NOT (
            (OLD."status" = 'READY' AND NEW."status" = 'DISPATCHING')
            OR (OLD."status" = 'DISPATCHING' AND NEW."status" IN ('UNKNOWN', 'CONFIRMED', 'REJECTED'))
            OR (OLD."status" = 'UNKNOWN' AND NEW."status" IN ('CONFIRMED', 'REJECTED'))
            OR (OLD."status" = 'UNKNOWN' AND NEW."status" = 'UNKNOWN' AND OLD."supplierReference" IS NULL AND NEW."supplierReference" IS NOT NULL)
        )
    THEN
        RAISE EXCEPTION 'Invalid supplier purchase transition' USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
END;
$$;

COMMIT;
