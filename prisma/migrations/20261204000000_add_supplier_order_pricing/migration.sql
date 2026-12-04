BEGIN;

ALTER TYPE "OrderPricingSource"
ADD VALUE 'CATPROXIES_LISTED_PRICE';

ALTER TABLE "Order"
ADD CONSTRAINT "Order_supplier_pricing_check"
CHECK (
    "pricingSource"::text <> 'CATPROXIES_LISTED_PRICE'
    OR (
        "mode" = 'PAYABLE'
        AND "paymentEnvironment"
            IS NOT DISTINCT FROM 'SANDBOX'::"PaymentEnvironment"
        AND "supplierPackageId" IS NOT NULL
        AND btrim("supplierPackageId") <> ''
    )
);

COMMIT;