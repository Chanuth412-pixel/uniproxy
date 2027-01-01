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
  locations: readonly Location[] | null;
  allocations: Readonly<Record<string, number>>;
  setAllocation: (id: string, quantity: number) => void;
} & ReturnType<typeof getDatacenterAllocationStatus>) | null>(null);

export function DatacenterAllocationProvider({ count, locations = null, children }: {
  count: number;
  locations?: readonly Location[] | null;
  children: ReactNode;
}) {
  const [allocations, setAllocations] = useState<Readonly<Record<string, number>>>({});
  const inStock = locations?.filter(({ available }) => available !== 0) ?? null;
  const status = getDatacenterAllocationStatus(count, inStock ?? [], allocations);
  return (
    <DatacenterAllocationContext value={{
      count, locations: inStock, allocations, ...status,
      setAllocation: (id, quantity) => setAllocations((current) => ({ ...current, [id]: quantity })),
    }}>
      {children}
    </DatacenterAllocationContext>
  );
}

export function useDatacenterAllocationReady() {
  return useContext(DatacenterAllocationContext)?.ready ?? true;
}

export function DatacenterAllocation({ forOrder = false, forPayment = false, availabilityAction, selection, idempotencyKey }: {
  forOrder?: boolean;
  forPayment?: boolean;
  availabilityAction?: AvailabilityAction;
  selection?: string;
  idempotencyKey?: string;
}) {
  const allocation = useContext(DatacenterAllocationContext);
  const [checked, submitAvailability, pending] = useActionState(async (_previous: {
    selection: FormDataEntryValue | null;
    quantities: string[];
    result: DatacenterAvailabilityState;
  } | null, form: FormData) => ({
    selection: form.get("selection"),
    quantities: allocation?.locations?.map(({ id }) => `${id}:${Number(form.get(`allocation.${id}`))}`) ?? [],
    result: await (availabilityAction ?? unavailableAction)(null, form),
  }), null);
  const formStatus = useFormStatus();
  if (!allocation) throw new Error("Datacenter allocation requires its checkout provider.");

  const { count, locations, allocations, setAllocation, remaining, exceedsStock, ready } = allocation;
  if (!locations?.length) return (
    <p className="allocation-status" role="status">
      {locations ? "Datacenter country pools are out of stock." : "Datacenter country availability is temporarily unavailable. Check back shortly."}
    </p>
  );
  const totalAvailable = locations.reduce((sum, location) => sum + (location.available ?? count), 0);
  const quantities = locations.map(({ id }) => `${id}:${allocations[id] ?? 0}`);
  const currentCheck = checked && checked.selection === selection && checked.quantities.length === quantities.length
    && quantities.every((quantity, index) => checked.quantities[index] === quantity) ? checked.result : null;
  const status = locations.some(({ available }) => available !== undefined) && totalAvailable < count
    ? "There aren’t enough IPs in stock for this package. Try a smaller package."
    : exceedsStock ? "Adjust the IP quantities to match current country stock."
    : remaining === 0 ? "All IPs allocated."
    : remaining > 0 ? `${remaining.toLocaleString("en-US")} IPs left to allocate.`
    : `Reduce the allocation by ${Math.abs(remaining).toLocaleString("en-US")} IPs.`;

  const contents = (
    <fieldset className="checkout-allocation">
      <legend>Split your IPs by country</legend>
      <p>Allocate {count.toLocaleString("en-US")} IPs across the available countries.</p>
      <div className="allocation-fields">
        {locations.map(({ id, label, available }) => (
          <label key={id}><span>{label}{available !== undefined && <small> · {available.toLocaleString("en-US")} available</small>}</span><input name={forOrder || forPayment || availabilityAction ? `allocation.${id}` : undefined}
            type="number" min={0} max={available === undefined ? count : Math.min(count, available)} step={1} value={allocations[id] ?? ""}
            placeholder="0" aria-invalid={remaining < 0 || (available !== undefined && (allocations[id] ?? 0) > available)}
            onChange={(event) => {
              const max = available === undefined ? count : Math.min(count, available);
              const value = Math.max(0, Math.min(max, Math.trunc(Number(event.target.value) || 0)));
              setAllocation(id, value);
            }} /></label>
        ))}
      </div>
      <p className="allocation-status" data-invalid={remaining < 0 || exceedsStock} role="status">{status}</p>
      {availabilityAction && totalAvailable >= count && (
        <>
          <button className="button button--secondary" type="submit" formAction={forPayment ? submitAvailability : undefined}
            disabled={pending || formStatus.pending || !ready}>
            {pending ? "Checking availability…" : "Check current availability"}
          </button>
          <p className="allocation-status" role="status" aria-live="polite">{currentCheck?.message ?? "A stock check does not reserve the selected IPs."}</p>
        </>
      )}
    </fieldset>
  );

  if (!availabilityAction || forPayment) return contents;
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
