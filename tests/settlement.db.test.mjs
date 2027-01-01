import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID, createHash, randomBytes } from "node:crypto";
import { PrismaPg } from "@prisma/adapter-pg";

import * as prismaModule
  from "../app/generated/prisma/client.ts";

import * as serviceModule from "../app/lib/payments/settlement.server.ts";
import * as policyModule from "../app/lib/payments/settlement-policy.server.ts";
import * as fulfillmentModule from "../app/lib/fulfillment/worker.server.ts";
import * as supplierPurchaseModule from "../app/lib/fulfillment/supplier-purchase.server.ts";
import * as credentialsModule from "../app/lib/fulfillment/proxy-credentials.server.ts";

const { settleSandboxPayment } = serviceModule.default ?? serviceModule;
const { assessPaymentForSettlement } = policyModule.default ?? policyModule;
const { processNextSimulatedFulfillment } = fulfillmentModule.default ?? fulfillmentModule;
const { prepareSupplierPurchase, dispatchSupplierPurchase, recoverInterruptedSupplierPurchase, reconcileSupplierPurchase } =
  supplierPurchaseModule.default ?? supplierPurchaseModule;
const { readCustomerProxyCredential } = credentialsModule.default ?? credentialsModule;

const { PrismaClient } =
  prismaModule.default ?? prismaModule;

// Run each test in a transaction and roll it back.
async function withDatabase(run, options = {}) {
  const connectionString =
    process.env.PAYMENT_TEST_DATABASE_URL;

  assert.ok(connectionString, "Test database required");

  const url = new URL(connectionString);

  assert.equal(url.hostname, "127.0.0.1");
  assert.equal(url.port, "5433");
  assert.equal(url.pathname, "/uniproxy_order_test");

  const database = new PrismaClient({
    adapter: new PrismaPg({ connectionString }),
  });

  const rollback = new Error("Test rollback");

  try {
    await database.$transaction(async (tx) => {
      await run(tx);
      throw rollback;
    }, options);
  } catch (error) {
    if (error !== rollback) throw error;
  } finally {
    await database.$disconnect();
  }
}

async function createOrder(tx, mode = "PAYABLE", overrides = {}) {
  const customer = await tx.user.create({
    data: {
      email: `${randomUUID()}@example.test`,
      passwordHash: "test-only",
      role: "CUSTOMER",
    },
  });

  return tx.order.create({
    data: {
      reference: `UPO-${randomUUID().replaceAll("-", "")}`,
      customerId: customer.id,
      productType: "IPV6",
      packageId: "test-package",
      packageName: "Test IPv6 Package",
      configuration: {},
      durationDays: 30,
      bandwidthGb: 100,
      countryAllocation: {},
      addOns: [],
      catalogBasePriceCents: 2000,
      markupPercent: 12,
      sellingPriceCents: 2240,
      currency: "USD",
      mode,
      status:
        mode === "TEST" ? "TEST" : "AWAITING_PAYMENT",
      paymentEnvironment:
        mode === "TEST" ? null : "SANDBOX",
      idempotencyKey: randomUUID(),
      requestFingerprint: "a".repeat(64),
      ...overrides,
    },
  });
}

async function createEvidence(tx, order, options = {}) {
  const payment = await tx.payment.create({
    data: {
      reference: `UPP-${randomUUID().replaceAll("-", "")}`,
      customerId: order.customerId,
      purpose: "ORDER_PAYMENT",
      orderId: order.id,
      environment: "SANDBOX",
      expectedAmountCents: order.sellingPriceCents,
      idempotencyKey: randomUUID(),
      requestFingerprint: "b".repeat(64),
    },
  });

  const reference =
    `UPA-${randomUUID().replaceAll("-", "")}`;

  const invoiceId = randomUUID();
  const providerPaymentId = randomUUID();

  const attempt = await tx.paymentAttempt.create({
    data: {
      reference,
      paymentId: payment.id,
      environment: "SANDBOX",
      attemptNumber: 1,
      idempotencyKey: randomUUID(),
      requestFingerprint: "c".repeat(64),
      creationStatus: "CREATED",
      providerInvoiceId: invoiceId,
      invoiceUrl: "https://nowpayments.io/payment/?iid=123",
      requestStartedAt: new Date(),
      invoiceCreatedAt: new Date(),
      requestSnapshot: {
        priceAmountCents: 2240,
        price_currency: "usd",
        order_id: reference,
      },
    },
  });

  const payload = {
    payment_id: providerPaymentId,
    invoice_id: invoiceId,
    order_id: reference,
    payment_status: "finished",
    price_currency: "usd",
    price_amount: "22.40",
    pay_currency: "btc",
    pay_amount: "0.00025",
    actually_paid: "0.00025",
    ...options.payload,
  };

  const provider = await tx.providerPayment.create({
    data: {
      attemptId: attempt.id,
      environment: "SANDBOX",
      providerPaymentId,
      providerStatus: "finished",
      verificationStatus: options.pending ? "PENDING" : "VERIFIED",
      amountSnapshot: payload,
      lastVerifiedAt: options.pending ? null : new Date(),
      completedAt: options.pending ? null : new Date(),
    },
  });

  const event = await tx.paymentEvent.create({
    data: {
      environment: "SANDBOX",
      providerPaymentRecordId: provider.id,
      providerPaymentId,
      providerInvoiceId: invoiceId,
      attemptReference: reference,
      source: "RECONCILIATION",
      payloadHash: createHash("sha256")
        .update(JSON.stringify(payload))
        .digest("hex"),
      payload,
      processingStatus: options.pending ? "PENDING" : "PROCESSED",
      processedAt: options.pending ? null : new Date(),
    },
  });

  return { payment, provider, event };
}

async function succeedPayment(tx, payment, event) {
  return tx.payment.update({
    where: { id: payment.id },
    data: {
      status: "SUCCEEDED",
      completedAt: new Date(),
      settlementEventId: event.id,
    },
  });
}

async function markPaid(tx, order) {
  return tx.order.update({
    where: { id: order.id },
    data: { status: "PAID" },
  });
}

test("rejects marking an unpaid order as paid", async () => {
  await assert.rejects(
    withDatabase(async (tx) => {
      const order = await createOrder(tx);
      await markPaid(tx, order);
    }),
    /Paid order requires successful payment evidence/,
  );
});

test("rejects marking a test order as paid", async () => {
  await assert.rejects(
    withDatabase(async (tx) => {
      const order = await createOrder(tx, "TEST");
      await markPaid(tx, order);
    }),
    /Only payable orders can become paid/,
  );
});

test("allows paid status with matching successful evidence", async () => {
  await withDatabase(async (tx) => {
    const order = await createOrder(tx);
    const { payment, event } =
      await createEvidence(tx, order);

    await succeedPayment(tx, payment, event);

    const updated = await markPaid(tx, order);
    await tx.$executeRaw`
      SET CONSTRAINTS ALL IMMEDIATE
    `;

    assert.equal(updated.status, "PAID");
    assert.equal(updated.mode, "PAYABLE");
  });
});

test("rejects another customer's settlement evidence", async () => {
  await assert.rejects(
    withDatabase(async (tx) => {
      const order = await createOrder(tx);
      const otherOrder = await createOrder(tx);

      const first = await createEvidence(tx, order);
      const second = await createEvidence(tx, otherOrder);

      await succeedPayment(
        tx,
        first.payment,
        second.event,
      );

      await markPaid(tx, order);
    }),
    /Paid order requires successful payment evidence/,
  );
});

test("rejects unverified provider payment evidence", async () => {
  await assert.rejects(
    withDatabase(async (tx) => {
      const order = await createOrder(tx);

      const { payment, provider, event } =
        await createEvidence(tx, order);

      await tx.providerPayment.update({
        where: { id: provider.id },
        data: { verificationStatus: "PENDING" },
      });

      await succeedPayment(tx, payment, event);

      await markPaid(tx, order);
    }),
    /Paid order requires successful payment evidence/,
  );
});


test("rejects a successful payment without a paid order", async () => {
  await assert.rejects(
    withDatabase(async (tx) => {
      const order = await createOrder(tx);
      const { payment, event } =
        await createEvidence(tx, order);

      await succeedPayment(tx, payment, event);

      // Force the deferred constraint to run before
      // our test helper rolls back the transaction.
      await tx.$executeRaw`
        SET CONSTRAINTS ALL IMMEDIATE
      `;
    }),
    /Successful payment requires a paid order/,
  );
});

test("prevents changing a settled payment", async () => {
  await assert.rejects(
    withDatabase(async (tx) => {
      const order = await createOrder(tx);
      const { payment, event } =
        await createEvidence(tx, order);

      await succeedPayment(tx, payment, event);
      await markPaid(tx, order);

      await tx.payment.update({
        where: { id: payment.id },
        data: {
          settlementEventId: null,
        },
      });
    }),
    /Settlement identity is immutable/,
  );
});

test("prevents reversing a paid order", async () => {
  await assert.rejects(
    withDatabase(async (tx) => {
      const order = await createOrder(tx);
      const { payment, event } =
        await createEvidence(tx, order);

      await succeedPayment(tx, payment, event);
      await markPaid(tx, order);

      await tx.order.update({
        where: { id: order.id },
        data: {
          status: "AWAITING_PAYMENT",
        },
      });
    }),
    /Paid order status cannot be reversed/,
  );
});

test("protects settlement evidence from changes", async () => {
  await assert.rejects(
    withDatabase(async (tx) => {
      const order = await createOrder(tx);
      const { payment, event } =
        await createEvidence(tx, order);

      await succeedPayment(tx, payment, event);
      await markPaid(tx, order);

      await tx.paymentEvent.update({
        where: { id: event.id },
        data: {
          processingStatus: "PENDING",
        },
      });
    }),
    /Settlement evidence is immutable/,
  );
});

test("protects settled provider verification", async () => {
  await assert.rejects(
    withDatabase(async (tx) => {
      const order = await createOrder(tx);

      const { payment, provider, event } =
        await createEvidence(tx, order);

      await succeedPayment(tx, payment, event);
      await markPaid(tx, order);

      await tx.providerPayment.update({
        where: { id: provider.id },
        data: {
          verificationStatus: "PENDING",
        },
      });
    }),
    /Settled provider payment is immutable/,
  );
});

// Service-level tests: real database queries, mocked provider HTTP,
// rollback-only outer transaction (no permanent successful payments).
async function withServiceFixture(t, run, options = {}) {
  const settings = {
    NOWPAYMENTS_ENABLED: "true",
    NOWPAYMENTS_ENVIRONMENT: options.environment ?? "sandbox",
    NOWPAYMENTS_SANDBOX_API_KEY: "mock-key",
    NOWPAYMENTS_PRODUCTION_API_KEY: "mock-production-key",
    NOWPAYMENTS_REQUEST_TIMEOUT_MS: "10000",
  };
  const previous = Object.fromEntries(
    Object.keys(settings).map((key) => [key, process.env[key]]),
  );
  Object.assign(process.env, settings);

  try {
    await withDatabase(async (tx) => {
      const order = await createOrder(tx, "PAYABLE", options.order);
      const { payment, provider, event } = await createEvidence(tx, order, {
        pending: true,
        payload: options.savedPayload,
      });

      let calls = 0;
      t.mock.method(globalThis, "fetch", async (url, request) => {
        calls++;
        assert.equal(
          String(url),
          `https://api-sandbox.nowpayments.io/v1/payment/${provider.providerPaymentId}`,
        );
        assert.equal(request.method, "GET");
        return new Response(JSON.stringify({
          ...event.payload,
          ...options.livePayload,
        }), { status: 200 });
      });

      // The outer transaction is actually Serializable. The wrapper
      // avoids a nested transaction while exercising the service writes.
      const database = {
        paymentEvent: tx.paymentEvent,
        async $transaction(callback, config) {
          assert.equal(config.isolationLevel, "Serializable");
          return callback(tx);
        },
      };

      await run({ tx, database, order, payment, provider, event,
        calls: () => calls });
    }, { isolationLevel: "Serializable", timeout: 15000 });
  } finally {
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
}
async function assertQueuedFulfillment(ctx) {
  const job = await ctx.tx.orderFulfillment.findUniqueOrThrow({
    where: { orderId: ctx.order.id },
  });

  assert.equal(job.orderId, ctx.order.id);
  assert.equal(job.paymentId, ctx.payment.id);
  assert.equal(job.settlementEventId, ctx.event.id);
  assert.equal(job.status, "QUEUED");
  assert.equal(job.executionMode, "SIMULATED");

  assert.deepEqual(job.purchaseSnapshot, {
    supplierPackageId: ctx.order.supplierPackageId,
    packageId: ctx.order.packageId,
    productType: ctx.order.productType,
    configuration: ctx.order.configuration,
    durationDays: ctx.order.durationDays,
    bandwidthGb: ctx.order.bandwidthGb,
    ipQuantity: ctx.order.ipQuantity,
    countryAllocation: ctx.order.countryAllocation,
    addOns: ctx.order.addOns,
    catalogBasePriceCents: ctx.order.catalogBasePriceCents,
    markupPercent: ctx.order.markupPercent.toString(),
    sellingPriceCents: ctx.order.sellingPriceCents,
    currency: ctx.order.currency,
    pricingSource: ctx.order.pricingSource,
  });

  const count = await ctx.tx.orderFulfillment.count({
    where: { orderId: ctx.order.id },
  });

  assert.equal(count, 1);

  return job;
}

async function assertUnsettled(ctx) {
  const payment = await ctx.tx.payment.findUniqueOrThrow({
    where: { id: ctx.payment.id },
  });
  const order = await ctx.tx.order.findUniqueOrThrow({
    where: { id: ctx.order.id },
  });
  const provider = await ctx.tx.providerPayment.findUniqueOrThrow({
    where: { id: ctx.provider.id },
  });
  const event = await ctx.tx.paymentEvent.findUniqueOrThrow({
    where: { id: ctx.event.id },
  });
  assert.equal(payment.status, "PENDING");
  assert.equal(payment.completedAt, null);
  assert.equal(payment.settlementEventId, null);
  assert.equal(order.status, "AWAITING_PAYMENT");
  assert.equal(provider.verificationStatus, "PENDING");
  assert.equal(provider.completedAt, null);
  assert.equal(event.processingStatus, "PENDING");
  assert.equal(event.processedAt, null);
  const fulfillmentCount = await ctx.tx.orderFulfillment.count({
  where: { orderId: ctx.order.id },
});

assert.equal(fulfillmentCount, 0);
}

test("settlement service marks a valid payment and order as paid", async (t) => {
  await withServiceFixture(t, async (ctx) => {
    const result = await settleSandboxPayment(ctx.database, ctx.event.id);
    assert.deepEqual(result, {
      status: "settled", paymentId: ctx.payment.id, orderId: ctx.order.id,
    });
    assert.equal(ctx.calls(), 1);
    await ctx.tx.$executeRaw`SET CONSTRAINTS ALL IMMEDIATE`;

    const payment = await ctx.tx.payment.findUniqueOrThrow({
      where: { id: ctx.payment.id },
    });
    const order = await ctx.tx.order.findUniqueOrThrow({
      where: { id: ctx.order.id },
    });
    const provider = await ctx.tx.providerPayment.findUniqueOrThrow({
      where: { id: ctx.provider.id },
    });
    const event = await ctx.tx.paymentEvent.findUniqueOrThrow({
      where: { id: ctx.event.id },
    });
    assert.equal(payment.status, "SUCCEEDED");
    assert.equal(payment.settlementEventId, ctx.event.id);
    assert.ok(payment.completedAt);
    assert.equal(order.status, "PAID");
    assert.equal(provider.verificationStatus, "VERIFIED");
    assert.equal(provider.providerStatus, "finished");
    assert.equal(event.processingStatus, "PROCESSED");
    assert.ok(event.processedAt);

    await assertQueuedFulfillment(ctx);
  });
});

test("settlement service handles repeated submissions", async (t) => {
  await withServiceFixture(t, async (ctx) => {
    const first = await settleSandboxPayment(
      ctx.database,
      ctx.event.id,
    );

    const firstJob = await assertQueuedFulfillment(ctx);

    const second = await settleSandboxPayment(
      ctx.database,
      ctx.event.id,
    );

    assert.equal(first.status, "settled");

    assert.deepEqual(second, {
      status: "already_settled",
      paymentId: ctx.payment.id,
      orderId: ctx.order.id,
    });

    const secondJob = await assertQueuedFulfillment(ctx);

    assert.deepEqual(secondJob, firstJob);

    await ctx.tx.$executeRaw`SET CONSTRAINTS ALL IMMEDIATE`;
  });
});

test("settlement service prevents underpayment", async (t) => {
  await withServiceFixture(t, async (ctx) => {
    const expected = assessPaymentForSettlement(ctx.event.payload);
    assert.equal(expected.status, "review_required");
    const result = await settleSandboxPayment(ctx.database, ctx.event.id);
    assert.deepEqual(result, expected);
    await assertUnsettled(ctx);
  }, { savedPayload: { actually_paid: "0.00020" } });
});

test("settlement service rejects changed provider evidence", async (t) => {
  await withServiceFixture(t, async (ctx) => {
    const result = await settleSandboxPayment(ctx.database, ctx.event.id);
    assert.deepEqual(result, {
      status: "review_required", reason: "provider_observation_changed",
    });
    await assertUnsettled(ctx);
  }, { livePayload: { payment_status: "refunded" } });
});

test("settlement service rejects unconfirmed decimal precision", async (t) => {
  await withServiceFixture(t, async (ctx) => {
    const result = await settleSandboxPayment(ctx.database, ctx.event.id);
    assert.deepEqual(result, {
      status: "review_required", reason: "amount_precision_unconfirmed",
    });
    await assertUnsettled(ctx);
  }, { savedPayload: { pay_amount: 0.00025, actually_paid: 0.00025 } });
});

test("settlement service blocks production requests", async (t) => {
  await withServiceFixture(t, async (ctx) => {
    await assert.rejects(
      settleSandboxPayment(ctx.database, ctx.event.id),
      { code: "configuration" },
    );
    assert.equal(ctx.calls(), 0);
    await assertUnsettled(ctx);
  }, { environment: "production" });
});

test("settlement service rejects incorrect payment identifiers", async (t) => {
  await withServiceFixture(t, async (ctx) => {
    const result = await settleSandboxPayment(ctx.database, ctx.event.id);
    assert.deepEqual(result, {
      status: "review_required", reason: "provider_identity_mismatch",
    });
    await assertUnsettled(ctx);
  }, { livePayload: { payment_id: "incorrect-payment-id" } });
});


test("concurrent settlement commits exactly once", async (t) => {
  const connectionString =
    process.env.SETTLEMENT_TEST_DATABASE_URL;

  assert.ok(connectionString, "Set SETTLEMENT_TEST_DATABASE_URL to the isolated settlement database");

  const url = new URL(connectionString);

  assert.equal(url.hostname, "127.0.0.1");
  assert.equal(url.port, "5433");
  assert.equal(
    url.pathname,
    "/uniproxy_settlement_test",
  );

  const database = new PrismaClient({
    adapter: new PrismaPg({ connectionString }),
  });

  const settings = {
    NOWPAYMENTS_ENABLED: "true",
    NOWPAYMENTS_ENVIRONMENT: "sandbox",
    NOWPAYMENTS_SANDBOX_API_KEY: "mock-key",
    NOWPAYMENTS_PRODUCTION_API_KEY: "mock-production-key",
    NOWPAYMENTS_REQUEST_TIMEOUT_MS: "10000",
    UNIPROXY_PROXY_CREDENTIAL_KEY_ID: "test-key",
    UNIPROXY_PROXY_CREDENTIAL_KEYS: JSON.stringify({ "test-key": randomBytes(32).toString("hex") }),
  };

  const previous = Object.fromEntries(
    Object.keys(settings).map(
      (key) => [key, process.env[key]],
    ),
  );

  Object.assign(process.env, settings);

  try {
    // Commit the initial unpaid order and evidence.
    const fixture = await database.$transaction(
      async (tx) => {
        const order = await createOrder(tx, "PAYABLE", {
          packageId: "100",
          configuration: { variantId: "traffic" },
          pricingSource: "CATPROXIES_LISTED_PRICE",
          supplierPackageId: "mock-ipv6-package",
        });

        const evidence = await createEvidence(
          tx,
          order,
          { pending: true },
        );

        return { order, ...evidence };
      },
    );

    const { order, payment, provider, event } =
      fixture;

    // Prevent any real provider requests.
    t.mock.method(
      globalThis,
      "fetch",
      async (url, request) => {
        assert.equal(
          String(url),
          `https://api-sandbox.nowpayments.io/v1/payment/${provider.providerPaymentId}`,
        );

        assert.equal(request.method, "GET");

        return new Response(
          JSON.stringify(event.payload),
          { status: 200 },
        );
      },
    );

    // Start two independent settlement requests.
    // Force a failure after inserting a fulfillment job.
// The real database transaction must roll back every write.

const enqueueFailure = new Error("Injected fulfillment failure");

const failingDatabase = {
  paymentEvent: database.paymentEvent,

  async $transaction(callback, config) {
    return database.$transaction(async (tx) => {
      return callback({
        paymentEvent: tx.paymentEvent,
        providerPayment: tx.providerPayment,
        payment: tx.payment,
        order: tx.order,

        orderFulfillment: {
          async create(args) {
            await tx.orderFulfillment.create(args);
            throw enqueueFailure;
          },
        },
      });
    }, config);
  },
};

await assert.rejects(
  settleSandboxPayment(failingDatabase, event.id),
  (error) => error === enqueueFailure,
);

await assertUnsettled({
  tx: database,
  order,
  payment,
  provider,
  event,
});
    const results = await Promise.allSettled([
      settleSandboxPayment(database, event.id),
      settleSandboxPayment(database, event.id),
    ]);

    const successful = results.filter(
      (result) =>
        result.status === "fulfilled" &&
        result.value.status === "settled",
    );

    assert.equal(successful.length, 1);

    for (const result of results) {
      if (result.status === "rejected") {
        // PostgreSQL may reject a conflicting
        // Serializable transaction.
        assert.equal(result.reason.code, "P2034");
      } else {
        assert.ok(
          ["settled", "already_settled"].includes(
            result.value.status,
          ),
        );
      }
    }

    const settledPayment =
      await database.payment.findUniqueOrThrow({
        where: { id: payment.id },
      });

    const paidOrder =
      await database.order.findUniqueOrThrow({
        where: { id: order.id },
      });

    assert.equal(
      settledPayment.status,
      "SUCCEEDED",
    );

    assert.equal(
      settledPayment.settlementEventId,
      event.id,
    );

    assert.equal(paidOrder.status, "PAID");

    // Confirm that retrying cannot settle it again.
    const retry = await settleSandboxPayment(
      database,
      event.id,
    );

    assert.equal(retry.status, "already_settled");

    await assertQueuedFulfillment({
  tx: database,
  order,
  payment,
  event,
});

    const finalPayment =
      await database.payment.findUniqueOrThrow({
        where: { id: payment.id },
      });

    assert.deepEqual(
      finalPayment.completedAt,
      settledPayment.completedAt,
    );
    await verifyWorkerRecovery(database, { order, payment, event });
    await verifyCredentialDelivery(database, order);
    await verifySupplierPurchaseRecovery(database, order.id);
  } finally {
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) {
        delete process.env[key];
      } else {
        process.env[key] = value;
      }
    }

    await database.$disconnect();
  }
});
test("supplier pricing accepts a sandbox payable order", async () => {
  await withDatabase(async (tx) => {
    const order = await createOrder(tx, "PAYABLE", {
      pricingSource: "CATPROXIES_LISTED_PRICE",
      supplierPackageId: "mock-supplier-package",
    });

    assert.equal(order.mode, "PAYABLE");
    assert.equal(order.status, "AWAITING_PAYMENT");
    assert.equal(order.paymentEnvironment, "SANDBOX");
    assert.equal(order.pricingSource, "CATPROXIES_LISTED_PRICE");
    assert.equal(order.supplierPackageId, "mock-supplier-package");
  });
});

test("supplier pricing rejects a missing package ID", async () => {
  await assert.rejects(
    withDatabase(async (tx) => {
      await createOrder(tx, "PAYABLE", {
        pricingSource: "CATPROXIES_LISTED_PRICE",
        supplierPackageId: null,
      });
    }),
    /Order_supplier_pricing_check/,
  );
});

test("supplier pricing rejects a blank package ID", async () => {
  await assert.rejects(
    withDatabase(async (tx) => {
      await createOrder(tx, "PAYABLE", {
        pricingSource: "CATPROXIES_LISTED_PRICE",
        supplierPackageId: "   ",
      });
    }),
    /Order_supplier_pricing_check/,
  );
});

test("supplier pricing rejects test orders", async () => {
  await assert.rejects(
    withDatabase(async (tx) => {
      await createOrder(tx, "TEST", {
        pricingSource: "CATPROXIES_LISTED_PRICE",
        supplierPackageId: "mock-supplier-package",
      });
    }),
    /Order_supplier_pricing_check/,
  );
});

test("supplier pricing accepts a production payable order with a supplier package", async () => {
  await withDatabase(async (tx) => {
    const order = await createOrder(tx, "PAYABLE", {
      pricingSource: "CATPROXIES_LISTED_PRICE",
      supplierPackageId: "mock-supplier-package",
      paymentEnvironment: "PRODUCTION",
    });
    assert.equal(order.status, "AWAITING_PAYMENT");
    assert.equal(order.paymentEnvironment, "PRODUCTION");
    assert.equal(order.supplierPackageId, "mock-supplier-package");
  });
});
test("fulfillment rejects an unpaid order", async () => {
  await assert.rejects(
    withDatabase(async (tx) => {
      const order = await createOrder(tx);

      const { payment, event } =
        await createEvidence(tx, order);

      await tx.orderFulfillment.create({
        data: {
          orderId: order.id,
          paymentId: payment.id,
          settlementEventId: event.id,
          purchaseSnapshot: {},
        },
      });
    }),
    /Fulfillment requires matching settled sandbox payment/,
  );
});
test("fulfillment rejects an unrelated payment", async () => {
  await assert.rejects(
    withDatabase(async (tx) => {
      const order = await createOrder(tx);

      const { payment, event } =
        await createEvidence(tx, order);

      await succeedPayment(tx, payment, event);
      await markPaid(tx, order);

      const otherOrder = await createOrder(tx);

      const otherEvidence =
        await createEvidence(tx, otherOrder);

      await tx.orderFulfillment.create({
        data: {
          orderId: order.id,
          paymentId: otherEvidence.payment.id,
          settlementEventId: event.id,
          purchaseSnapshot: {},
        },
      });
    }),
    /Fulfillment requires matching settled sandbox payment/,
  );
});
test("fulfillment rejects unrelated settlement evidence", async () => {
  await assert.rejects(
    withDatabase(async (tx) => {
      const order = await createOrder(tx);

      const { payment, event } =
        await createEvidence(tx, order);

      await succeedPayment(tx, payment, event);
      await markPaid(tx, order);

      const otherOrder = await createOrder(tx);

      const otherEvidence =
        await createEvidence(tx, otherOrder);

      await tx.orderFulfillment.create({
        data: {
          orderId: order.id,
          paymentId: payment.id,
          settlementEventId: otherEvidence.event.id,
          purchaseSnapshot: {},
        },
      });
    }),
    /Fulfillment requires matching settled sandbox payment/,
  );
});
test("fulfillment protects the purchase snapshot", async (t) => {
  await assert.rejects(
    withServiceFixture(t, async (ctx) => {
      const result = await settleSandboxPayment(
        ctx.database,
        ctx.event.id,
      );

      assert.equal(result.status, "settled");

      await assertQueuedFulfillment(ctx);

      await ctx.tx.orderFulfillment.update({
        where: { orderId: ctx.order.id },
        data: {
          purchaseSnapshot: {
            packageId: "manipulated-package",
          },
        },
      });
    }),
    /Fulfillment identity is immutable/,
  );
});
test("fulfillment does not backfill previously paid orders", async (t) => {
  await withServiceFixture(t, async (ctx) => {
    await ctx.tx.providerPayment.update({
      where: { id: ctx.provider.id },
      data: {
        verificationStatus: "VERIFIED",
        lastVerifiedAt: new Date(),
        completedAt: new Date(),
      },
    });

    await ctx.tx.paymentEvent.update({
      where: { id: ctx.event.id },
      data: {
        processingStatus: "PROCESSED",
        processedAt: new Date(),
      },
    });

    await succeedPayment(
      ctx.tx,
      ctx.payment,
      ctx.event,
    );

    await markPaid(ctx.tx, ctx.order);

    const result = await settleSandboxPayment(
      ctx.database,
      ctx.event.id,
    );

    assert.equal(result.status, "already_settled");

    const count = await ctx.tx.orderFulfillment.count({
      where: { orderId: ctx.order.id },
    });

    assert.equal(count, 0);

    await ctx.tx.$executeRaw`SET CONSTRAINTS ALL IMMEDIATE`;
  });
});

async function verifyWorkerRecovery(database, { order, payment, event }) {
  await database.$transaction(async (guard) => {
    // Skip any unrelated jobs left by older test runs.
    await guard.$queryRaw`
      SELECT "orderId" FROM "OrderFulfillment"
      WHERE "status" = 'QUEUED' AND "orderId" <> ${order.id}::uuid
      FOR UPDATE
    `;

    const interrupted = new Error("Worker interrupted after writing a result");
    const failingWorker = {
      $transaction(callback, config) {
        return database.$transaction(async (tx) => {
          assert.equal((await callback(tx)).status, "completed");
          assert.deepEqual(await processNextSimulatedFulfillment(database), { status: "empty" });
          throw interrupted;
        }, config);
      },
    };
    await assert.rejects(processNextSimulatedFulfillment(failingWorker), (error) => error === interrupted);
    await assertQueuedFulfillment({ tx: database, order, payment, event });
    assert.equal(await database.proxyCredential.count({ where: { orderId: order.id } }), 0);

    let backendTerminated = false;
    const disconnectedWorker = {
      $transaction(callback, config) {
        return database.$transaction(async (tx) => {
          const [{ pid }] = await tx.$queryRaw`SELECT pg_backend_pid() AS pid`;
          assert.equal((await callback(tx)).status, "completed");
          const [{ terminated }] = await database.$queryRaw`
            SELECT pg_terminate_backend(${pid}::integer, 1000) AS terminated
          `;
          backendTerminated = terminated;
        }, config);
      },
    };
    await assert.rejects(processNextSimulatedFulfillment(disconnectedWorker));
    assert.equal(backendTerminated, true);
    await assertQueuedFulfillment({ tx: database, order, payment, event });
    assert.equal(await database.proxyCredential.count({ where: { orderId: order.id } }), 0);

    const results = await Promise.all([
      processNextSimulatedFulfillment(database),
      processNextSimulatedFulfillment(database),
    ]);
    const completed = {
      status: "completed", orderId: order.id, simulatedReference: `simulated-${order.id}`,
    };
    assert.deepEqual(results.sort((a, b) => a.status.localeCompare(b.status)), [completed, { status: "empty" }]);
    const job = await database.orderFulfillment.findUniqueOrThrow({ where: { orderId: order.id } });
    assert.equal(job.status, "COMPLETED");
    assert.equal(job.simulatedReference, completed.simulatedReference);
    assert.ok(job.processedAt);
    assert.equal(job.failureCode, null);
    await assert.rejects(database.orderFulfillment.update({
      where: { orderId: order.id }, data: { status: "QUEUED", simulatedReference: null, processedAt: null },
    }), /Processed fulfillment is immutable/);
  }, { timeout: 15_000 });
}

test("simulated fulfillment holds an invalid snapshot for review", async (t) => {
  await withServiceFixture(t, async (ctx) => {
    assert.equal((await settleSandboxPayment(ctx.database, ctx.event.id)).status, "settled");
    await ctx.tx.orderFulfillment.update({
      where: { orderId: ctx.order.id }, data: { createdAt: new Date(0) },
    });
    const worker = { $transaction: (callback) => callback(ctx.tx) };
    assert.deepEqual(await processNextSimulatedFulfillment(worker), {
      status: "review_required", orderId: ctx.order.id,
    });
    const job = await ctx.tx.orderFulfillment.findUniqueOrThrow({ where: { orderId: ctx.order.id } });
    assert.equal(job.status, "REVIEW_REQUIRED");
    assert.equal(job.failureCode, "INVALID_SNAPSHOT");
    assert.equal(job.simulatedReference, null);
    assert.ok(job.processedAt);
  });
});

for (const reason of ["INSUFFICIENT_BALANCE", "STOCK_UNAVAILABLE"]) {
  test(`rehearsal records a definitive ${reason.toLowerCase()} without dispatching again`, async (t) => {
    await withServiceFixture(t, async (ctx) => {
      assert.equal((await settleSandboxPayment(ctx.database, ctx.event.id)).status, "settled");
      await ctx.tx.orderFulfillment.update({ where: { orderId: ctx.order.id }, data: { createdAt: new Date(0) } });
      const worker = { $transaction: (callback) => callback(ctx.tx) };
      assert.equal((await processNextSimulatedFulfillment(worker)).status, "completed");
      await prepareSupplierPurchase(ctx.tx, ctx.order.id, 2100);
      let calls = 0;
      const gateway = {
        async purchase({ idempotencyKey }) { calls++; return { status: "rejected", idempotencyKey, reason }; },
        async lookup() { assert.fail("A rejected order must stay rejected."); },
      };
      assert.deepEqual(await dispatchSupplierPurchase(ctx.tx, ctx.order.id, gateway), { status: "REJECTED" });
      assert.equal(await dispatchSupplierPurchase(ctx.tx, ctx.order.id, gateway), null);
      assert.equal(await reconcileSupplierPurchase(ctx.tx, ctx.order.id, gateway), null);
      const purchase = await ctx.tx.supplierPurchase.findUniqueOrThrow({ where: { orderId: ctx.order.id } });
      assert.equal(purchase.rejectionReason, reason);
      assert.equal(purchase.supplierReference, null);
      assert.equal(calls, 1);
    }, { order: { packageId: "100", configuration: { variantId: "traffic" },
      pricingSource: "CATPROXIES_LISTED_PRICE", supplierPackageId: "mock-ipv6-package" } });
  });
}

async function verifySupplierPurchaseRecovery(database, orderId) {
  const purchases = await Promise.all([
    prepareSupplierPurchase(database, orderId, 2100),
    prepareSupplierPurchase(database, orderId, 2100),
  ]);
  assert.equal(purchases[0].idempotencyKey, `uniproxy-${orderId}`);
  assert.deepEqual(purchases[0], purchases[1]);
  await assert.rejects(prepareSupplierPurchase(database, orderId, 2000), /cost limit conflicts/);

  let requests = 0;
  let recovered = false;
  let observation = { status: "unknown" };
  let lastLookupReference;
  const providerReference = `mock-${orderId}`;
  const gateway = {
    async purchase(input) {
      requests++;
      assert.equal(input.idempotencyKey, purchases[0].idempotencyKey);
      assert.equal(input.maximumCostCents, 2100);
      const row = await database.supplierPurchase.findUniqueOrThrow({ where: { orderId } });
      assert.equal(row.status, "DISPATCHING");
      assert.equal((await recoverInterruptedSupplierPurchase(database, orderId)).count, 0);
      const later = new Date(Date.now() + 6 * 60_000);
      assert.equal((await recoverInterruptedSupplierPurchase(database, orderId, later)).count, 1);
      recovered = true;
      throw new Error("Mock connection dropped after dispatch");
    },
    async lookup(key, reference) {
      assert.equal(key, purchases[0].idempotencyKey);
      lastLookupReference = reference;
      return observation;
    },
  };

  const dispatched = await Promise.all([
    dispatchSupplierPurchase(database, orderId, gateway),
    dispatchSupplierPurchase(database, orderId, gateway),
  ]);
  assert.equal(requests, 1);
  assert.equal(recovered, true);
  assert.equal(dispatched.filter((result) => result?.status === "UNKNOWN").length, 1);
  assert.ok(dispatched.includes(null));
  assert.equal(await dispatchSupplierPurchase(database, orderId, gateway), null);

  observation = { status: "confirmed", idempotencyKey: "unrelated", reference: "wrong-reference", costCents: 2000 };
  assert.deepEqual(await reconcileSupplierPurchase(database, orderId, gateway), { status: "UNKNOWN" });
  assert.equal(lastLookupReference, null);
  observation = { status: "provisioning", idempotencyKey: purchases[0].idempotencyKey, reference: providerReference };
  assert.deepEqual(await reconcileSupplierPurchase(database, orderId, gateway), { status: "UNKNOWN" });
  observation = { status: "confirmed", idempotencyKey: purchases[0].idempotencyKey, reference: providerReference, costCents: 2101 };
  assert.deepEqual(await reconcileSupplierPurchase(database, orderId, gateway), { status: "UNKNOWN" });
  assert.equal(lastLookupReference, providerReference);
  observation = { ...observation, reference: "unrelated-provider-order", costCents: 2000 };
  assert.deepEqual(await reconcileSupplierPurchase(database, orderId, gateway), { status: "UNKNOWN" });
  observation = { status: "rejected", idempotencyKey: purchases[0].idempotencyKey, reason: "STOCK_UNAVAILABLE" };
  assert.deepEqual(await reconcileSupplierPurchase(database, orderId, gateway), { status: "UNKNOWN" });
  observation = { status: "confirmed", idempotencyKey: purchases[0].idempotencyKey, reference: providerReference, costCents: 2000 };
  assert.deepEqual(await reconcileSupplierPurchase(database, orderId, gateway), { status: "CONFIRMED" });
  assert.equal(await dispatchSupplierPurchase(database, orderId, gateway), null);
  assert.equal(requests, 1);
}

async function verifyCredentialDelivery(database, order) {
  const customer = { id: order.customerId, role: "CUSTOMER" };
  const envelope = await database.proxyCredential.findUniqueOrThrow({ where: { orderId: order.id } });
  const delivery = await readCustomerProxyCredential(database, customer, order.id);
  assert.equal(delivery.environment, "sandbox");
  assert.equal(delivery.proxy.host, "proxy.uniproxy.invalid");
  assert.match(delivery.proxy.username, /^[a-f0-9]{24}$/);
  assert.match(delivery.proxy.password, /^[a-f0-9]{48}$/);
  assert.equal(envelope.keyId, "test-key");
  assert.equal(Buffer.from(envelope.ciphertext).includes(delivery.proxy.password), false);
  assert.equal(await readCustomerProxyCredential(database, { ...customer, id: randomUUID() }, order.id), null);
  assert.equal(await readCustomerProxyCredential(database, { ...customer, role: "ADMIN" }, order.id), null);
  assert.equal(await readCustomerProxyCredential(database, customer, randomUUID()), null);

  const originalKeyId = process.env.UNIPROXY_PROXY_CREDENTIAL_KEY_ID;
  const originalKeys = process.env.UNIPROXY_PROXY_CREDENTIAL_KEYS;
  const rotatedKeys = { ...JSON.parse(originalKeys), next: randomBytes(32).toString("hex") };
  try {
    process.env.UNIPROXY_PROXY_CREDENTIAL_KEY_ID = "next";
    process.env.UNIPROXY_PROXY_CREDENTIAL_KEYS = JSON.stringify(rotatedKeys);
    assert.deepEqual(await readCustomerProxyCredential(database, customer, order.id), delivery);

    delete rotatedKeys[originalKeyId];
    process.env.UNIPROXY_PROXY_CREDENTIAL_KEYS = JSON.stringify(rotatedKeys);
    await assert.rejects(readCustomerProxyCredential(database, customer, order.id), /credentials are temporarily unavailable/);
  } finally {
    process.env.UNIPROXY_PROXY_CREDENTIAL_KEY_ID = originalKeyId;
    process.env.UNIPROXY_PROXY_CREDENTIAL_KEYS = originalKeys;
  }

  const altered = { proxyCredential: { findFirst: async () => ({ ...envelope, expiresAt: new Date(envelope.expiresAt.getTime() + 1) }) } };
  await assert.rejects(readCustomerProxyCredential(altered, customer, order.id), /credentials are temporarily unavailable/);
  await database.$transaction(async (tx) => {
    await tx.proxyCredential.update({
      where: { orderId: order.id }, data: { createdAt: new Date(0), expiresAt: new Date(1) },
    });
    assert.equal(await readCustomerProxyCredential(tx, customer, order.id), null);
  });
}
