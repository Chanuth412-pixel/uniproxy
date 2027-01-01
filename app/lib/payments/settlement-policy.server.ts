
import "server-only";

import type {
  NowPaymentsPaymentStatus,
} from "./nowpayments.server";

type SettlementAssessment =
  | { status: "candidate" }
  | { status: "pending" }
  | {
      status: "review_required";
      reason: string;
    }
  | {
      status: "unpaid";
      reason: string;
    };

function review(
  reason: string,
): SettlementAssessment {
  return {
    status: "review_required",
    reason,
  };
}

// Compare decimal amounts without floating-point arithmetic.
function compareAmounts(
  first: string | number,
  second: string | number,
): number | null {
  const a = String(first);
  const b = String(second);

  const pattern = /^(0|[1-9]\d*)(\.\d+)?$/;

  if (
    a.length > 100 ||
    b.length > 100 ||
    !pattern.test(a) ||
    !pattern.test(b)
  ) {
    return null;
  }

  const [aWhole, aFraction = ""] = a.split(".");
  const [bWhole, bFraction = ""] = b.split(".");

  const scale = Math.max(
    aFraction.length,
    bFraction.length,
  );

  const left = BigInt(
    aWhole + aFraction.padEnd(scale, "0"),
  );

  const right = BigInt(
    bWhole + bFraction.padEnd(scale, "0"),
  );

  if (left > right) return 1;
  if (left < right) return -1;

  return 0;
}

// Use only after provider identity and invoice
// amount reconciliation has succeeded.
export function assessPaymentForSettlement(
  observation: NowPaymentsPaymentStatus,
): SettlementAssessment {
  switch (observation.payment_status) {
    case "waiting":
    case "confirming":
    case "confirmed":
    case "sending":
      return { status: "pending" };

    case "failed":
    case "expired":
      return {
        status: "unpaid",
        reason: observation.payment_status,
      };

    case "partially_paid":
      return review("partial_payment");

    case "refunded":
      return review("refunded_payment");

    case "finished":
      break;

    default:
      return review("unknown_status");
  }

  if (
    observation.parent_payment_id != null ||
    (observation.payment_extra_ids && observation.payment_extra_ids.length > 0)
  ) {
    return review("multiple_payments");
  }

  const expected = observation.pay_amount;
  const received = observation.actually_paid;

  if (
    expected == null ||
    received == null ||
    !observation.pay_currency?.trim()
  ) {
    return review("missing_payment_details");
  }

  if (compareAmounts(expected, "0") !== 1) {
    return review("invalid_expected_amount");
  }

  const comparison = compareAmounts(
    received,
    expected,
  );

  if (comparison === null) {
    return review("invalid_payment_amount");
  }

  if (comparison < 0) {
    return review("underpayment");
  }

  if (comparison > 0) {
    return review("overpayment");
  }

  return { status: "candidate" };
}
