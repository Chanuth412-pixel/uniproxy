BEGIN;

ALTER TYPE "PaymentEventSource" ADD VALUE 'RECOVERY';

ALTER TABLE "Order" DROP CONSTRAINT "Order_supplier_pricing_check";
ALTER TABLE "Order" ADD CONSTRAINT "Order_supplier_pricing_check" CHECK (
    "pricingSource" <> 'CATPROXIES_LISTED_PRICE'
    OR (
        "mode" = 'PAYABLE' AND "paymentEnvironment" IS NOT NULL
        AND "supplierPackageId" IS NOT NULL AND btrim("supplierPackageId") <> ''
    )
);

-- A provider status lookup can prove the invoice exists without returning its hosted URL.
ALTER TABLE "PaymentAttempt" DROP CONSTRAINT "PaymentAttempt_invoice_check";
ALTER TABLE "PaymentAttempt" ADD CONSTRAINT "PaymentAttempt_invoice_check" CHECK (
    ("creationStatus" = 'CREATED' AND "providerInvoiceId" IS NOT NULL AND btrim("providerInvoiceId") <> ''
        AND "invoiceCreatedAt" IS NOT NULL AND ("invoiceUrl" IS NOT NULL
            OR ("environment" = 'PRODUCTION' AND "lastReconciledAt" IS NOT NULL)))
    OR ("creationStatus" <> 'CREATED' AND "providerInvoiceId" IS NULL AND "invoiceUrl" IS NULL AND "invoiceCreatedAt" IS NULL)
);

ALTER TABLE "Payment" DROP CONSTRAINT "Payment_delivery_suspension_check";
ALTER TABLE "Payment" ADD CONSTRAINT "Payment_delivery_suspension_check" CHECK (
    "deliverySuspendedAt" IS NULL OR (
        "purpose" = 'ORDER_PAYMENT' AND "status" = 'SUCCEEDED'
        AND "completedAt" IS NOT NULL AND "deliverySuspendedAt" >= "completedAt"
    )
);

COMMIT;
