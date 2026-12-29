
import { getDatabase } from "../app/lib/db.server";
import { isCustomerTesting } from "../app/lib/customer-mode.server";
import { markInterruptedSandboxInvoices } from "../app/lib/payments/payment-store.server";

import {
  processSandboxReconciliationBatch,
} from "../app/lib/payments/reconciliation-worker.server";

import {
  processSandboxSettlementBatch,
} from "../app/lib/payments/settlement-worker.server";

async function main() {
  const args = process.argv.slice(2);
  const mode = args[0] ?? "--dry-run";

  const allowedModes = [
    "--dry-run",
    "--run-sandbox",
    "--run-settlement-sandbox",
  ];

  if (
    args.length > 1 ||
    !allowedModes.includes(mode)
  ) {
    throw new Error("Invalid execution mode");
  }

  // All provider requests require explicit
  // sandbox configuration.
  if (mode !== "--dry-run") {
    if (
      !isCustomerTesting() || process.env.NOWPAYMENTS_ENABLED?.trim() !== "true" ||
      process.env.NOWPAYMENTS_ENVIRONMENT?.trim() !== "sandbox" ||
      !process.env.NOWPAYMENTS_SANDBOX_API_KEY?.trim()
    ) {
      throw new Error("Sandbox payments are not configured");
    }
  }

  const database = getDatabase();

  try {
    // Dry run: database inspection only.
    if (mode === "--dry-run") {
      const pendingCallbacks =
        await database.paymentEvent.count({
          where: {
            environment: "SANDBOX",
            source: "IPN",
            processingStatus: "PENDING",
          },
        });

      const pendingSettlementEvidence =
        await database.paymentEvent.count({
          where: {
            environment: "SANDBOX",
            source: "RECONCILIATION",
            processingStatus: "PENDING",
            payload: {
              path: ["payment_status"],
              equals: "finished",
            },
          },
        });

      console.log("Payment processing dry run");

      console.table({
        pendingCallbacks,
        pendingSettlementEvidence,
      });

      console.log(
        "No provider requests or payment updates were made.",
      );

      return;
    }

    let cursor:
      | { receivedAt: Date; id: string }
      | undefined;

    // Reconciliation mode.
    if (mode === "--run-sandbox") {
      const { count: interruptedInvoices } = await markInterruptedSandboxInvoices(database);
      const totals = {
        scanned: 0,
        recorded: 0,
        reviewRequired: 0,
        alreadyProcessed: 0,
        deferred: 0,
        retryScheduled: 0,
        throttled: false,
        interruptedInvoices,
        failed: 0,
      };

      for (let batch = 0; batch < 5; batch++) {
        const result =
          await processSandboxReconciliationBatch(
            database,
            { limit: 20, cursor },
          );

        totals.scanned += result.scanned;
        totals.recorded += result.recorded;
        totals.reviewRequired += result.reviewRequired;
        totals.alreadyProcessed += result.alreadyProcessed;
        totals.deferred += result.deferred;
        totals.retryScheduled += result.retryScheduled;
        totals.throttled ||= result.throttled;
        totals.failed += result.failed;

        if (!result.nextCursor) break;

        cursor = result.nextCursor;
      }

      console.log("Reconciliation summary");
      console.table(totals);

      if (totals.failed > 0) {
        process.exitCode = 1;
      }

      return;
    }

    // Settlement mode.
    const totals = {
      scanned: 0,
      settled: 0,
      alreadySettled: 0,
      reviewRequired: 0,
      deferred: 0,
      failed: 0,
    };

    for (let batch = 0; batch < 5; batch++) {
      const result =
        await processSandboxSettlementBatch(
          database,
          { limit: 20, cursor },
        );

      totals.scanned += result.scanned;
      totals.settled += result.settled;
      totals.alreadySettled += result.alreadySettled;
      totals.reviewRequired += result.reviewRequired;
      totals.deferred += result.deferred;
      totals.failed += result.failed;

      if (!result.nextCursor) break;

      cursor = result.nextCursor;
    }

    console.log("Sandbox settlement summary");
    console.table(totals);

    if (totals.failed > 0 || totals.reviewRequired > 0) {
      process.exitCode = 1;
    }
  } finally {
    await database.$disconnect();
  }
}

main().catch(() => {
  console.error(
    "Payment processing failed. Check execution mode, configuration and database availability.",
  );

  process.exitCode = 1;
});
