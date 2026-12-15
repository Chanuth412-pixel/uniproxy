BEGIN;

CREATE TYPE "SupplierPurchaseStatus" AS ENUM ('READY', 'DISPATCHING', 'UNKNOWN', 'CONFIRMED', 'REJECTED');

CREATE TABLE "SupplierPurchase" (
    "orderId" UUID PRIMARY KEY REFERENCES "OrderFulfillment"("orderId") ON DELETE RESTRICT ON UPDATE RESTRICT,
    "idempotencyKey" TEXT NOT NULL UNIQUE,
    "status" "SupplierPurchaseStatus" NOT NULL DEFAULT 'READY',
    "maximumCostCents" INTEGER NOT NULL,
    "requestSnapshot" JSONB NOT NULL,
    "supplierReference" TEXT UNIQUE,
    "actualCostCents" INTEGER,
    "dispatchStartedAt" TIMESTAMPTZ(3),
    "resolvedAt" TIMESTAMPTZ(3),
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "SupplierPurchase_identity_check" CHECK (
        "idempotencyKey" = 'uniproxy-' || "orderId"::text
        AND "maximumCostCents" > 0
        AND jsonb_typeof("requestSnapshot") = 'object'
    ),
    CONSTRAINT "SupplierPurchase_status_check" CHECK (
        ("status" = 'READY') = ("dispatchStartedAt" IS NULL)
        AND ("status" IN ('CONFIRMED', 'REJECTED')) = ("resolvedAt" IS NOT NULL)
        AND ("status" = 'CONFIRMED') = ("supplierReference" IS NOT NULL)
        AND ("status" = 'CONFIRMED') = ("actualCostCents" IS NOT NULL)
        AND ("actualCostCents" IS NULL OR "actualCostCents" BETWEEN 1 AND "maximumCostCents")
        AND ("supplierReference" IS NULL OR "supplierReference" ~ '^[A-Za-z0-9._:-]{1,128}$')
        AND ("resolvedAt" IS NULL OR "resolvedAt" >= "dispatchStartedAt")
    )
);

CREATE INDEX "SupplierPurchase_status_dispatchStartedAt_idx" ON "SupplierPurchase" ("status", "dispatchStartedAt");

CREATE FUNCTION "protect_supplier_purchase"() RETURNS trigger LANGUAGE plpgsql AS $$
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
        OR NOT (
            (OLD."status" = 'READY' AND NEW."status" = 'DISPATCHING')
            OR (OLD."status" = 'DISPATCHING' AND NEW."status" IN ('UNKNOWN', 'CONFIRMED', 'REJECTED'))
            OR (OLD."status" = 'UNKNOWN' AND NEW."status" IN ('CONFIRMED', 'REJECTED'))
        )
    THEN
        RAISE EXCEPTION 'Invalid supplier purchase transition' USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
END;
$$;

CREATE TRIGGER "SupplierPurchase_write_guard"
BEFORE INSERT OR UPDATE OR DELETE ON "SupplierPurchase"
FOR EACH ROW EXECUTE FUNCTION "protect_supplier_purchase"();

COMMIT;
