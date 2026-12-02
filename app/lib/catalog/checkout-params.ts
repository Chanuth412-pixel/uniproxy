export type CheckoutParameters = Record<string, string | string[] | undefined>;
type AccountPath = "/login" | "/register" | "/forgot-password";

const slug = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const selectionPatterns = {
  product: slug,
  plan: slug,
  offer: /^[a-z0-9]+(?:[.-][a-z0-9]+)*$/,
  quoted: /^\d+$/,
  country: /^[a-z]{2}$/,
  city: slug,
  carrier: /^[a-z0-9][a-z0-9 &'().-]*$/i,
};

export function readCheckoutSelection(source: Pick<URLSearchParams, "getAll">) {
  const query = new URLSearchParams();
  for (const [key, pattern] of Object.entries(selectionPatterns)) {
    const [value, duplicate] = source.getAll(key);
    if (duplicate !== undefined || (value && !pattern.test(value))) return null;
    if (key === "quoted" && value && !Number.isSafeInteger(Number(value))) return null;
    if (value) query.set(key, value);
  }
  if (!query.has("product") || !query.has("plan") || !query.has("offer")) return null;

  const extras: Record<string, number> = Object.create(null);
  for (const entry of source.getAll("extra")) {
    const match = /^([a-z-]+):([1-9][0-9]*)$/.exec(entry);
    if (!match || Object.hasOwn(extras, match[1])) return null;
    const count = Number(match[2]);
    if (!Number.isSafeInteger(count)) return null;
    extras[match[1]] = count;
    query.append("extra", entry);
  }
  return { query, extras };
}

export function accountHref(path: AccountPath, source?: Pick<URLSearchParams, "getAll">) {
  const selection = source && readCheckoutSelection(source);
  return selection ? `${path}?${selection.query}` : path;
}

export function toCheckoutQuery(parameters: CheckoutParameters) {
  const query = new URLSearchParams();
  for (const [key, values] of Object.entries(parameters)) {
    if (typeof values === "string") query.append(key, values);
    else values?.forEach((value) => query.append(key, value));
  }
  return query;
}
