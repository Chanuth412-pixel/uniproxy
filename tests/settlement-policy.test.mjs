
import test from "node:test";
import assert from "node:assert/strict";

import * as settlementModule
  from "../app/lib/payments/settlement-policy.server.ts";

const { assessPaymentForSettlement } =
  settlementModule.default ?? settlementModule;

const payment = {
  payment_id: "12345",
  payment_status: "finished",
  pay_currency: "btc",
  pay_amount: "0.00025000",
  actually_paid: "0.00025000",
};

test("accepts an exact payment as a candidate", () => {
  assert.deepEqual(
    assessPaymentForSettlement(payment),
    { status: "candidate" },
  );
});

test("compares amounts with different decimal lengths", () => {
  const result = assessPaymentForSettlement({
    ...payment,
    actually_paid: "0.00025",
  });

  assert.equal(result.status, "candidate");
});

test("detects underpayments", () => {
  const result = assessPaymentForSettlement({
    ...payment,
    actually_paid: "0.00024999",
  });

  assert.equal(result.reason, "underpayment");
});

test("detects overpayments", () => {
  const result = assessPaymentForSettlement({
    ...payment,
    actually_paid: "0.00025001",
  });

  assert.equal(result.reason, "overpayment");
});

test("keeps confirming payments pending", () => {
  const result = assessPaymentForSettlement({
    ...payment,
    payment_status: "confirming",
  });

  assert.equal(result.status, "pending");
});

test("rejects missing payment amounts", () => {
  const result = assessPaymentForSettlement({
    ...payment,
    actually_paid: undefined,
  });

  assert.equal(
    result.reason,
    "missing_payment_details",
  );
});

test("requires review for partial payments", () => {
  const result = assessPaymentForSettlement({
    ...payment,
    payment_status: "partially_paid",
  });

  assert.equal(result.reason, "partial_payment");
});

test("does not settle refunded payments", () => {
  const result = assessPaymentForSettlement({
    ...payment,
    payment_status: "refunded",
  });

  assert.equal(result.reason, "refunded_payment");
});

test("does not settle expired payments", () => {
  const result = assessPaymentForSettlement({
    ...payment,
    payment_status: "expired",
  });

  assert.equal(result.status, "unpaid");
});

test("requires review for multiple payments", () => {
  const result = assessPaymentForSettlement({
    ...payment,
    payment_extra_ids: ["67890"],
  });

  assert.equal(result.reason, "multiple_payments");
});

test("rejects invalid zero-value payments", () => {
  const result = assessPaymentForSettlement({
    ...payment,
    pay_amount: "0",
    actually_paid: "0",
  });

  assert.equal(
    result.reason,
    "invalid_expected_amount",
  );
});
