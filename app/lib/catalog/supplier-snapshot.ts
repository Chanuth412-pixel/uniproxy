import "server-only";

// USD cents from CatProxies' public regular-price catalog, checked 2026-11-27.
// The homepage supplies the three published Unlimited Residential daily rates.
// This snapshot has neither live stock nor negotiated reseller prices.
export const supplierSnapshot = {
  residential: {
    standard: [[1, 250], [5, 1000], [10, 1800], [25, 4000], [50, 7500], [100, 14000], [250, 31500]],
    premium: [[1, 400], [5, 1925], [10, 3500], [25, 7500], [50, 13000], [100, 22500], [250, 46250]],
  },
  mobile: [[1, 450], [5, 2125], [10, 4000], [25, 9375], [50, 17500], [100, 32500]],
  unlimitedResidential: [[1, 25000], [7, 10000], [30, 7000]], // Supplier rate per day.
  ipv6: {
    speed: [
      // Mbps, then totals for 1, 7 and 30 days.
      [30, [1000, 4500, 11500]],
      [60, [1500, 6000, 15000]],
      [100, [2000, 9000, 24000]],
      [200, [2500, 12000, 34000]],
      [500, [5500, 25000, 64500]],
      [1000, [10000, 40000, 116500]],
    ],
    traffic: [[100, 2000], [250, 4000], [500, 7000], [1000, 11000], [2500, 25000], [5000, 35000], [10000, 55000]],
  },
  datacenter: {
    bandwidth: [250, 1000, 5000, 0], // Zero denotes the unlimited tier.
    periods: {
      // IP count and totals in bandwidth order. Null means the supplier lists no such package.
      1: [
        [1000, [400, 450, 500, 600]],
        [2500, [500, 600, 750, 1000]],
        [5000, [800, 1000, 1300, 1800]],
        [7500, [950, 1300, 1600, 2200]],
        [10000, [1100, 1500, 1900, 2600]],
        [15000, [1600, 2200, 2800, 3800]],
      ],
      7: [
        [250, [450, 500, 600, null]],
        [500, [600, 800, 1000, null]],
        [1000, [1100, 1400, 1800, 2500]],
        [2500, [1900, 2500, 3200, 4500]],
        [5000, [3600, 4800, 6200, 8500]],
        [7500, [4400, 5800, 7500, 10500]],
        [10000, [5200, 6900, 8800, 12500]],
        [15000, [8500, 11200, 14500, 19900]],
      ],
      30: [
        [100, [500, 600, 700, null]],
        [250, [900, 1200, 1400, null]],
        [500, [1500, 2000, 2500, null]],
        [1000, [2800, 3700, 4800, 6800]],
        [2500, [5200, 7000, 8900, 12500]],
        [5000, [9900, 13200, 16900, 23500]],
        [7500, [12500, 16500, 21000, 28900]],
        [10000, [14900, 19500, 24900, 34500]],
        [15000, [22500, 29900, 38900, 53900]],
      ],
    },
    addOnPercent: 25,
    highConcurrencyMinimum: 250,
  },
  isp: {
    // Duration, price per IP, replacement fee, supplier minimum and maximum quantity.
    standard: [[1, 150, 80, 5, 100], [7, 250, 95, 1, 100], [30, 400, 110, 1, 100], [60, 750, 150, 1, 100], [90, 1000, 210, 1, 100]],
    clean: [[1, 200, 85, 1, 100], [7, 300, 100, 1, 100], [30, 500, 150, 1, 100], [60, 900, 250, 1, 100], [90, 1250, 330, 1, 100]],
    carrierPerIp: 35,
    replacementMaximum: 5,
  },
  dedicated: {
    packs: {
      standard: [[1, 500], [5, 1650], [10, 2700], [20, 4800], [50, 10500], [100, 19000]],
      specialized: [[1, 600], [5, 1800], [10, 2800], [20, 5000], [50, 11000], [100, 20000]],
    },
    categories: [
      { id: "retail", label: "Retail", pack: "standard", countries: ["us", "gb", "ca", "au", "de", "hk", "jp"] },
      { id: "sneaker", label: "Sneaker", pack: "specialized", countries: ["us", "gb", "ca", "au", "de"] },
      { id: "ticket", label: "Ticket", pack: "specialized", countries: ["us", "gb", "ca", "au", "de", "hk"] },
      { id: "pokemon", label: "Pokémon Center", pack: "specialized", countries: ["us", "gb", "au", "de"] },
      { id: "social", label: "Social", pack: "standard", countries: ["us", "gb", "de"] },
      { id: "ipqs", label: "IPQS", pack: "specialized", countries: ["us", "gb", "de"] },
      { id: "aio", label: "AIO", pack: "standard", countries: ["it", "fr", "pl", "es"] },
    ],
  },
} as const;
