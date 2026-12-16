import type { IconName } from "../ui";

export const dashboardLinks = {
  overview: { href: "/dashboard", label: "Overview", tab: "Overview", icon: "dashboard" },
  buy: { href: "/dashboard/buy", label: "Buy proxies", tab: "Buy", icon: "cart" },
  proxies: { href: "/dashboard/proxies", label: "My proxies", tab: "Proxies", icon: "server" },
  usage: { href: "/dashboard/usage", label: "Usage", tab: "Usage", icon: "chart" },
  orders: { href: "/dashboard/orders", label: "Orders", tab: "Orders", icon: "receipt" },
  payments: { href: "/dashboard/payments", label: "Invoices", tab: "Invoices", icon: "card" },
  settings: { href: "/dashboard/settings", label: "Account", tab: "Account", icon: "user" },
  support: { href: "/dashboard/support", label: "Support", tab: "Support", icon: "message" },
} as const satisfies Record<string, { href: string; label: string; tab: string; icon: IconName }>;

// Account lives in the account menu, so it is not a tab.
export const dashboardTabs = [
  dashboardLinks.overview, dashboardLinks.buy, dashboardLinks.proxies, dashboardLinks.usage,
  dashboardLinks.orders, dashboardLinks.payments, dashboardLinks.support,
] as const;
