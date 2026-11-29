import type { IconName } from "../ui";

export const dashboardLinks = {
  overview: { href: "/dashboard", label: "Dashboard", icon: "dashboard" },
  buy: { href: "/dashboard/buy", label: "Purchase Plans", icon: "cart" },
  proxies: { href: "/dashboard/proxies", label: "Active Plans", icon: "server" },
  orders: { href: "/dashboard/orders", label: "Orders", icon: "receipt" },
  payments: { href: "/dashboard/payments", label: "Invoices", icon: "card" },
  usage: { href: "/dashboard/usage", label: "Usage Statistics", icon: "chart" },
  settings: { href: "/dashboard/settings", label: "My Account", icon: "user" },
  support: { href: "/dashboard/support", label: "Support", icon: "message" },
} as const satisfies Record<string, { href: string; label: string; icon: IconName }>;

