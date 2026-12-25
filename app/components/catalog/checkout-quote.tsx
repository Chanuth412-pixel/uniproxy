import type { ReactNode } from "react";
import type { getCheckoutContext } from "../../lib/catalog/checkout-context.server";
import { formatRate, formatTotal, optionLabel } from "../../lib/catalog/pricing";
import type { Location } from "../../lib/catalog/types";
import type { DatacenterAvailabilityState } from "../../lib/orders/datacenter-availability.actions";
import { ButtonLink, IconTile } from "../ui";
import { DatacenterAllocation, DatacenterAllocationProvider } from "./datacenter-allocation";

type CheckoutContext = NonNullable<ReturnType<typeof getCheckoutContext>>;

export function CheckoutQuote({ context, description, children, forOrder = false, forSandbox = false, showCatalogSource = true, allocationLocations, reconfirmHref,
  availabilityAction, availabilityIdempotencyKey }: {
  context: CheckoutContext;
  description: string;
  children: ReactNode;
  forOrder?: boolean;
  forSandbox?: boolean;
  showCatalogSource?: boolean;
  allocationLocations?: readonly Location[];
  reconfirmHref?: string;
  availabilityAction?: (
    previousState: DatacenterAvailabilityState,
    formData: FormData,
  ) => Promise<DatacenterAvailabilityState>;
  availabilityIdempotencyKey?: string;
}) {
  const { id, product, selection } = context;
  const { variant, offer, extras, labels, quote: { totalCents, extras: selectedExtras } } = selection;

  const quote = (
    <div className="checkout-grid" data-tone={product.tone}>
      <section className="surface checkout-details" aria-labelledby="selection-heading">
        <div className="pricing-config-heading">
          <IconTile icon={product.icon} />
          <div><h2 id="selection-heading">{product.name}</h2><p>{variant.label}</p></div>
        </div>
        <dl className="checkout-lines">
          {variant.groups.map((group) => <div key={group.id}><dt>{group.label}</dt><dd>{optionLabel(group, offer)}</dd></div>)}
          {variant.fixedTerm && <div><dt>Duration</dt><dd>{variant.fixedTerm}</dd></div>}
          {labels.country && <div><dt>Country</dt><dd>{labels.country}</dd></div>}
          {labels.city && <div><dt>City</dt><dd>{labels.city}</dd></div>}
          {extras.carrier && <div><dt>Carrier</dt><dd>{labels.carrier ?? "To be confirmed"}</dd></div>}
          {selectedExtras.map(({ extra, count }) => <div key={extra.id}><dt>{extra.label}</dt>
            <dd>{extra.kind === "quantity" ? count : "Selected"}</dd></div>)}
        </dl>
        {id === "datacenter" && <DatacenterAllocation forOrder={forOrder} forSandbox={forSandbox}
          availabilityAction={availabilityAction}
          selection={context.query.toString()} idempotencyKey={availabilityIdempotencyKey} />}
      </section>
      <section className="surface pricing-summary checkout-total" aria-labelledby="checkout-total">
        <div className="pricing-summary-top"><span>Order summary</span><span className="price-chip">{showCatalogSource && process.env.NODE_ENV !== "production" ? (context.source === "catproxies" ? "[dev] Live preview" : "[dev] Temporary estimate") : "Estimate"}</span></div>
        <h2 id="checkout-total">Estimated total</h2>
        <div className="price-total">
          <div><span>USD</span><strong data-testid="checkout-selling-total">{formatTotal(totalCents)}</strong></div>
          {offer.basis && <span>{formatRate(totalCents, offer.basis.amount, offer.basis.unit)} per {offer.basis.unit}</span>}
        </div>
        <p className="quote-description">{description}</p>
        {context.quoteNeedsConfirmation
          ? <div className="checkout-quote-changed" role="alert">
            <p>{context.quotedTotal === null
              ? "Confirm the current price before continuing."
              : `The price changed from ${formatTotal(Number(context.quotedTotal))} to ${formatTotal(totalCents)}. Confirm the current quote to continue.`}</p>
            {reconfirmHref && <ButtonLink href={reconfirmHref}>Confirm current price</ButtonLink>}
          </div>
          : children}
      </section>
    </div>
  );

  return id === "datacenter"
    ? <DatacenterAllocationProvider count={Number(offer.choices.ips)} locations={allocationLocations}>{quote}</DatacenterAllocationProvider>
    : quote;
}
