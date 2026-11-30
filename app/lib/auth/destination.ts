import { readCheckoutSelection } from "../catalog/checkout-params";

export function destination(search: unknown, role: "CUSTOMER" | "ADMIN") {
  const fallback = role === "ADMIN" ? "/admin" : "/dashboard";
  if (typeof search !== "string" || search.length > 4096 || !search.startsWith("?")) return fallback;

  const query = new URLSearchParams(search);
  const [next, duplicate] = query.getAll("next");
  if (duplicate !== undefined || (next !== undefined && next !== "/dashboard" && next !== "/admin")) return fallback;

  const selection = readCheckoutSelection(query);
  if (selection) return `/checkout-preview?${selection.query}`;
  return next === "/dashboard" ? "/dashboard" : fallback;
}
