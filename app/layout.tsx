import type { Metadata } from "next";
import localFont from "next/font/local";
import "./globals.css";
import "./components/home/home.css";
import "./components/home/stack-compatibility.css";
import "./components/support/support-widget.css";
import "./components/catalog/catalog.css";
import "./components/catalog/catalog-public.css";
import "./components/home/light-theme.css";

const inter = localFont({ src: "./fonts/inter-latin.woff2", variable: "--font-body", display: "swap", weight: "100 900" });
const instrumentSans = localFont({ src: "./fonts/instrument-sans-latin.woff2", variable: "--font-heading", display: "swap", weight: "400 700" });

export const metadata: Metadata = {
  title: "UniProxy | Datacenter & IPv6 Proxies",
  description: "Compare UniProxy Datacenter and IPv6 packages for public web data, monitoring and automation.",
  icons: { icon: "/branding/logo.png", apple: "/branding/logo-alternative.png" },
};

// Apply saved choices before paint. The public site defaults to dark.
const themeScript = `var t; try { t = localStorage.getItem('uniproxy-theme'); } catch {} if (t === 'light' || t === 'dark') document.documentElement.dataset.theme = t;`;

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en" className={`${inter.variable} ${instrumentSans.variable} antialiased`} suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: themeScript }} />
      </head>
      <body id="top">
        <a href="#main" className="skip-link">Skip to content</a>
        {children}
      </body>
    </html>
  );
}
