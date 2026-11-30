"use client";

import { useState } from "react";
import { datacenterLocations } from "../../lib/catalog/locations";

export function DatacenterAllocation({ count, forOrder = false }: { count: number; forOrder?: boolean }) {
  const [allocations, setAllocations] = useState<Readonly<Record<string, number>>>({});
  const allocated = Object.values(allocations).reduce((sum, next) => sum + next, 0);
  const remaining = count - allocated;
  const status = remaining === 0 ? "All IPs allocated."
    : remaining > 0 ? `${remaining.toLocaleString("en-US")} IPs left to allocate.`
    : `Reduce the allocation by ${Math.abs(remaining).toLocaleString("en-US")} IPs.`;

  return (
    <fieldset className="checkout-allocation">
      <legend>Split your IPs by country</legend>
      <p>Allocate {count.toLocaleString("en-US")} IPs across the listed country pools. {forOrder ? "This allocation is for the test order." : "This is a preview of the allocation."}</p>
      <div className="allocation-fields">
        {datacenterLocations.map(({ id, label }) => (
          <label key={id}><span>{label}</span><input name={forOrder ? `allocation.${id}` : undefined} type="number" min={0} max={count} step={1} value={allocations[id] ?? ""}
            placeholder="0" aria-invalid={remaining < 0}
            onChange={(event) => {
              const value = Math.max(0, Math.min(count, Math.trunc(Number(event.target.value) || 0)));
              setAllocations((current) => ({ ...current, [id]: value }));
            }} /></label>
        ))}
      </div>
      <p className="allocation-status" data-invalid={remaining < 0} role="status">{status}</p>
    </fieldset>
  );
}
