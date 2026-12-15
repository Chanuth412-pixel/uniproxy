import "server-only";

import type { FulfillmentStatus, PrismaClient } from "../../generated/prisma/client";

export function listCustomerProxyPlans(database: PrismaClient, customer: { id: string; role: string }) {
  if (customer.role !== "CUSTOMER") return Promise.resolve([]);
  return database.orderFulfillment.findMany({
    where: { executionMode: "SIMULATED", order: { customerId: customer.id, customer: { role: "CUSTOMER" }, status: "PAID" } },
    select: {
      orderId: true, status: true, processedAt: true,
      order: { select: { reference: true, packageName: true, productType: true, bandwidthGb: true, durationDays: true } },
      proxyCredential: { select: { expiresAt: true } },
    },
    orderBy: [{ createdAt: "desc" }, { orderId: "desc" }],
    take: 50,
  });
}

export async function loadAdminOperations(database: PrismaClient, admin: { role: string }, status?: FulfillmentStatus) {
  if (admin.role !== "ADMIN") throw new Error("Administrator access is required.");
  const [groups, paymentReviews, uncertainInvoices, jobs] = await Promise.all([
    database.orderFulfillment.groupBy({ by: ["status"], _count: { _all: true } }),
    database.payment.count({ where: { environment: "SANDBOX", status: "REVIEW_REQUIRED" } }),
    database.paymentAttempt.count({ where: { environment: "SANDBOX", creationStatus: "UNKNOWN" } }),
    database.orderFulfillment.findMany({
      where: status ? { status } : undefined,
      select: {
        orderId: true, status: true, createdAt: true, failureCode: true,
        supplierPurchase: { select: { status: true } },
        order: { select: { reference: true, packageName: true } },
      },
      orderBy: [{ createdAt: "desc" }, { orderId: "desc" }],
      take: 50,
    }),
  ]);
  const counts = Object.fromEntries(groups.map(({ status: bucket, _count }) => [bucket, _count._all]));
  return { counts, paymentReviews, uncertainInvoices, jobs };
}
