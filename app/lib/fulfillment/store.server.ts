import "server-only";

import type {
  Prisma,
} from "../../generated/prisma/client";

type FulfillmentInput = {
  orderId: string;
  paymentId: string;
  settlementEventId: string;
  purchaseSnapshot: Prisma.InputJsonObject;
};

export async function enqueueSandboxFulfillment(
  tx: Prisma.TransactionClient,
  input: FulfillmentInput,
) {
  return tx.orderFulfillment.create({
    data: {
      orderId: input.orderId,
      paymentId: input.paymentId,
      settlementEventId: input.settlementEventId,
      purchaseSnapshot: input.purchaseSnapshot,
      status: "QUEUED",
      executionMode: "SIMULATED",
    },
  });
}