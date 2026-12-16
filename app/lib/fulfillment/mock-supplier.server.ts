import "server-only";

import {
  validateFulfillmentSnapshot,
} from "./policy.server";

import { isOrderUuid } from "../orders/order-request";

type SimulatedPurchaseInput = {
  orderId: string;
  executionMode: string;
  purchaseSnapshot: unknown;
};

export function simulateSupplierPurchase(
  input: SimulatedPurchaseInput,
) {
  if (input.executionMode !== "SIMULATED") {
    throw new Error(
      "Only simulated fulfillment is supported",
    );
  }

  if (!isOrderUuid(input.orderId)) {
    throw new Error("Invalid fulfillment order ID");
  }

  const purchase = validateFulfillmentSnapshot(
    input.purchaseSnapshot,
  );

  return {
    executionMode: "SIMULATED" as const,
    supplierReference:
      `simulated-${input.orderId.toLowerCase()}`,
    purchase,
  };
}

export type SimulatedPurchaseResult =
  ReturnType<typeof simulateSupplierPurchase>;