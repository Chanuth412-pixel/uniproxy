import type { Metadata } from "next";
import localFont from "next/font/local";
import "./globals.css";
import "./components/home/home.css";
import "./components/home/stack-compatibility.css";
import "./components/support/support-widget.css";
import "./components/catalog/catalog.css";

const geist = localFont({ src: "./fonts/geist-latin.woff2", variable: "--font-geist", display: "swap", weight: "100 900" });

export const metadata: Metadata = {
  title: "UniProxy | Datacenter & IPv6 Proxies",
  description: "Compare UniProxy Datacenter and IPv6 packages for public web data, monitoring and automation.",
  icons: { icon: "/branding/logo.png", apple: "/branding/logo-alternative.png" },
};

const themeScript = `try { if (localStorage.getItem('uniproxy-theme') === 'light') document.documentElement.dataset.theme = 'light'; } catch {}`;

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en" className={`${geist.variable} antialiased`} suppressHydrationWarning>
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
