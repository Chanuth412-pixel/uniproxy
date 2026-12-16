import "server-only";

import type { FulfillmentStatus, PrismaClient } from "../../generated/prisma/client";

export function listCustomerProxyPlans(database: PrismaClient, customer: { id: string; role: string }, take = 50) {
  if (customer.role !== "CUSTOMER") return Promise.resolve([]);
  return database.orderFulfillment.findMany({
    where: { executionMode: "SIMULATED", order: { customerId: customer.id, customer: { role: "CUSTOMER" }, status: "PAID" } },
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

export async function loadAdminOperations(database: PrismaClient, admin: { role: string }, status?: FulfillmentStatus) {
  if (admin.role !== "ADMIN") throw new Error("Administrator access is required.");
  const reviewFilter = { environment: "SANDBOX", processingStatus: "REVIEW_REQUIRED" } as const;
  const [groups, paymentReviews, uncertainInvoices, reviews, jobs] = await Promise.all([
    database.orderFulfillment.groupBy({ by: ["status"], _count: { _all: true } }),
    database.paymentEvent.count({ where: reviewFilter }),
    database.paymentAttempt.count({ where: { environment: "SANDBOX", creationStatus: "UNKNOWN" } }),
    database.paymentEvent.findMany({
      where: reviewFilter, orderBy: [{ receivedAt: "desc" }, { id: "desc" }], take: 20,
      select: { id: true, source: true, attemptReference: true, reasonCode: true, receivedAt: true },
    }),
    database.orderFulfillment.findMany({
      where: status ? { status } : undefined,
      select: {
        orderId: true, status: true, createdAt: true, failureCode: true,
        supplierPurchase: { select: { status: true } }, payment: { select: { deliverySuspendedAt: true } },
        order: { select: { reference: true, packageName: true } },
      },
      orderBy: [{ createdAt: "desc" }, { orderId: "desc" }],
      take: 50,
    }),
  ]);
  const counts = Object.fromEntries(groups.map(({ status: bucket, _count }) => [bucket, _count._all]));
  return { counts, paymentReviews, uncertainInvoices, reviews, jobs };
}
