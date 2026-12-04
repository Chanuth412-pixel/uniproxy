
import test from "node:test";
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";

import * as handlerModule
  from "../app/lib/payments/ipn-handler.server.ts";

const { receiveSandboxIpn } =
  handlerModule.default ?? handlerModule;

const secret = "mock-ipn-secret";

const payload = {
  payment_id: 12345,
  payment_status: "finished",
  price_amount: 22.4,
  price_currency: "usd",
};

function makeRequest(body, signature) {
  return new Request(
    "http://localhost/api/payments/nowpayments/sandbox/ipn",
    {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        ...(signature
          ? { "x-nowpayments-sig": signature }
          : {}),
      },
      body,
    },
  );
}

function sign() {
  return createHmac("sha512", secret)
    .update(JSON.stringify(payload))
    .digest("hex");
}

function createMockDatabase() {
  const events = new Map();

  const database = {
    async $transaction(callback) {
      return callback({
        paymentEvent: {
          async createMany({ data }) {
            const key = data.payloadHash;

            if (events.has(key)) {
              return { count: 0 };
            }

            events.set(key, data);

            return { count: 1 };
          },

          async findUniqueOrThrow({ where }) {
            const key =
              where.environment_source_payloadHash
                .payloadHash;

            return events.get(key);
          },
        },
      });
    },
  };

  return { database, events };
}

test("stores a correctly signed callback", async () => {
  const { database, events } = createMockDatabase();

  const response = await receiveSandboxIpn(
    database,
    makeRequest(JSON.stringify(payload), sign()),
    secret,
  );

  assert.equal(response.status, 200);
  assert.equal(events.size, 1);

  const event = [...events.values()][0];

  assert.equal(event.environment, "SANDBOX");
  assert.equal(event.providerPaymentId, "12345");
  assert.equal(event.source, "IPN");
});

test("duplicate callbacks are stored only once", async () => {
  const { database, events } = createMockDatabase();

  for (let i = 0; i < 2; i++) {
    const response = await receiveSandboxIpn(
      database,
      makeRequest(JSON.stringify(payload), sign()),
      secret,
    );

    assert.equal(response.status, 200);
  }

  assert.equal(events.size, 1);
});

test("rejects an invalid signature", async () => {
  const { database, events } = createMockDatabase();

  const response = await receiveSandboxIpn(
    database,
    makeRequest(
      JSON.stringify(payload),
      "0".repeat(128),
    ),
    secret,
  );

  assert.equal(response.status, 401);
  assert.equal(events.size, 0);
});

test("rejects malformed JSON", async () => {
  const { database } = createMockDatabase();

  const response = await receiveSandboxIpn(
    database,
    makeRequest("invalid-json", sign()),
    secret,
  );

  assert.equal(response.status, 400);
});

test("rejects oversized requests", async () => {
  const { database, events } = createMockDatabase();

  const response = await receiveSandboxIpn(
    database,
    makeRequest("x".repeat(65_537), sign()),
    secret,
  );

  assert.equal(response.status, 413);
  assert.equal(events.size, 0);
});

test("rejects callbacks without a configured secret", async () => {
  const { database, events } = createMockDatabase();

  const response = await receiveSandboxIpn(
    database,
    makeRequest(JSON.stringify(payload), sign()),
    "",
  );

  assert.equal(response.status, 503);
  assert.equal(events.size, 0);
});

test("does not acknowledge a database failure", async () => {
  const database = {
    async $transaction() {
      throw new Error("Database unavailable");
    },
  };

  const response = await receiveSandboxIpn(
    database,
    makeRequest(JSON.stringify(payload), sign()),
    secret,
  );

  assert.equal(response.status, 503);
});
