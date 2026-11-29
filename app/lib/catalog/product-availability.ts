import type { ProductId } from "./products";

export const productAvailability = {
  residential: false,
  datacenter: true,
  ipv6: true,
  isp: false,
  dedicated: false,
  mobile: false,
  "unlimited-residential": false,
} as const satisfies Record<ProductId, boolean>;

export function isProductAvailable(id: string | null): id is ProductId {
  return id !== null && Object.hasOwn(productAvailability, id) && productAvailability[id as ProductId];
}

export const availableProductIds = Object.keys(productAvailability).filter(isProductAvailable);
