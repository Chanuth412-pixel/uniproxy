import { setTimeout as delay } from "node:timers/promises";
import { parseArgs } from "node:util";
import { getDatabase } from "../app/lib/db.server";
import { isCustomerTesting } from "../app/lib/customer-mode.server";
import { processSimulatedFulfillmentBatch } from "../app/lib/fulfillment/worker.server";

async function main() {
  const { values } = parseArgs({ options: {
    "dry-run": { type: "boolean" },
    once: { type: "boolean" },
    watch: { type: "boolean" },
    "batch-size": { type: "string", default: "20" },
  } });
  const modes = [values["dry-run"], values.once, values.watch].filter(Boolean);
  const limit = Number(values["batch-size"]);
  if (modes.length > 1 || !/^\d+$/.test(values["batch-size"]) || limit < 1 || limit > 100) {
    throw new Error("Invalid fulfillment worker options");
  }
  if ((values.once || values.watch) && !isCustomerTesting()) {
    console.error("Simulated fulfillment requires testing mode.");
    process.exitCode = 1;
    return;
  }

  const database = getDatabase();
  const shutdown = new AbortController();
  const stop = () => shutdown.abort();
  const signals: NodeJS.Signals[] = process.platform === "win32"
    ? ["SIGINT", "SIGTERM", "SIGBREAK"] : ["SIGINT", "SIGTERM"];
  for (const signal of signals) process.on(signal, stop);

  try {
    if (!values.once && !values.watch) {
      const queued = await database.orderFulfillment.count({
        where: { executionMode: "SIMULATED", status: "QUEUED" },
      });
      console.log(JSON.stringify({ queued }));
      return;
    }

    let failed = false;
    while (!shutdown.signal.aborted) {
      let waitMs = 1_000;
      try {
        const result = await processSimulatedFulfillmentBatch(database, { limit, signal: shutdown.signal });
        if (failed) console.log("Fulfillment database processing recovered.");
        failed = false;
        if (values.once || result.completed || result.reviewRequired) console.log(JSON.stringify(result));
        if (values.once) break;
        if (result.completed + result.reviewRequired === limit) continue;
      } catch (error) {
        if (values.once) throw error;
        if (!failed) console.error("Fulfillment processing failed. Retrying in five seconds.");
        failed = true;
        waitMs = 5_000;
      }
      await delay(waitMs, undefined, { signal: shutdown.signal }).catch((error: unknown) => {
        if (!shutdown.signal.aborted) throw error;
      });
    }
  } finally {
    for (const signal of signals) process.off(signal, stop);
    await database.$disconnect();
  }
}

main().catch(() => {
  console.error("Fulfillment processing failed. Check worker options, database availability and migrations.");
  process.exitCode = 1;
});
