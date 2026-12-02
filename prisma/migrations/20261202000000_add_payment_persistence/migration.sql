BEGIN;

ALTER TYPE "OrderStatus" ADD VALUE 'AWAITING_PAYMENT';
CREATE TYPE "OrderMode" AS ENUM ('TEST', 'PAYABLE');
CREATE TYPE "PaymentEnvironment" AS ENUM ('SANDBOX', 'PRODUCTION');
CREATE TYPE "PaymentPurpose" AS ENUM ('WALLET_DEPOSIT', 'ORDER_PAYMENT');
CREATE TYPE "PaymentStatus" AS ENUM ('PENDING', 'REVIEW_REQUIRED', 'SUCCEEDED', 'CLOSED_UNPAID', 'REFUNDED');
CREATE TYPE "InvoiceCreationStatus" AS ENUM ('PREPARED', 'REQUESTING', 'CREATED', 'UNKNOWN', 'REJECTED');
CREATE TYPE "ProviderPaymentStatus" AS ENUM ('waiting', 'confirming', 'confirmed', 'sending', 'partially_paid', 'finished', 'failed', 'refunded', 'expired');
CREATE TYPE "PaymentVerificationStatus" AS ENUM ('PENDING', 'VERIFIED', 'REVIEW_REQUIRED');
CREATE TYPE "PaymentEventSource" AS ENUM ('IPN', 'RECONCILIATION');
CREATE TYPE "PaymentEventStatus" AS ENUM ('PENDING', 'PROCESSED', 'REVIEW_REQUIRED');

-- The default backfills every existing order as TEST.
ALTER TABLE "Order"
  ADD COLUMN "mode" "OrderMode" NOT NULL DEFAULT 'TEST',
  ADD COLUMN "paymentEnvironment" "PaymentEnvironment",
  ADD CONSTRAINT "Order_mode_check" CHECK (
    ("mode" = 'TEST' AND "status"::text = 'TEST' AND "paymentEnvironment" IS NULL AND "supplierOrderId" IS NULL)
    OR ("mode" = 'PAYABLE' AND "status"::text <> 'TEST' AND "paymentEnvironment" IS NOT NULL)
  );

CREATE TABLE "Payment" (
  "id" UUID NOT NULL PRIMARY KEY,
  "reference" VARCHAR(40) NOT NULL,
  "customerId" UUID NOT NULL,
  "purpose" "PaymentPurpose" NOT NULL,
  "orderId" UUID,
  "environment" "PaymentEnvironment" NOT NULL,
  "expectedAmountCents" INTEGER NOT NULL,
  "currency" CHAR(3) NOT NULL DEFAULT 'USD',
  "status" "PaymentStatus" NOT NULL DEFAULT 'PENDING',
  "idempotencyKey" UUID NOT NULL,
  "requestFingerprint" CHAR(64) NOT NULL,
  "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "completedAt" TIMESTAMPTZ(3),
  CONSTRAINT "Payment_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT "Payment_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "Order"("id") ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT "Payment_amount_check" CHECK ("expectedAmountCents" > 0 AND "currency" = 'USD'),
  CONSTRAINT "Payment_purpose_check" CHECK (("purpose" = 'ORDER_PAYMENT') = ("orderId" IS NOT NULL)),
  CONSTRAINT "Payment_fingerprint_check" CHECK ("requestFingerprint" ~ '^[0-9a-f]{64}$'),
  CONSTRAINT "Payment_completion_check" CHECK ("status" <> 'SUCCEEDED' OR "completedAt" IS NOT NULL)
);
CREATE UNIQUE INDEX "Payment_reference_key" ON "Payment"("reference");
CREATE UNIQUE INDEX "Payment_orderId_key" ON "Payment"("orderId");
CREATE UNIQUE INDEX "Payment_id_environment_key" ON "Payment"("id", "environment");
CREATE UNIQUE INDEX "Payment_customerId_environment_idempotencyKey_key" ON "Payment"("customerId", "environment", "idempotencyKey");
CREATE INDEX "Payment_customerId_environment_createdAt_id_idx" ON "Payment"("customerId", "environment", "createdAt" DESC, "id" DESC);

CREATE TABLE "PaymentAttempt" (
  "id" UUID NOT NULL PRIMARY KEY,
  "reference" VARCHAR(40) NOT NULL,
  "paymentId" UUID NOT NULL,
  "environment" "PaymentEnvironment" NOT NULL,
  "attemptNumber" INTEGER NOT NULL,
  "idempotencyKey" UUID NOT NULL,
  "requestFingerprint" CHAR(64) NOT NULL,
  "creationStatus" "InvoiceCreationStatus" NOT NULL DEFAULT 'PREPARED',
  "providerInvoiceId" TEXT,
  "invoiceUrl" TEXT,
  "requestSnapshot" JSONB NOT NULL,
  "lastErrorCode" VARCHAR(64),
  "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "requestStartedAt" TIMESTAMPTZ(3),
  "invoiceCreatedAt" TIMESTAMPTZ(3),
  "lastReconciledAt" TIMESTAMPTZ(3),
  "nextReconcileAt" TIMESTAMPTZ(3),
  CONSTRAINT "PaymentAttempt_paymentId_environment_fkey" FOREIGN KEY ("paymentId", "environment") REFERENCES "Payment"("id", "environment") ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT "PaymentAttempt_number_check" CHECK ("attemptNumber" > 0),
  CONSTRAINT "PaymentAttempt_fingerprint_check" CHECK ("requestFingerprint" ~ '^[0-9a-f]{64}$'),
  CONSTRAINT "PaymentAttempt_snapshot_check" CHECK (jsonb_typeof("requestSnapshot") = 'object'),
  CONSTRAINT "PaymentAttempt_invoice_check" CHECK (
    ("creationStatus" = 'CREATED' AND "providerInvoiceId" IS NOT NULL AND btrim("providerInvoiceId") <> '' AND "invoiceUrl" IS NOT NULL AND "invoiceCreatedAt" IS NOT NULL)
    OR ("creationStatus" <> 'CREATED' AND "providerInvoiceId" IS NULL AND "invoiceUrl" IS NULL AND "invoiceCreatedAt" IS NULL)
  ),
  CONSTRAINT "PaymentAttempt_started_check" CHECK (("creationStatus" = 'PREPARED') = ("requestStartedAt" IS NULL))
);
CREATE UNIQUE INDEX "PaymentAttempt_reference_key" ON "PaymentAttempt"("reference");
CREATE UNIQUE INDEX "PaymentAttempt_id_environment_key" ON "PaymentAttempt"("id", "environment");
CREATE UNIQUE INDEX "PaymentAttempt_paymentId_attemptNumber_key" ON "PaymentAttempt"("paymentId", "attemptNumber");
CREATE UNIQUE INDEX "PaymentAttempt_paymentId_idempotencyKey_key" ON "PaymentAttempt"("paymentId", "idempotencyKey");
CREATE UNIQUE INDEX "PaymentAttempt_environment_providerInvoiceId_key" ON "PaymentAttempt"("environment", "providerInvoiceId");
-- An uncertain or existing invoice must be resolved before a replacement is prepared.
CREATE UNIQUE INDEX "PaymentAttempt_one_unresolved_invoice" ON "PaymentAttempt"("paymentId") WHERE "creationStatus" <> 'REJECTED';
CREATE INDEX "PaymentAttempt_creationStatus_nextReconcileAt_idx" ON "PaymentAttempt"("creationStatus", "nextReconcileAt");

CREATE TABLE "ProviderPayment" (
  "id" UUID NOT NULL PRIMARY KEY,
  "attemptId" UUID NOT NULL,
  "environment" "PaymentEnvironment" NOT NULL,
  "providerPaymentId" TEXT NOT NULL,
  "parentProviderPaymentId" TEXT,
  "purchaseId" TEXT,
  "providerStatus" "ProviderPaymentStatus" NOT NULL,
  "verificationStatus" "PaymentVerificationStatus" NOT NULL DEFAULT 'PENDING',
  "amountSnapshot" JSONB NOT NULL,
  "firstSeenAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "lastVerifiedAt" TIMESTAMPTZ(3),
  "completedAt" TIMESTAMPTZ(3),
  "refundedAt" TIMESTAMPTZ(3),
  CONSTRAINT "ProviderPayment_attemptId_environment_fkey" FOREIGN KEY ("attemptId", "environment") REFERENCES "PaymentAttempt"("id", "environment") ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT "ProviderPayment_identifier_check" CHECK (btrim("providerPaymentId") <> '' AND "providerPaymentId" = btrim("providerPaymentId")),
  CONSTRAINT "ProviderPayment_amount_check" CHECK (jsonb_typeof("amountSnapshot") = 'object')
);
CREATE UNIQUE INDEX "ProviderPayment_id_environment_providerPaymentId_key" ON "ProviderPayment"("id", "environment", "providerPaymentId");
CREATE UNIQUE INDEX "ProviderPayment_environment_providerPaymentId_key" ON "ProviderPayment"("environment", "providerPaymentId");
CREATE INDEX "ProviderPayment_attemptId_environment_idx" ON "ProviderPayment"("attemptId", "environment");

CREATE TABLE "PaymentEvent" (
  "id" UUID NOT NULL PRIMARY KEY,
  "environment" "PaymentEnvironment" NOT NULL,
  "providerPaymentRecordId" UUID,
  "providerPaymentId" TEXT NOT NULL,
  "providerInvoiceId" TEXT,
  "attemptReference" TEXT,
  "source" "PaymentEventSource" NOT NULL,
  "payloadHash" CHAR(64) NOT NULL,
  "payload" JSONB NOT NULL,
  "processingStatus" "PaymentEventStatus" NOT NULL DEFAULT 'PENDING',
  "reasonCode" VARCHAR(64),
  "receivedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "processedAt" TIMESTAMPTZ(3),
  CONSTRAINT "PaymentEvent_provider_payment_fkey" FOREIGN KEY ("providerPaymentRecordId", "environment", "providerPaymentId") REFERENCES "ProviderPayment"("id", "environment", "providerPaymentId") ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT "PaymentEvent_identifier_check" CHECK (btrim("providerPaymentId") <> '' AND "providerPaymentId" = btrim("providerPaymentId")),
  CONSTRAINT "PaymentEvent_hash_check" CHECK ("payloadHash" ~ '^[0-9a-f]{64}$'),
  CONSTRAINT "PaymentEvent_payload_check" CHECK (jsonb_typeof("payload") = 'object'),
  CONSTRAINT "PaymentEvent_processed_check" CHECK ("processingStatus" <> 'PROCESSED' OR "processedAt" IS NOT NULL)
);
CREATE UNIQUE INDEX "PaymentEvent_environment_source_payloadHash_key" ON "PaymentEvent"("environment", "source", "payloadHash");
CREATE INDEX "PaymentEvent_processingStatus_receivedAt_idx" ON "PaymentEvent"("processingStatus", "receivedAt");
CREATE INDEX "PaymentEvent_environment_providerPaymentId_idx" ON "PaymentEvent"("environment", "providerPaymentId");
CREATE INDEX "PaymentEvent_provider_payment_idx" ON "PaymentEvent"("providerPaymentRecordId", "environment", "providerPaymentId");

CREATE FUNCTION "protect_order_payment_identity"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF ROW(NEW."mode", NEW."customerId", NEW."sellingPriceCents", NEW."currency", NEW."paymentEnvironment")
    IS DISTINCT FROM ROW(OLD."mode", OLD."customerId", OLD."sellingPriceCents", OLD."currency", OLD."paymentEnvironment") THEN
    RAISE EXCEPTION 'Order classification, ownership and accepted price are immutable' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER "Order_payment_identity_guard" BEFORE UPDATE ON "Order" FOR EACH ROW EXECUTE FUNCTION "protect_order_payment_identity"();

CREATE FUNCTION "protect_payment_identity"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE linked_order "Order"%ROWTYPE;
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF ROW(NEW."id", NEW."reference", NEW."customerId", NEW."purpose", NEW."orderId", NEW."environment", NEW."expectedAmountCents", NEW."currency", NEW."idempotencyKey", NEW."requestFingerprint", NEW."createdAt")
      IS DISTINCT FROM ROW(OLD."id", OLD."reference", OLD."customerId", OLD."purpose", OLD."orderId", OLD."environment", OLD."expectedAmountCents", OLD."currency", OLD."idempotencyKey", OLD."requestFingerprint", OLD."createdAt") THEN
      RAISE EXCEPTION 'Payment identity and expected amount are immutable' USING ERRCODE = '23514';
    END IF;
    IF OLD."completedAt" IS NOT NULL AND NEW."completedAt" IS DISTINCT FROM OLD."completedAt" THEN
      RAISE EXCEPTION 'Payment completion timestamp is immutable' USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
  END IF;
  PERFORM 1 FROM "User" WHERE "id" = NEW."customerId" AND "role" = 'CUSTOMER' FOR SHARE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Payment owner must be a customer' USING ERRCODE = '23514';
  END IF;
  IF NEW."orderId" IS NOT NULL THEN
    SELECT * INTO linked_order FROM "Order" WHERE "id" = NEW."orderId" FOR SHARE;
    IF NOT FOUND OR linked_order."mode" <> 'PAYABLE'
      OR linked_order."customerId" <> NEW."customerId"
      OR linked_order."sellingPriceCents" <> NEW."expectedAmountCents"
      OR linked_order."currency" <> NEW."currency"
      OR linked_order."paymentEnvironment" IS DISTINCT FROM NEW."environment" THEN
      RAISE EXCEPTION 'Payment requires an owned payable order with matching amount and environment' USING ERRCODE = '23514';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER "Payment_identity_guard" BEFORE INSERT OR UPDATE ON "Payment" FOR EACH ROW EXECUTE FUNCTION "protect_payment_identity"();

CREATE FUNCTION "protect_payment_attempt"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF ROW(NEW."id", NEW."reference", NEW."paymentId", NEW."environment", NEW."attemptNumber", NEW."idempotencyKey", NEW."requestFingerprint", NEW."requestSnapshot", NEW."createdAt")
    IS DISTINCT FROM ROW(OLD."id", OLD."reference", OLD."paymentId", OLD."environment", OLD."attemptNumber", OLD."idempotencyKey", OLD."requestFingerprint", OLD."requestSnapshot", OLD."createdAt") THEN
    RAISE EXCEPTION 'Invoice attempt identity and request are immutable' USING ERRCODE = '23514';
  END IF;
  IF NEW."creationStatus" <> OLD."creationStatus" AND NOT (
    (OLD."creationStatus" = 'PREPARED' AND NEW."creationStatus" = 'REQUESTING') OR
    (OLD."creationStatus" = 'REQUESTING' AND NEW."creationStatus" IN ('CREATED', 'UNKNOWN', 'REJECTED')) OR
    (OLD."creationStatus" = 'UNKNOWN' AND NEW."creationStatus" IN ('CREATED', 'REJECTED'))
  ) THEN
    RAISE EXCEPTION 'Invalid invoice attempt transition' USING ERRCODE = '23514';
  END IF;
  IF (OLD."requestStartedAt" IS NOT NULL AND NEW."requestStartedAt" IS DISTINCT FROM OLD."requestStartedAt")
    OR (OLD."providerInvoiceId" IS NOT NULL AND ROW(NEW."providerInvoiceId", NEW."invoiceUrl", NEW."invoiceCreatedAt") IS DISTINCT FROM ROW(OLD."providerInvoiceId", OLD."invoiceUrl", OLD."invoiceCreatedAt")) THEN
    RAISE EXCEPTION 'Invoice identity and creation timestamps are immutable' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER "PaymentAttempt_identity_guard" BEFORE UPDATE ON "PaymentAttempt" FOR EACH ROW EXECUTE FUNCTION "protect_payment_attempt"();

CREATE FUNCTION "protect_provider_payment"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF ROW(NEW."id", NEW."attemptId", NEW."environment", NEW."providerPaymentId", NEW."firstSeenAt")
    IS DISTINCT FROM ROW(OLD."id", OLD."attemptId", OLD."environment", OLD."providerPaymentId", OLD."firstSeenAt")
    OR (OLD."completedAt" IS NOT NULL AND NEW."completedAt" IS DISTINCT FROM OLD."completedAt")
    OR (OLD."refundedAt" IS NOT NULL AND NEW."refundedAt" IS DISTINCT FROM OLD."refundedAt") THEN
    RAISE EXCEPTION 'Provider payment identity and completion history are immutable' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER "ProviderPayment_identity_guard" BEFORE UPDATE ON "ProviderPayment" FOR EACH ROW EXECUTE FUNCTION "protect_provider_payment"();

CREATE FUNCTION "protect_payment_event"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF ROW(NEW."id", NEW."environment", NEW."providerPaymentId", NEW."providerInvoiceId", NEW."attemptReference", NEW."source", NEW."payloadHash", NEW."payload", NEW."receivedAt")
    IS DISTINCT FROM ROW(OLD."id", OLD."environment", OLD."providerPaymentId", OLD."providerInvoiceId", OLD."attemptReference", OLD."source", OLD."payloadHash", OLD."payload", OLD."receivedAt")
    OR (OLD."providerPaymentRecordId" IS NOT NULL AND NEW."providerPaymentRecordId" IS DISTINCT FROM OLD."providerPaymentRecordId")
    OR (OLD."processedAt" IS NOT NULL AND NEW."processedAt" IS DISTINCT FROM OLD."processedAt") THEN
    RAISE EXCEPTION 'Payment event evidence and processing history are immutable' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER "PaymentEvent_evidence_guard" BEFORE UPDATE ON "PaymentEvent" FOR EACH ROW EXECUTE FUNCTION "protect_payment_event"();

COMMIT;
