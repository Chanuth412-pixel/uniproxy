BEGIN;

CREATE TYPE "OrderProductType" AS ENUM ('DATACENTER', 'IPV6');
CREATE TYPE "OrderStatus" AS ENUM ('TEST');
CREATE TYPE "OrderPricingSource" AS ENUM ('TEMPORARY_CATALOG');

CREATE TABLE "Order" (
    "id" UUID NOT NULL,
    "reference" VARCHAR(40) NOT NULL,
    "customerId" UUID NOT NULL,
    "productType" "OrderProductType" NOT NULL,
    "packageId" VARCHAR(64) NOT NULL,
    "packageName" VARCHAR(120) NOT NULL,
    "supplierPackageId" TEXT,
    "supplierOrderId" TEXT,
    "configuration" JSONB NOT NULL,
    "durationDays" INTEGER NOT NULL,
    "bandwidthGb" INTEGER NOT NULL,
    "ipQuantity" INTEGER,
    "countryAllocation" JSONB NOT NULL,
    "addOns" JSONB NOT NULL,
    "catalogBasePriceCents" INTEGER NOT NULL,
    "markupPercent" DECIMAL(65, 30) NOT NULL,
    "sellingPriceCents" INTEGER NOT NULL,
    "currency" CHAR(3) NOT NULL DEFAULT 'USD',
    "status" "OrderStatus" NOT NULL DEFAULT 'TEST',
    "pricingSource" "OrderPricingSource" NOT NULL DEFAULT 'TEMPORARY_CATALOG',
    "idempotencyKey" UUID NOT NULL,
    "requestFingerprint" CHAR(64) NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "Order_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "Order_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "Order_pricing_check" CHECK (
        "catalogBasePriceCents" > 0 AND "sellingPriceCents" >= 1000 AND
        "sellingPriceCents" >= "catalogBasePriceCents" AND "markupPercent" BETWEEN 0 AND 10000 AND "currency" = 'USD'
    ),
    CONSTRAINT "Order_config_check" CHECK (
        "durationDays" > 0 AND "bandwidthGb" >= 0 AND
        jsonb_typeof("configuration") = 'object' AND jsonb_typeof("countryAllocation") = 'object' AND jsonb_typeof("addOns") = 'array' AND
        (
            ("productType" = 'DATACENTER' AND "ipQuantity" IS NOT NULL AND "ipQuantity" > 0 AND "countryAllocation" <> '{}'::jsonb) OR
            ("productType" = 'IPV6' AND "ipQuantity" IS NULL AND "countryAllocation" = '{}'::jsonb AND "addOns" = '[]'::jsonb)
        )
    ),
    CONSTRAINT "Order_test_check" CHECK ("status" <> 'TEST' OR "supplierOrderId" IS NULL)
);

CREATE UNIQUE INDEX "Order_reference_key" ON "Order"("reference");
CREATE UNIQUE INDEX "Order_supplierOrderId_key" ON "Order"("supplierOrderId");
CREATE UNIQUE INDEX "Order_customerId_idempotencyKey_key" ON "Order"("customerId", "idempotencyKey");
CREATE INDEX "Order_customerId_createdAt_id_idx" ON "Order"("customerId", "createdAt" DESC, "id" DESC);

COMMIT;
