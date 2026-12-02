"use client";

import { useActionState, useState } from "react";
import type { Location } from "../../lib/catalog/types";
import type { DatacenterAvailabilityState } from "../../lib/orders/datacenter-availability.actions";

type AvailabilityAction = (
  previousState: DatacenterAvailabilityState,
  formData: FormData,
) => Promise<DatacenterAvailabilityState>;

export function DatacenterAllocation({ count, forOrder = false, locations = [], availabilityAction, selection, idempotencyKey }: {
  count: number;
  forOrder?: boolean;
  locations?: readonly Location[];
  availabilityAction?: AvailabilityAction;
  selection?: string;
  idempotencyKey?: string;
}) {
  const [allocations, setAllocations] = useState<Readonly<Record<string, number>>>({});
  const [availabilityState, submitAvailability, pending] = useActionState(availabilityAction ?? unavailableAction, null);
  const allocated = locations.reduce((sum, { id }) => sum + (allocations[id] ?? 0), 0);
  const remaining = count - allocated;
  const totalAvailable = locations.reduce((sum, location) => sum + (location.available ?? count), 0);
  const status = locations.some(({ available }) => available !== undefined) && totalAvailable < count
    ? "Current country stock is below the IP count for this package."
    : remaining === 0 ? "All IPs allocated."
    : remaining > 0 ? `${remaining.toLocaleString("en-US")} IPs left to allocate.`
    : `Reduce the allocation by ${Math.abs(remaining).toLocaleString("en-US")} IPs.`;

  const contents = (
    <fieldset className="checkout-allocation">
      <legend>Split your IPs by country</legend>
      <p>Allocate {count.toLocaleString("en-US")} IPs across the listed country pools. {forOrder ? "This allocation is for the temporary test order." : "This is a preview of the allocation."}</p>
      <div className="allocation-fields">
        {locations.map(({ id, label, available }) => (
          <label key={id}><span>{label}{available !== undefined && <small> · {available.toLocaleString("en-US")} available</small>}</span><input name={forOrder || availabilityAction ? `allocation.${id}` : undefined}
            type="number" min={0} max={available === undefined ? count : Math.min(count, available)} step={1} value={allocations[id] ?? ""}
            placeholder="0" aria-invalid={remaining < 0}
            onChange={(event) => {
              const max = available === undefined ? count : Math.min(count, available);
              const value = Math.max(0, Math.min(max, Math.trunc(Number(event.target.value) || 0)));
              setAllocations((current) => ({ ...current, [id]: value }));
            }} /></label>
        ))}
      </div>
      <p className="allocation-status" data-invalid={remaining < 0} role="status">{locations.length ? status : "No country pools are available."}</p>
      {availabilityAction && locations.length > 0 && (
        <>
          <button className="button button--secondary" type="submit" disabled={pending || remaining !== 0}>
            {pending ? "Checking availability…" : "Check current availability"}
          </button>
          <p className="allocation-status" role="status" aria-live="polite">{availabilityState?.message ?? "A stock check does not reserve the selected IPs."}</p>
        </>
      )}
    </fieldset>
  );

  if (!availabilityAction) return contents;
  return (
    <form action={submitAvailability}>
      <input type="hidden" name="selection" value={selection ?? ""} />
      <input type="hidden" name="idempotencyKey" value={idempotencyKey ?? ""} />
      {contents}
    </form>
  );
}

const unavailableAction: AvailabilityAction = async () => ({
  ok: false, message: "Live country availability checks are not available.",
});
