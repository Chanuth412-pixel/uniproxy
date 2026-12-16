BEGIN;

CREATE TABLE "ProxyCredential" (
    "orderId" UUID PRIMARY KEY REFERENCES "OrderFulfillment"("orderId") ON DELETE RESTRICT ON UPDATE RESTRICT,
    "keyId" VARCHAR(32) NOT NULL,
    "nonce" BYTEA NOT NULL,
    "ciphertext" BYTEA NOT NULL,
    "tag" BYTEA NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expiresAt" TIMESTAMPTZ(3) NOT NULL,
    CONSTRAINT "ProxyCredential_envelope_check" CHECK (
        "keyId" ~ '^[A-Za-z0-9_-]{1,32}$'
        AND octet_length("nonce") = 12 AND octet_length("tag") = 16
        AND octet_length("ciphertext") BETWEEN 1 AND 2048
        AND "expiresAt" > "createdAt"
    )
);

CREATE FUNCTION "validate_proxy_credential"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM "OrderFulfillment" f
        WHERE f."orderId" = NEW."orderId" AND f."status" = 'COMPLETED' AND f."executionMode" = 'SIMULATED'
    ) THEN
        RAISE EXCEPTION 'Proxy credential requires completed simulated fulfillment' USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
END;
$$;

CREATE TRIGGER "ProxyCredential_fulfillment_guard"
BEFORE INSERT OR UPDATE ON "ProxyCredential"
FOR EACH ROW EXECUTE FUNCTION "validate_proxy_credential"();

COMMIT;
