import { setTimeout as delay } from "node:timers/promises";
import { getDatabase } from "../app/lib/db.server";
import { isCustomerTesting } from "../app/lib/customer-mode.server";
import { isNowPaymentsProductionProcessingEnabled } from "../app/lib/payments/nowpayments.server";
import { markInterruptedInvoices } from "../app/lib/payments/payment-store.server";
import { enqueueProductionPaymentRecovery } from "../app/lib/payments/reconciliation-store.server";
import { processReconciliationBatch } from "../app/lib/payments/reconciliation-worker.server";
import { processSettlementBatch } from "../app/lib/payments/settlement-worker.server";

async function main() {
  const args = process.argv.slice(2);
  if (args.length === 1 && args[0] === "--watch-production") {
    if (!isNowPaymentsProductionProcessingEnabled()) throw new Error("Payment processing is not configured");
    const database = getDatabase();
    const shutdown = new AbortController();
    const stop = () => shutdown.abort();
    const signals: NodeJS.Signals[] = process.platform === "win32" ? ["SIGINT", "SIGTERM", "SIGBREAK"] : ["SIGINT", "SIGTERM"];
    for (const signal of signals) process.on(signal, stop);
    console.log("Production payment worker started.");
    try {
      while (!shutdown.signal.aborted) {
        try {
          await runCommand(["--run-production"], { database, signal: shutdown.signal });
        } catch {
          console.error("Production payment worker pass failed. Retrying in one minute.");
        }
        await delay(60_000, undefined, { signal: shutdown.signal }).catch((error: unknown) => {
          if (!shutdown.signal.aborted) throw error;
        });
      }
    } finally {
      for (const signal of signals) process.off(signal, stop);
      await database.$disconnect();
    }
    return;
  }
  await runCommand(args);
}

async function runCommand(args: string[], watch?: { database: ReturnType<typeof getDatabase>; signal: AbortSignal }) {
  const [mode = "--dry-run", paymentId, ...extra] = args;
  const allowedModes = [
    "--dry-run", "--dry-run-production", "--run-sandbox", "--run-settlement-sandbox",
    "--run-production", "--recover-production",
  ];
  if (!allowedModes.includes(mode) || extra.length || (mode === "--recover-production") !== Boolean(paymentId)) {
    throw new Error("Invalid execution mode");
  }

  const production = mode.endsWith("-production");
  const environment = production ? "PRODUCTION" : "SANDBOX";
  const dryRun = mode === "--dry-run" || mode === "--dry-run-production";
  const sandboxConfigured = isCustomerTesting() && process.env.NOWPAYMENTS_ENABLED?.trim() === "true"
    && process.env.NOWPAYMENTS_ENVIRONMENT?.trim() === "sandbox" && Boolean(process.env.NOWPAYMENTS_SANDBOX_API_KEY?.trim());
  if (!dryRun && !(production ? isNowPaymentsProductionProcessingEnabled() : sandboxConfigured)) {
    throw new Error("Payment processing is not configured");
  }

  const database = watch?.database ?? getDatabase();
  try {
    if (dryRun) {
      const [pendingCallbacks, pendingRecovery, pendingSettlementEvidence, reviewRequired, uncertainInvoices, paidOrdersAwaitingFulfillment] =
        await Promise.all([
          database.paymentEvent.count({ where: { environment, source: "IPN", processingStatus: "PENDING" } }),
          database.paymentEvent.count({ where: { environment, source: "RECOVERY", processingStatus: "PENDING" } }),
          database.paymentEvent.count({ where: { environment, source: "RECONCILIATION", processingStatus: "PENDING",
            payload: { path: ["payment_status"], equals: "finished" } } }),
          database.paymentEvent.count({ where: { environment, processingStatus: "REVIEW_REQUIRED" } }),
          database.paymentAttempt.count({ where: { environment, creationStatus: "UNKNOWN" } }),
          database.order.count({ where: { paymentEnvironment: environment, mode: "PAYABLE", status: "PAID",
            fulfillment: { is: null }, payment: { is: { status: "SUCCEEDED", deliverySuspendedAt: null } } } }),
        ]);
      console.log(JSON.stringify({ environment, pendingCallbacks, pendingRecovery, pendingSettlementEvidence,
        reviewRequired, uncertainInvoices, paidOrdersAwaitingFulfillment }));
      return;
    }

    if (mode === "--recover-production" && paymentId) {
      await enqueueProductionPaymentRecovery(database, paymentId);
      console.log("Production payment lookup queued.");
      return;
    }

    let cursor: { receivedAt: Date; id: string } | undefined;
    if (mode !== "--run-settlement-sandbox") {
      const { count: interruptedInvoices } = await markInterruptedInvoices(database, environment);
      const totals = {
        scanned: 0, recorded: 0, reviewRequired: 0, alreadyProcessed: 0, deferred: 0,
        retryScheduled: 0, throttled: false, blocked: false, interruptedInvoices, failed: 0,
      };
      for (let batch = 0; batch < 5 && !watch?.signal.aborted; batch++) {
        const result = await processReconciliationBatch(database, environment, { limit: 20, cursor });
        totals.scanned += result.scanned;
        totals.recorded += result.recorded;
        totals.reviewRequired += result.reviewRequired;
        totals.alreadyProcessed += result.alreadyProcessed;
        totals.deferred += result.deferred;
        totals.retryScheduled += result.retryScheduled;
        totals.throttled ||= result.throttled;
        totals.blocked ||= result.blocked;
        totals.failed += result.failed;
        if (!result.nextCursor) break;
        cursor = result.nextCursor;
      }
      if (!watch || totals.scanned || totals.interruptedInvoices) console.log(JSON.stringify({ environment, stage: "reconciliation", ...totals }));
      if (!watch && (totals.failed > 0 || (production && totals.reviewRequired > 0))) process.exitCode = 1;
      if (!production || totals.throttled || totals.blocked) return;
    }

    cursor = undefined;
    const totals = { scanned: 0, settled: 0, alreadySettled: 0, reviewRequired: 0, deferred: 0,
      retryScheduled: 0, throttled: false, blocked: false, failed: 0 };
    for (let batch = 0; batch < 5 && !watch?.signal.aborted; batch++) {
      const result = await processSettlementBatch(database, environment, { limit: 20, cursor });
      totals.scanned += result.scanned;
      totals.settled += result.settled;
      totals.alreadySettled += result.alreadySettled;
      totals.reviewRequired += result.reviewRequired;
      totals.deferred += result.deferred;
      totals.retryScheduled += result.retryScheduled;
      totals.throttled ||= result.throttled;
      totals.blocked ||= result.blocked;
      totals.failed += result.failed;
      if (!result.nextCursor) break;
      cursor = result.nextCursor;
    }
    if (!watch || totals.scanned) console.log(JSON.stringify({ environment, stage: "settlement", ...totals }));
    if (!watch && (totals.failed > 0 || totals.reviewRequired > 0)) process.exitCode = 1;
  } finally {
    if (!watch) await database.$disconnect();
  }
}

main().catch(() => {
  console.error("Payment processing failed. Check execution mode, configuration and database availability.");
  process.exitCode = 1;
});
