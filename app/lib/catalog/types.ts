import type { ProductId } from "./products";

export type CatalogSource = "temporary" | "catproxies";
export type PriceUnit = "GB" | "day" | "IP";

export type Choice = {
  id: string;
  label: string;
  amount?: number;
  note?: string;
};

export type ChoiceGroup = {
  id: string;
  label: string;
  display: "tiles" | "segment" | "quantity";
  options: readonly Choice[];
  stops?: readonly number[];
  numberInput?: boolean;
};

export type Offer = {
  id: string;
  choices: Readonly<Record<string, string>>;
  totalCents: number;
  basis?: { amount: number; unit: PriceUnit };
  percentageTotals?: readonly number[];
  extraFees?: Readonly<Record<string, number>>;
};

export type Extra = {
  id: string;
  label: string;
  description: string;
  kind: "percentage" | "per-ip" | "quantity" | "free";
  amount: number;
  maximum?: number;
  minimumIps?: number;
};

export type Variant = {
  id: string;
  label: string;
  heading: string;
  description: string;
  groups: readonly ChoiceGroup[];
  offers: readonly Offer[];
  defaultOffer: string;
  includes: readonly string[];
  extras?: readonly Extra[];
  fixedTerm?: string;
  fixedTermDays?: number;
  note?: string;
  locations?: "isp" | "dedicated";
  countryIds?: readonly string[];
  durationCards?: boolean;
};

export type PublicProduct = {
  id: ProductId;
  variants: readonly Variant[];
};

export type Location = {
  id: string;
  label: string;
  available?: number;
  cities?: readonly { id: string; label: string; carriers?: readonly string[] }[];
};
