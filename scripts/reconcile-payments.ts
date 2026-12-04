
import { getDatabase } from "../app/lib/db.server";

import {
  processSandboxReconciliationBatch,
} from "../app/lib/payments/reconciliation-worker.server";

async function main() {
  const args = process.argv.slice(2);
  const mode = args[0] ?? "--dry-run";

  if (
    args.length > 1 ||
    !["--dry-run", "--run-sandbox"].includes(mode)
  ) {
    throw new Error("Invalid execution mode");
  }

  if (mode === "--run-sandbox") {
    if (
      process.env.NOWPAYMENTS_ENABLED?.trim() !== "true" ||
      process.env.NOWPAYMENTS_ENVIRONMENT?.trim() !== "sandbox" ||
      !process.env.NOWPAYMENTS_SANDBOX_API_KEY?.trim()
    ) {
      throw new Error("Sandbox payments are not configured");
    }
  }

  const database = getDatabase();

  try {
    // Dry run: inspect the queue without contacting NOWPayments.
    if (mode === "--dry-run") {
      const pending = await database.paymentEvent.count({
        where: {
          environment: "SANDBOX",
          source: "IPN",
          processingStatus: "PENDING",
        },
      });

      console.log("Reconciliation dry run");
      console.log(`Pending sandbox events: ${pending}`);
      console.log("No provider requests were made.");

      return;
    }

    let cursor:
      | { receivedAt: Date; id: string }
      | undefined;

    const totals = {
      scanned: 0,
      recorded: 0,
      reviewRequired: 0,
      alreadyProcessed: 0,
      failed: 0,
    };

    // Process at most five batches per execution.
    for (let batch = 0; batch < 5; batch++) {
      const result =
        await processSandboxReconciliationBatch(
          database,
          {
            limit: 20,
            cursor,
          },
        );

      totals.scanned += result.scanned;
      totals.recorded += result.recorded;
      totals.reviewRequired += result.reviewRequired;
      totals.alreadyProcessed += result.alreadyProcessed;
      totals.failed += result.failed;

      if (!result.nextCursor) break;

      cursor = result.nextCursor;
    }

    console.log("Reconciliation summary");
    console.table(totals);

    if (totals.failed > 0) {
      process.exitCode = 1;
    }
  } finally {
    await database.$disconnect();
  }
}

main().catch(() => {
  console.error(
    "Reconciliation execution failed. Check configuration and database availability.",
  );

  process.exitCode = 1;
});
