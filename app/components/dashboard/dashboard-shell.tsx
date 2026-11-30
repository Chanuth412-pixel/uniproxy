"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { Suspense, useEffect, useRef, type ReactNode } from "react";
import { logout } from "../../lib/auth/actions";
import { Brand, Icon } from "../ui";
import { dashboardLinks } from "./navigation";
import { ThemeControl } from "./theme-control";

function SidebarNavigation({ pathname = "", onNavigate }: { pathname?: string; onNavigate?: () => void }) {
  return (
    <nav className="dash-nav" aria-label="Buyer dashboard navigation">
      <p>Main menu</p>
      <ul>
        {Object.values(dashboardLinks).map(({ href, label, icon }) => {
          const current = pathname === href;
          const active = current || (href !== dashboardLinks.overview.href && pathname.startsWith(`${href}/`));
          return (
            <li key={href}>
              <Link href={href} className="dash-nav-link" data-active={active}
                aria-current={current ? "page" : active ? "location" : undefined} onNavigate={onNavigate}>
                <span className="dash-nav-icon"><Icon name={icon} /></span>{label}
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}

function ActiveSidebarNavigation({ onNavigate }: { onNavigate?: () => void }) {
  return <SidebarNavigation pathname={usePathname()} onNavigate={onNavigate} />;
}

function SidebarContent({ onNavigate }: { onNavigate?: () => void }) {
  return (
    <>
      <Suspense fallback={<SidebarNavigation onNavigate={onNavigate} />}>
        <ActiveSidebarNavigation onNavigate={onNavigate} />
      </Suspense>
      <div className="dash-sidebar-footer">
        <Link href="/" className="dash-nav-link" onNavigate={onNavigate}><span className="dash-nav-icon"><Icon name="globe" /></span>Public website</Link>
        <form action={logout}>
          <button type="submit" className="dash-nav-link dash-logout"><span className="dash-nav-icon"><Icon name="logout" /></span>Log out</button>
        </form>
      </div>
    </>
  );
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
        <span className="dash-account-identity">
          <strong>Welcome back</strong>
          <span className="dash-account-email">{email}</span>
        </span>
        <span className="dash-avatar" aria-hidden="true">{Array.from(email)[0]?.toUpperCase()}</span>
        <Icon name="chevron" />
      </summary>
      <div className="surface dash-account-popover">
        <p>{email}</p>
        <Link href={dashboardLinks.settings.href} className="dash-nav-link" onNavigate={close}>
          <Icon name="user" />{dashboardLinks.settings.label}
        </Link>
        {isAdmin && <Link href="/admin" className="dash-nav-link" onNavigate={close}><Icon name="shield" />Administration</Link>}
        <form action={logout}>
          <button type="submit" className="dash-nav-link dash-logout"><Icon name="logout" />Log out</button>
        </form>
      </div>
    </details>
  );
}

export function DashboardShell({ account, children }: { account: ReactNode; children: ReactNode }) {
  const drawer = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const wideScreen = window.matchMedia("(width > 760px)");
    function closeOnWideScreen() {
      if (wideScreen.matches) drawer.current?.close();
    }
    wideScreen.addEventListener("change", closeOnWideScreen);
    return () => wideScreen.removeEventListener("change", closeOnWideScreen);
  }, []);

  return (
    <div className="dash-root">
      <aside className="dash-sidebar">
        <div className="dash-sidebar-brand"><Brand /></div>
        <SidebarContent />
      </aside>
      <div className="dash-main-column">
        <header className="dash-header">
          <div className="dash-header-start">
            <button type="button" className="icon-button dash-mobile-toggle" aria-label="Open dashboard navigation"
              aria-haspopup="dialog" aria-controls="dash-navigation-drawer" onClick={() => drawer.current?.showModal()}>
              <Icon name="menu" />
            </button>
            <span className="dash-mobile-brand"><Brand /></span>
            <ThemeControl compact />
          </div>
          {account}
        </header>
        <main id="main" tabIndex={-1} className="dash-main">{children}</main>
      </div>
      <dialog id="dash-navigation-drawer" className="dash-drawer" ref={drawer} aria-label="Dashboard navigation"
        onClick={(event) => { if (event.target === event.currentTarget) event.currentTarget.close(); }}>
        <div className="dash-drawer-body">
          <div className="dash-drawer-header">
            <Brand />
            <button type="button" className="icon-button" aria-label="Close dashboard navigation" onClick={() => drawer.current?.close()}>
              <Icon name="close" />
            </button>
          </div>
          <SidebarContent onNavigate={() => drawer.current?.close()} />
        </div>
      </dialog>
    </div>
  );
}
