import type { Location, Variant } from "./types";

export const datacenterLocations: readonly Location[] = [
  { id: "us", label: "United States" },
  { id: "gb", label: "United Kingdom" },
  { id: "ca", label: "Canada" },
  { id: "de", label: "Germany" },
  { id: "nl", label: "Netherlands" },
];

export const dedicatedLocations: readonly Location[] = [
  { id: "us", label: "United States" }, { id: "gb", label: "United Kingdom" }, { id: "ca", label: "Canada" },
  { id: "au", label: "Australia" }, { id: "de", label: "Germany" }, { id: "hk", label: "Hong Kong" }, { id: "jp", label: "Japan" },
  { id: "it", label: "Italy" }, { id: "fr", label: "France" }, { id: "pl", label: "Poland" }, { id: "es", label: "Spain" },
];

function cities(...labels: string[]): NonNullable<Location["cities"]> {
  return labels.map((label) => ({
    id: label.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "-"),
    label,
  }));
}

// The public ISP location snapshot lists top cities by tier. Named carrier examples are for Standard.
export const ispLocations: readonly Location[] = [
  { id: "us", label: "United States", cities: [
    { id: "new-york", label: "New York City", carriers: ["Comcast", "RCN", "Verizon", "AT&T", "Frontier"] },
    { id: "boston", label: "Boston", carriers: ["RCN", "Comcast"] },
    ...cities("Leesburg", "Los Angeles", "Ashburn", "Washington"),
  ] },
  { id: "gb", label: "United Kingdom", cities: [
    { id: "london", label: "London", carriers: ["Virgin Media", "BT", "Glide", "Orange"] },
    ...cities("Milton Keynes", "City of London", "Sittingbourne", "Manchester"),
  ] },
  { id: "de", label: "Germany", cities: [
    { id: "frankfurt", label: "Frankfurt am Main", carriers: ["1&1 Versatel", "Deutsche Telekom"] },
    ...cities("Berlin"),
  ] },
  { id: "hk", label: "Hong Kong", cities: cities("Hong Kong", "Tung Chung") },
  { id: "sg", label: "Singapore", cities: cities("Singapore") },
  { id: "jp", label: "Japan", cities: cities("Tokyo", "Osaka", "Ebara", "Funabashi", "Chūō") },
  { id: "ca", label: "Canada", cities: cities("Toronto", "Montréal", "Ottawa", "Kensington", "Hamilton") },
  { id: "es", label: "Spain", cities: cities("Madrid", "San Sebastián de los Reyes", "Los Montesinos", "Murcia") },
];

const cleanIspLocations: readonly Location[] = [
  { id: "us", label: "United States", cities: cities("Leesburg", "Ashburn", "New York City", "Washington", "Wilmington") },
  { id: "de", label: "Germany", cities: cities("Frankfurt am Main", "Berlin", "Munich") },
  { id: "fr", label: "France", cities: cities("Paris", "Marseille") },
  { id: "gb", label: "United Kingdom", cities: cities("London", "Sidcup", "Plumstead", "Egham", "Hayes") },
  { id: "sg", label: "Singapore", cities: cities("Singapore") },
  { id: "kr", label: "South Korea", cities: cities("Seoul", "Pyeongchang", "Busan", "Incheon") },
  { id: "hk", label: "Hong Kong", cities: cities("Hong Kong") },
  { id: "nl", label: "Netherlands", cities: cities("Amsterdam", "Hoofddorp", "Lelystad", "Soest") },
];

export type LocationSelection = { country: string; city: string; carrier: string };

export const emptyLocation: LocationSelection = { country: "", city: "", carrier: "" };

export function getLocations({ id, locations: kind, countryIds }: Pick<Variant, "id" | "locations" | "countryIds">) {
  if (!kind) return [];
  const locations = kind === "dedicated" ? dedicatedLocations : id === "clean" ? cleanIspLocations : ispLocations;
  return countryIds ? locations.filter(({ id }) => countryIds.includes(id)) : locations;
}

export function getLocationLabels(locations: readonly Location[], selection: LocationSelection, namedCarrier: boolean) {
  const country = locations.find(({ id }) => id === selection.country);
  const city = country?.cities?.find(({ id }) => id === selection.city);
  const carrier = namedCarrier && city?.carriers?.includes(selection.carrier) ? selection.carrier : undefined;
  return { country: country?.label, city: city?.label, carrier };
}
