import { formatTotal } from "../../lib/catalog/pricing";
import { isSandboxCheckoutEnabled } from "../../lib/orders/sandbox-checkout.server";
import { getTrustedInvoiceUrl } from "../../lib/payments/invoice-service.server";
import { isNowPaymentsProductionCheckoutEnabled, isNowPaymentsSandboxConfigured } from "../../lib/payments/nowpayments.server";
import type { listCustomerOrderPayments } from "../../lib/payments/payment-store.server";

type Payment = Awaited<ReturnType<typeof listCustomerOrderPayments>>[number];

const paymentDate = new Intl.DateTimeFormat("en", { dateStyle: "medium", timeStyle: "short", timeZone: "UTC" });
const paymentStatuses: Record<Payment["status"], string> = {
  PENDING: "Pending", REVIEW_REQUIRED: "Under review", SUCCEEDED: "Paid", CLOSED_UNPAID: "Closed unpaid", REFUNDED: "Refunded",
};
const invoiceStatuses: Record<Payment["attempts"][number]["creationStatus"], string> = {
  PREPARED: "Prepared", REQUESTING: "Creating", CREATED: "Created", UNKNOWN: "Unconfirmed", REJECTED: "Rejected",
};

export function PaymentTable({ payments, sandbox }: { payments: Payment[]; sandbox: boolean }) {
  const canResume = sandbox ? isSandboxCheckoutEnabled() && isNowPaymentsSandboxConfigured() : isNowPaymentsProductionCheckoutEnabled();
  const resumeLabel = sandbox ? "Resume sandbox payment" : "Resume payment";

  return (
    <div className="dash-order-table-wrap" role="region" aria-label="Payment history" tabIndex={0}>
      <table className="dash-order-table">
        <thead>
          <tr><th scope="col">Order reference</th><th scope="col">Amount</th><th scope="col">Payment status</th>
            <th scope="col">Invoice status</th><th scope="col">Created</th>
            <th scope="col"><span className="sr-only">Payment action</span></th></tr>
        </thead>
        <tbody>
          {payments.map((payment) => {
            const { order } = payment;
            if (!order) return null;

            const attempt = payment.attempts[0];
            const displayStatus = payment.deliverySuspendedAt ? "REFUNDED" : payment.status;
            const resumeUrl = canResume && payment.status === "PENDING" && order.status === "AWAITING_PAYMENT"
              && attempt?.creationStatus === "CREATED" && attempt.providerInvoiceId && attempt.invoiceUrl
              && attempt.providerPayments.length === 0
              ? getTrustedInvoiceUrl(attempt.invoiceUrl) : null;
            return (
              <tr key={payment.id}>
                <th scope="row">{order.reference}{sandbox && <><br /><small>Sandbox</small></>}</th>
                <td className="dash-order-price">{`${formatTotal(payment.expectedAmountCents)} ${payment.currency}`}</td>
                <td><span className="dash-order-status" data-status={displayStatus}>
                  {payment.deliverySuspendedAt && payment.status !== "REFUNDED" ? "Refund reported" : paymentStatuses[displayStatus]}
                </span></td>
                <td>{attempt ? invoiceStatuses[attempt.creationStatus] : "No invoice"}</td>
                <td><time dateTime={payment.createdAt.toISOString()}>{`${paymentDate.format(payment.createdAt)} UTC`}</time></td>
                <td>{resumeUrl && <a className="dash-order-link" href={resumeUrl} referrerPolicy="no-referrer"
                  aria-label={`${resumeLabel} for ${order.reference}`}>{resumeLabel}</a>}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
