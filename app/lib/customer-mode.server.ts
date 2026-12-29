import "server-only";

export function isCustomerTesting() {
  return process.env.UNIPROXY_CUSTOMER_MODE?.trim() === "testing";
}
