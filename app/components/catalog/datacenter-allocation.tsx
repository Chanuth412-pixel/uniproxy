"use client";

import { createContext, useActionState, useContext, useState, type ReactNode } from "react";
import { useFormStatus } from "react-dom";
import type { Location } from "../../lib/catalog/types";
import type { DatacenterAvailabilityState } from "../../lib/orders/datacenter-availability.actions";

type AvailabilityAction = (
  previousState: DatacenterAvailabilityState,
  formData: FormData,
) => Promise<DatacenterAvailabilityState>;

export function getDatacenterAllocationStatus(
  count: number, locations: readonly Location[], allocations: Readonly<Record<string, number>>,
) {
  let allocated = 0;
  let exceedsStock = false;
  for (const { id, available } of locations) {
    const quantity = allocations[id] ?? 0;
    allocated += quantity;
    if (available !== undefined && quantity > available) exceedsStock = true;
  }
  const remaining = count - allocated;
  return { remaining, exceedsStock, ready: remaining === 0 && !exceedsStock };
}

const DatacenterAllocationContext = createContext<({
  count: number;
  locations: readonly Location[];
  allocations: Readonly<Record<string, number>>;
  setAllocation: (id: string, quantity: number) => void;
} & ReturnType<typeof getDatacenterAllocationStatus>) | null>(null);

export function DatacenterAllocationProvider({ count, locations = [], children }: {
  count: number;
  locations?: readonly Location[];
  children: ReactNode;
}) {
  const [allocations, setAllocations] = useState<Readonly<Record<string, number>>>({});
  const status = getDatacenterAllocationStatus(count, locations, allocations);
  return (
    <DatacenterAllocationContext value={{
      count, locations, allocations, ...status,
      setAllocation: (id, quantity) => setAllocations((current) => ({ ...current, [id]: quantity })),
    }}>
      {children}
    </DatacenterAllocationContext>
  );
}

export function useDatacenterAllocationReady() {
  return useContext(DatacenterAllocationContext)?.ready ?? true;
}

export function DatacenterAllocation({ forOrder = false, forSandbox = false, availabilityAction, selection, idempotencyKey }: {
  forOrder?: boolean;
  forSandbox?: boolean;
  availabilityAction?: AvailabilityAction;
  selection?: string;
  idempotencyKey?: string;
}) {
  const allocation = useContext(DatacenterAllocationContext);
  const [availabilityState, submitAvailability, pending] = useActionState(availabilityAction ?? unavailableAction, null);
  const formStatus = useFormStatus();
  if (!allocation) throw new Error("Datacenter allocation requires its checkout provider.");

  const { count, locations, allocations, setAllocation, remaining, exceedsStock, ready } = allocation;
  const totalAvailable = locations.reduce((sum, location) => sum + (location.available ?? count), 0);
  const status = locations.some(({ available }) => available !== undefined) && totalAvailable < count
    ? "Current country stock is below the IP count for this package."
    : exceedsStock ? "Adjust the IP quantities to match current country stock."
    : remaining === 0 ? "All IPs allocated."
    : remaining > 0 ? `${remaining.toLocaleString("en-US")} IPs left to allocate.`
    : `Reduce the allocation by ${Math.abs(remaining).toLocaleString("en-US")} IPs.`;

  const contents = (
    <fieldset className="checkout-allocation">
      <legend>Split your IPs by country</legend>
      <p>Allocate {count.toLocaleString("en-US")} IPs across the listed country pools. {forSandbox ? "This allocation is for the sandbox order."
        : forOrder ? "This allocation is for the temporary test order." : "This is a preview of the allocation."}</p>
      <div className="allocation-fields">
        {locations.map(({ id, label, available }) => (
          <label key={id}><span>{label}{available !== undefined && <small> · {available.toLocaleString("en-US")} available</small>}</span><input name={forOrder || forSandbox || availabilityAction ? `allocation.${id}` : undefined}
            type="number" min={0} max={available === undefined ? count : Math.min(count, available)} step={1} value={allocations[id] ?? ""}
            placeholder="0" aria-invalid={remaining < 0 || (available !== undefined && (allocations[id] ?? 0) > available)}
            onChange={(event) => {
              const max = available === undefined ? count : Math.min(count, available);
              const value = Math.max(0, Math.min(max, Math.trunc(Number(event.target.value) || 0)));
              setAllocation(id, value);
            }} /></label>
        ))}
      </div>
      <p className="allocation-status" data-invalid={remaining < 0 || exceedsStock} role="status">{locations.length ? status : "No country pools are available."}</p>
      {availabilityAction && locations.length > 0 && (
        <>
          <button className="button button--secondary" type="submit" formAction={forSandbox ? submitAvailability : undefined}
            disabled={pending || formStatus.pending || !ready}>
            {pending ? "Checking availability…" : "Check current availability"}
          </button>
          <p className="allocation-status" role="status" aria-live="polite">{availabilityState?.message ?? "A stock check does not reserve the selected IPs."}</p>
        </>
      )}
    </fieldset>
  );

  if (!availabilityAction || forSandbox) return contents;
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
