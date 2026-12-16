
import test from "node:test";
import assert from "node:assert/strict";

import {
  randomUUID,
  createHmac,
  createHash,
} from "node:crypto";

import { PrismaPg } from "@prisma/adapter-pg";

import * as prismaModule
  from "../app/generated/prisma/client.ts";

import * as storeModule
  from "../app/lib/payments/payment-store.server.ts";

import * as signatureModule
  from "../app/lib/payments/ipn-signature.server.ts";

import * as reconciliationModule
  from "../app/lib/payments/reconciliation-store.server.ts";

const { PrismaClient } =
  prismaModule.default ?? prismaModule;

const {
  createPaymentWithAttempt,
  transitionInvoiceAttempt,
  recordVerifiedPaymentIpn,
} = storeModule.default ?? storeModule;

const { canonicalizePaymentPayload } =
  signatureModule.default ?? signatureModule;

const { reconcileSandboxPayment } =
  reconciliationModule.default ?? reconciliationModule;

const secret = "mock-ipn-secret";

async function setup(t, { saveInvoice = true } = {}) {
  const connectionString =
    process.env.PAYMENT_TEST_DATABASE_URL;

  assert.ok(connectionString, "Test database required");

  // Never allow these tests to use the main database.
  const url = new URL(connectionString);

  assert.ok(
    ["postgresql:", "postgres:"].includes(url.protocol),
  );
  assert.equal(url.hostname, "127.0.0.1");
  assert.equal(url.port, "5433");
  assert.equal(url.pathname, "/uniproxy_order_test");

  const database = new PrismaClient({
    adapter: new PrismaPg({ connectionString }),
  });

  const settings = {
    NOWPAYMENTS_ENABLED: "true",
    NOWPAYMENTS_ENVIRONMENT: "sandbox",
    NOWPAYMENTS_SANDBOX_API_KEY: "mock-key",
    NOWPAYMENTS_PRODUCTION_API_KEY: "mock-production-key",
    NOWPAYMENTS_REQUEST_TIMEOUT_MS: "10000",
  };

  const previous = {};

  for (const [key, value] of Object.entries(settings)) {
    previous[key] = process.env[key];
    process.env[key] = value;
  }

  const customer = {
    id: randomUUID(),
    role: "CUSTOMER",
  };

  const providerPaymentId = `mock-${randomUUID()}`;
  const invoiceId = `invoice-${randomUUID()}`;

  // Clean up only records belonging to this test.
  t.after(async () => {
    try {
      await database.paymentEvent.deleteMany({
        where: { providerPaymentId },
      });

      await database.providerPayment.deleteMany({
        where: {
          attempt: {
            payment: { customerId: customer.id },
          },
        },
      });

      await database.paymentAttempt.deleteMany({
        where: {
          payment: { customerId: customer.id },
        },
      });

      await database.payment.deleteMany({
        where: { customerId: customer.id },
      });

      await database.user.deleteMany({
        where: { id: customer.id },
      });
    } finally {
      await database.$disconnect();

      for (const [key, value] of Object.entries(previous)) {
        if (value === undefined) {
          delete process.env[key];
        } else {
          process.env[key] = value;
        }
      }
    }
  });

  let observation;

  // All provider requests are mocked.
  t.mock.method(globalThis, "fetch", async (url, options) => {
    assert.equal(
      url,
      `https://api-sandbox.nowpayments.io/v1/payment/${providerPaymentId}`,
    );

    assert.equal(options.method, "GET");

    return new Response(
      JSON.stringify(observation),
      { status: 200 },
    );
  });

  await database.user.create({
    data: {
      ...customer,
      email: `${customer.id}@example.test`,
      passwordHash: "test-only",
    },
  });

  const payment = await createPaymentWithAttempt(
    database,
    customer,
    {
      environment: "SANDBOX",
      purpose: "WALLET_DEPOSIT",
      expectedAmountCents: 2240,
      idempotencyKey: randomUUID(),
    },
  );

  const attempt = payment.attempts[0];

  assert.equal(
    await transitionInvoiceAttempt(
      database,
      attempt.id,
      "SANDBOX",
      { from: "PREPARED", to: "REQUESTING" },
    ),
    true,
  );

  async function finishInvoice() {
    assert.equal(
      await transitionInvoiceAttempt(
        database,
        attempt.id,
        "SANDBOX",
        {
          from: "REQUESTING",
          to: "CREATED",
          invoice: {
            id: invoiceId,
            invoice_url: "https://nowpayments.io/payment/?iid=123",
            price_amount: "22.40",
            price_currency: "usd",
            pay_currency: null,
          },
        },
      ),
      true,
    );
  }
  if (saveInvoice) await finishInvoice();

  observation = {
    payment_id: providerPaymentId,
    payment_status: "finished",
    invoice_id: invoiceId,
    order_id: attempt.reference,
    price_amount: "22.40",
    price_currency: "usd",
  };

  async function createEvent(overrides = {}) {
    const payload = {
      ...observation,
      ...overrides,
    };

    const signature = createHmac("sha512", secret)
      .update(canonicalizePaymentPayload(payload))
      .digest("hex");

    return recordVerifiedPaymentIpn(
      database,
      "SANDBOX",
      JSON.stringify(payload),
      new Headers({
        "x-nowpayments-sig": signature,
      }),
      secret,
    );
  }

  const event = await createEvent();

  return {
    database,
    payment,
    attempt,
    event,
    observation,
    providerPaymentId,
    createEvent,
    finishInvoice,
  };
}

test("retries an authentic callback received before invoice persistence", async (t) => {
  const { database, event, finishInvoice } = await setup(t, { saveInvoice: false });
  assert.deepEqual(await reconcileSandboxPayment(database, event.id), {
    status: "deferred", reason: "invoice_persistence_pending",
  });
  assert.equal((await database.paymentEvent.findUniqueOrThrow({ where: { id: event.id } })).processingStatus, "PENDING");
  await finishInvoice();
  assert.equal((await reconcileSandboxPayment(database, event.id)).status, "recorded");
});

test("stores reconciliation evidence without settling payment", async (t) => {
  const ctx = await setup(t);

  const result = await reconcileSandboxPayment(
    ctx.database,
    ctx.event.id,
  );

  assert.equal(result.status, "recorded");

  const event =
    await ctx.database.paymentEvent.findUniqueOrThrow({
      where: { id: ctx.event.id },
    });

  assert.equal(event.processingStatus, "PROCESSED");
  assert.ok(event.processedAt);
  assert.ok(event.providerPaymentRecordId);

  const provider =
    await ctx.database.providerPayment.findUniqueOrThrow({
      where: { id: event.providerPaymentRecordId },
    });

  assert.equal(provider.attemptId, ctx.attempt.id);
  assert.equal(provider.verificationStatus, "PENDING");
  assert.equal(provider.providerStatus, "finished");

  const evidence =
    await ctx.database.paymentEvent.findUniqueOrThrow({
      where: { id: result.reconciliationEventId },
    });

  assert.equal(evidence.source, "RECONCILIATION");
  assert.equal(evidence.processingStatus, "PENDING");

  const payment =
    await ctx.database.payment.findUniqueOrThrow({
      where: { id: ctx.payment.id },
    });

  // Reconciliation must not settle the payment.
  assert.equal(payment.status, "PENDING");
  assert.equal(payment.completedAt, null);
});

test("repeated processing does not duplicate records", async (t) => {
  const ctx = await setup(t);

  const first = await reconcileSandboxPayment(
    ctx.database,
    ctx.event.id,
  );

  const second = await reconcileSandboxPayment(
    ctx.database,
    ctx.event.id,
  );

  assert.equal(first.status, "recorded");
  assert.equal(second.status, "already_processed");

  const count = await ctx.database.paymentEvent.count({
    where: {
      providerPaymentId: ctx.providerPaymentId,
      source: "RECONCILIATION",
    },
  });

  assert.equal(count, 1);
});

test("handles concurrent processing of the same event", async (t) => {
  const ctx = await setup(t);

  const results = await Promise.all([
    reconcileSandboxPayment(
      ctx.database,
      ctx.event.id,
    ),
    reconcileSandboxPayment(
      ctx.database,
      ctx.event.id,
    ),
  ]);

  assert.deepEqual(
    results.map((result) => result.status).sort(),
    ["already_processed", "recorded"],
  );

  assert.equal(
    await ctx.database.providerPayment.count({
      where: {
        providerPaymentId: ctx.providerPaymentId,
      },
    }),
    1,
  );
});

test("marks incorrect payment amounts for review", async (t) => {
  const ctx = await setup(t);

  ctx.observation.price_amount = "1.00";

  const result = await reconcileSandboxPayment(
    ctx.database,
    ctx.event.id,
  );

  assert.equal(result.status, "review_required");
  assert.equal(result.reason, "amount_mismatch");

  const event =
    await ctx.database.paymentEvent.findUniqueOrThrow({
      where: { id: ctx.event.id },
    });

  assert.equal(event.processingStatus, "REVIEW_REQUIRED");
  assert.equal(event.reasonCode, "amount_mismatch");

  assert.equal(
    await ctx.database.providerPayment.count({
      where: {
        providerPaymentId: ctx.providerPaymentId,
      },
    }),
    0,
  );
});

test("different callbacks reuse identical reconciliation evidence", async (t) => {
  const ctx = await setup(t);

  const anotherEvent = await ctx.createEvent({
    payment_status: "confirming",
  });

  assert.notEqual(ctx.event.id, anotherEvent.id);

  await reconcileSandboxPayment(
    ctx.database,
    ctx.event.id,
  );

  await reconcileSandboxPayment(
    ctx.database,
    anotherEvent.id,
  );

  assert.equal(
    await ctx.database.paymentEvent.count({
      where: {
        providerPaymentId: ctx.providerPaymentId,
        source: "RECONCILIATION",
      },
    }),
    1,
  );

  assert.equal(
    await ctx.database.paymentEvent.count({
      where: {
        providerPaymentId: ctx.providerPaymentId,
        source: "IPN",
        processingStatus: "PROCESSED",
      },
    }),
    2,
  );
});

test("rolls back changes when reconciliation evidence conflicts", async (t) => {
  const ctx = await setup(t);

  const payloadHash = createHash("sha256")
    .update(
      canonicalizePaymentPayload(ctx.observation),
    )
    .digest("hex");

  // Deliberately insert conflicting evidence.
  await ctx.database.paymentEvent.create({
    data: {
      environment: "SANDBOX",
      providerPaymentId: ctx.providerPaymentId,
      source: "RECONCILIATION",
      payloadHash,
      payload: ctx.observation,
    },
  });

  await assert.rejects(
    reconcileSandboxPayment(
      ctx.database,
      ctx.event.id,
    ),
    { code: "conflict" },
  );

  // The transaction must roll back the new provider record.
  assert.equal(
    await ctx.database.providerPayment.count({
      where: {
        providerPaymentId: ctx.providerPaymentId,
      },
    }),
    0,
  );

  const event =
    await ctx.database.paymentEvent.findUniqueOrThrow({
      where: { id: ctx.event.id },
    });

  assert.equal(event.processingStatus, "PENDING");
  assert.equal(event.providerPaymentRecordId, null);
});
