"use client";

import Image from "next/image";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { Suspense, useEffect, useRef, type ReactNode } from "react";
import { logout } from "../../lib/auth/actions";
import { Icon } from "../ui";
import { dashboardLinks, dashboardTabs } from "./navigation";
import { ThemeControl } from "./theme-control";

function Tabs({ pathname = "", showUsage = false }: { pathname?: string; showUsage?: boolean }) {
  return (
    <nav className="dash-tabs" aria-label="Dashboard">
      <ul>
        {dashboardTabs.filter(({ href }) => showUsage || href !== dashboardLinks.usage.href).map(({ href, tab }) => {
          const current = pathname === href;
          const active = current || (href !== dashboardLinks.overview.href && pathname.startsWith(`${href}/`));
          return (
            <li key={href}>
              <Link href={href} data-active={active} aria-current={current ? "page" : active ? "location" : undefined}>{tab}</Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}

export function DashboardTabs({ showUsage }: { showUsage: boolean }) {
  return <Tabs pathname={usePathname()} showUsage={showUsage} />;
}

export function DashboardAccountMenu({ email, isAdmin }: { email: string; isAdmin: boolean }) {
  const menu = useRef<HTMLDetailsElement>(null);
  const trigger = useRef<HTMLElement>(null);

  useEffect(() => {
    function closeOnOutsideClick(event: PointerEvent) {
      if (menu.current && !menu.current.contains(event.target as Node)) menu.current.open = false;
    }
    document.addEventListener("pointerdown", closeOnOutsideClick);
    return () => document.removeEventListener("pointerdown", closeOnOutsideClick);
  }, []);

  function close() {
    if (menu.current) menu.current.open = false;
  }

  return (
    <details className="dash-account" ref={menu}
      onBlur={(event) => { if (!event.currentTarget.contains(event.relatedTarget)) close(); }}
      onKeyDown={(event) => {
        if (event.key !== "Escape" || !menu.current?.open) return;
        close();
        trigger.current?.focus();
      }}>
      <summary aria-label="Account menu" ref={trigger}>
        <span className="dash-account-email">{email}</span>
        <span className="dash-account-short" aria-hidden="true">Account</span>
        <Icon name="chevron" />
      </summary>
      <div className="dash-account-menu">
        <p>Signed in as <span>{email}</span></p>
        <Link href={dashboardLinks.settings.href} className="dash-menu-item" onNavigate={close}>Account settings</Link>
        {isAdmin && <Link href="/admin" className="dash-menu-item" onNavigate={close}>Administration</Link>}
        <Link href="/" className="dash-menu-item" onNavigate={close}>Visit website</Link>
        <ThemeControl variant="menu" />
        <form action={logout}>
          <button type="submit" className="dash-menu-item">Log out</button>
        </form>
      </div>
    </details>
  );
}

export function DashboardShell({ account, navigation, className = "", children }: {
  account: ReactNode;
  navigation: ReactNode;
  className?: string;
  children: ReactNode;
}) {
  return (
    <div className={`dash-root ${className}`}>
      <header className="dash-topbar">
        <div className="dash-topbar-inner">
          <Link href="/" className="dash-brand" aria-label="UniProxy homepage">
            <Image src="/branding/logo.png" width={22} height={22} alt="" unoptimized />
            <span>UniProxy</span>
          </Link>
          <Suspense fallback={<Tabs />}>
            {navigation}
          </Suspense>
          <div className="dash-topbar-end">{account}</div>
        </div>
      </header>
      <main id="main" tabIndex={-1} className="dash-main">{children}</main>
    </div>
  );
}
