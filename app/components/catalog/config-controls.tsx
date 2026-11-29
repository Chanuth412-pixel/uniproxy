"use client";

import { useId, useState } from "react";
import type { Choice, ChoiceGroup, Extra, Location, Offer } from "../../lib/catalog/types";
import { formatTotal, getExtraAmount } from "../../lib/catalog/pricing";
import type { LocationSelection } from "../../lib/catalog/locations";
import { Icon } from "../ui";

type SelectionProps = {
  label: string;
  choices: readonly Choice[];
  value: string;
  onSelect: (value: string) => void;
  captions?: Readonly<Record<string, string>>;
};

export function RadioChoices({ label, choices, value, onSelect, captions, prices, term, segment = false }: SelectionProps & {
  segment?: boolean;
  prices?: Readonly<Record<string, string>>;
  term?: string;
}) {
  const name = useId();
  return (
    <fieldset className={segment ? "config-segments" : "config-choices"}>
      <legend className={segment ? "sr-only" : undefined}>{label}</legend>
      <div className={segment ? "segment-options" : "package-grid catalog-package-grid"}>
        {choices.map((choice) => (
          <label className="package-option" key={choice.id}>
            <input type="radio" name={name} checked={choice.id === value} onChange={() => onSelect(choice.id)} />
            <span>
              <strong>{choice.label}</strong>
              {prices ? (
                <>
                  {term && <small>{term}</small>}
                  <span className="dash-package-price"><b>{prices[choice.id]}</b><small>{captions?.[choice.id]}</small></span>
                  <span className="dash-package-select" aria-hidden="true">{choice.id === value ? "Selected" : "Select plan"}</span>
                </>
              ) : !segment && (captions?.[choice.id] ?? choice.note) && <small>{captions?.[choice.id] ?? choice.note}</small>}
            </span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}

function NumberEntry({ value, choices, onSelect }: Pick<SelectionProps, "choices" | "value" | "onSelect">) {
  const [draft, setDraft] = useState(value);
  const [editing, setEditing] = useState(false);
  const min = choices[0].amount;
  const max = choices.at(-1)?.amount;

  return (
    <input className="quantity-number" type="number" aria-label="IP quantity" value={editing ? draft : value} min={min} max={max} step={1}
      onFocus={() => {
        setDraft(value);
        setEditing(true);
      }}
      onChange={(event) => {
        const text = event.target.value;
        setDraft(text);
        if (choices.some(({ id }) => id === text)) onSelect(text);
      }}
      onBlur={() => {
        const parsed = Number(draft || value);
        const nearest = choices.reduce((best, choice) =>
          Math.abs(Number(choice.amount) - parsed) < Math.abs(Number(best.amount) - parsed) ? choice : best, choices[0]);
        setEditing(false);
        onSelect(nearest.id);
      }}
      onKeyDown={(event) => { if (event.key === "Enter") event.currentTarget.blur(); }}
    />
  );
}

export function QuantityControl({ group, choices, value, onSelect }: Omit<SelectionProps, "label" | "captions"> & { group: ChoiceGroup }) {
  const input = useId();
  const index = Math.max(0, choices.findIndex(({ id }) => id === value));
  if (!choices.length) return null;
  const markers = choices.filter(({ amount }, i) => i === 0 || i === choices.length - 1 || group.stops?.includes(amount ?? 0));
  const displayQuantity = group.numberInput;

  return (
    <div className="quantity-control">
      <div className="quantity-heading">
        <label htmlFor={input}>{group.label}</label>
        {displayQuantity
          ? <NumberEntry value={value} choices={choices} onSelect={onSelect} />
          : <output htmlFor={input} className="price-chip">{choices[index].label}</output>}
      </div>
      <input type="range" id={input} min={0} max={Math.max(0, choices.length - 1)} value={index}
        disabled={choices.length < 2} aria-valuetext={choices[index].label}
        onChange={(event) => onSelect(choices[Number(event.target.value)].id)} />
      <div className="quantity-markers">
        {markers.map((choice) => (
          <button type="button" key={choice.id} aria-label={`Select ${choice.label}`} onClick={() => onSelect(choice.id)}>
            {choice.amount?.toLocaleString("en-US")}
          </button>
        ))}
      </div>
    </div>
  );
}

function extraPrice(offer: Offer, extra: Extra) {
  if (extra.kind === "free") return "Included";
  if (extra.kind === "percentage") return `+${extra.amount}%`;
  return `+${formatTotal(getExtraAmount(offer, extra))} ${extra.kind === "per-ip" ? "per IP" : "each"}`;
}

export function ExtraControls({ extras, selected, offer, onSelect }: {
  extras: readonly Extra[];
  selected: Readonly<Record<string, number>>;
  offer: Offer;
  onSelect: (id: string, count: number) => void;
}) {
  const ipCount = Number(offer.choices.ips ?? 0);
  return (
    <fieldset className="config-extras">
      <legend>Add-ons</legend>
      <div className="extra-options">
        {extras.map((extra) => {
          const unavailable = ipCount < (extra.minimumIps ?? 0);
          return (
            <label className="extra-row" key={extra.id} data-unavailable={unavailable}>
              <span>
                <strong>{extra.label}</strong>
                <small>{unavailable ? `Available with ${extra.minimumIps} or more IPs.` : extra.description}</small>
              </span>
              <span className="extra-price">{extraPrice(offer, extra)}</span>
              {extra.kind === "quantity" ? (
                <select aria-label={extra.label} value={selected[extra.id] ?? 0}
                  onChange={(event) => onSelect(extra.id, Number(event.target.value))}>
                  {Array.from({ length: (extra.maximum ?? 0) + 1 }, (_, count) => <option key={count} value={count}>{count}</option>)}
                </select>
              ) : (
                <input type="checkbox" className="extra-switch" aria-label={extra.label} disabled={unavailable}
                  checked={Boolean(selected[extra.id]) && !unavailable}
                  onChange={(event) => onSelect(extra.id, Number(event.target.checked))} />
              )}
            </label>
          );
        })}
      </div>
    </fieldset>
  );
}

export function LocationFields({ options, selection, onSelect, namedCarrier, dedicated = false }: {
  options: readonly Location[];
  selection: LocationSelection;
  onSelect: (location: LocationSelection) => void;
  namedCarrier: boolean;
  dedicated?: boolean;
}) {
  const country = options.find(({ id }) => id === selection.country);
  const city = country?.cities?.find(({ id }) => id === selection.city);
  return (
    <fieldset className="config-location">
      <legend><Icon name="pin" /> {dedicated ? "Country" : "Location preference"}</legend>
      <div className="location-fields">
        <label>
          <span className={dedicated ? "sr-only" : undefined}>Country</span>
          <select value={selection.country} onChange={(event) => onSelect({ country: event.target.value, city: "", carrier: "" })}>
            {!dedicated && <option value="">Any listed country</option>}
            {options.map(({ id, label }) => <option key={id} value={id}>{label}</option>)}
          </select>
        </label>
        {!dedicated && <label>
          <span>City</span>
          <select value={selection.city} disabled={!country?.cities?.length}
            onChange={(event) => onSelect({ ...selection, city: event.target.value, carrier: "" })}>
            <option value="">{country && !country.cities?.length ? "City list unavailable" : "Any listed city"}</option>
            {country?.cities?.map(({ id, label }) => <option key={id} value={id}>{label}</option>)}
          </select>
        </label>}
        {!dedicated && namedCarrier && <label>
          <span>Carrier</span>
          <select value={selection.carrier} disabled={!city?.carriers?.length}
            onChange={(event) => onSelect({ ...selection, carrier: event.target.value })}>
            <option value="">{city?.carriers?.length ? "Choose a carrier later" : "Carrier choice pending"}</option>
            {city?.carriers?.map((carrier) => <option key={carrier} value={carrier}>{carrier}</option>)}
          </select>
        </label>}
      </div>
      {!dedicated && <p>These examples show how location selection works. Stock is confirmed separately.</p>}
    </fieldset>
  );
}
