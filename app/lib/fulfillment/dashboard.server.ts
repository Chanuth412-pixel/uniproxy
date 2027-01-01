import "server-only";

import type { FulfillmentStatus, PrismaClient } from "../../generated/prisma/client";
import { isCustomerTesting } from "../customer-mode.server";

type Customer = { id: string; role: string };

function sandboxPlans(customerId: string) {
  return {
    executionMode: "SIMULATED",
    order: { customerId, customer: { role: "CUSTOMER" }, mode: "PAYABLE", status: "PAID", paymentEnvironment: "SANDBOX" },
    payment: { customerId, purpose: "ORDER_PAYMENT", environment: "SANDBOX" },
  } as const;
}

export function countReadySandboxPlans(database: PrismaClient, customer: Customer) {
  if (customer.role !== "CUSTOMER" || !isCustomerTesting()) return Promise.resolve(0);
  const scope = sandboxPlans(customer.id);
  return database.orderFulfillment.count({
    where: {
      ...scope,
      status: "COMPLETED",
      payment: { ...scope.payment, deliverySuspendedAt: null },
      proxyCredential: { is: { expiresAt: { gt: new Date() } } },
    },
  });
}

export function listSandboxProxyPlans(database: PrismaClient, customer: Customer, take = 50) {
  if (customer.role !== "CUSTOMER" || !isCustomerTesting()) return Promise.resolve([]);
  return database.orderFulfillment.findMany({
    where: sandboxPlans(customer.id),
    select: {
      orderId: true, status: true,
      order: { select: { reference: true, packageName: true, bandwidthGb: true } },
      payment: { select: { deliverySuspendedAt: true } },
      proxyCredential: { select: { expiresAt: true } },
    },
    orderBy: [{ createdAt: "desc" }, { orderId: "desc" }],
    take,
  });
}

export async function loadAdminOperations(database: PrismaClient, admin: { role: string }, status?: FulfillmentStatus, showSandbox?: boolean) {
  if (admin.role !== "ADMIN") throw new Error("Administrator access is required.");
  const environment = isCustomerTesting() || showSandbox ? "SANDBOX" : "PRODUCTION";
  const reviewFilter = { environment, processingStatus: "REVIEW_REQUIRED" } as const;
  const uncertainFilter = { environment, creationStatus: "UNKNOWN" } as const;
  const [groups, paymentReviews, uncertainInvoices, callbackQueue, reviews, jobs, uncertainAttempts, awaitingDelivery] = await Promise.all([
    database.orderFulfillment.groupBy({ by: ["status"], _count: { _all: true } }),
    database.paymentEvent.count({ where: reviewFilter }),
    database.paymentAttempt.count({ where: uncertainFilter }),
    database.paymentEvent.aggregate({
      where: { environment, source: { in: ["IPN", "RECOVERY"] }, processingStatus: "PENDING" },
      _count: { _all: true }, _min: { receivedAt: true },
    }),
    database.paymentEvent.findMany({
      where: reviewFilter, orderBy: [{ receivedAt: "desc" }, { id: "desc" }], take: 20,
      select: { id: true, source: true, attemptReference: true, providerPaymentId: true, reasonCode: true, receivedAt: true },
    }),
    database.orderFulfillment.findMany({
      where: status ? { status } : undefined,
      select: {
        orderId: true, status: true, createdAt: true, failureCode: true,
        supplierPurchase: { select: { status: true, rejectionReason: true, supplierReference: true } },
        payment: { select: { deliverySuspendedAt: true } },
        order: { select: { reference: true, packageName: true } },
      },
      orderBy: [{ createdAt: "desc" }, { orderId: "desc" }],
      take: 50,
    }),
    database.paymentAttempt.findMany({
      where: uncertainFilter, orderBy: [{ createdAt: "desc" }, { id: "desc" }], take: 20,
      select: { reference: true, lastErrorCode: true, payment: { select: { order: { select: { reference: true } } } } },
    }),
    environment === "PRODUCTION" ? database.order.findMany({
      where: { mode: "PAYABLE", status: "PAID", paymentEnvironment: environment, fulfillment: { is: null },
        payment: { is: { status: "SUCCEEDED", deliverySuspendedAt: null } } },
      orderBy: [{ updatedAt: "asc" }, { id: "asc" }], take: 50,
      select: { id: true, reference: true, packageName: true },
    }) : Promise.resolve([]),
  ]);
  const counts = Object.fromEntries(groups.map(({ status: bucket, _count }) => [bucket, _count._all]));
  return { counts, environment, paymentReviews, uncertainInvoices, callbackQueue, reviews, jobs, uncertainAttempts, awaitingDelivery };
}
