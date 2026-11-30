import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { DashboardContent, DashboardHeading } from "../../../components/dashboard/dashboard-page";
import { OrderDetailsPanels } from "../../../components/dashboard/orders";
import { getDatabase } from "../../../lib/db.server";
import { findCustomerOrder } from "../../../lib/orders/order-store";

export const metadata: Metadata = { title: "Order Details" };

type OrderPageProps = { params: Promise<{ id: string }> };

async function OrderDetails({ params, customerId }: OrderPageProps & { customerId: string }) {
  const { id } = await params;
  const order = await findCustomerOrder(getDatabase(), customerId, id);
  if (!order) notFound();

  return <OrderDetailsPanels order={order} />;
}

export default function OrderDetailsPage({ params }: OrderPageProps) {
  return (
    <>
      <DashboardHeading title="Order Details" />
      <DashboardContent render={(user) => <OrderDetails params={params} customerId={user.id} />} />
    </>
  );
}
