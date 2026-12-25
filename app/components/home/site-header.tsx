"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import Link from "next/link";
import { useSelectedLayoutSegment } from "next/navigation";
import { AccountNavigationContext } from "../auth/account-links";
import { toggleColorTheme } from "../theme";
import { Brand, ButtonLink, Icon, IconTile, PageLink, type IconName } from "../ui";
import { useCases } from "./content";
import { availableProductIds } from "../../lib/catalog/product-availability";
import { products, productHref } from "../../lib/catalog/products";

type MenuItem = { title: string; description: string; href: string; icon: IconName };
type MenuName = "Proxies" | "Use Cases" | "Resources";

const menuLinks: Record<MenuName, readonly MenuItem[]> = {
  Proxies: availableProductIds.map((id) => {
    const product = products[id];
    return { title: product.name, description: product.menuDescription, href: productHref(id), icon: product.icon };
  }),
  "Use Cases": useCases.map(({ title, description, icon }, index) => ({ title, description, icon, href: `/#use-case-${index + 1}` })),
  Resources: [
    { title: "Network features", description: "Explore targeting, sessions and protocols.", icon: "network", href: "/#features" },
    { title: "Quick start", description: "See how proxy connections are configured.", icon: "bolt", href: "/#quick-start" },
    { title: "Frequently asked questions", description: "Find answers about plans and setup.", icon: "message", href: "/#faq" },
  ],
};

export function SiteHeader({ desktopAccount, mobileAccount }: { desktopAccount: ReactNode; mobileAccount: ReactNode }) {
  const segment = useSelectedLayoutSegment();
  const [activeMenu, setActiveMenu] = useState<MenuName | null>(null);
  const [mobileOpen, setMobileOpen] = useState(false);
  const header = useRef<HTMLElement>(null);
  const menuButtons = useRef<Partial<Record<MenuName, HTMLButtonElement | null>>>({});
  const mobileButton = useRef<HTMLButtonElement>(null);
  const hoverTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  function closeMenus() {
    clearTimeout(hoverTimer.current);
    setActiveMenu(null);
    setMobileOpen(false);
  }

  useEffect(() => {
    function onPointerDown(event: PointerEvent) {
      if (!header.current?.contains(event.target as Node)) closeMenus();
    }

    document.addEventListener("pointerdown", onPointerDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      clearTimeout(hoverTimer.current);
    };
  }, []);

  useEffect(() => {
    if (mobileOpen) menuButtons.current.Proxies?.focus({ preventScroll: true });
  }, [mobileOpen]);

  function menu(name: MenuName) {
    const open = activeMenu === name;
    const id = "navigation-" + name.toLowerCase().replace(" ", "-");

    return (
      <div className="nav-group" onPointerEnter={(event) => {
        if (event.pointerType !== "mouse" || !window.matchMedia("(min-width: 961px)").matches) return;
        clearTimeout(hoverTimer.current);
        hoverTimer.current = setTimeout(() => setActiveMenu(name), 110);
      }} onPointerLeave={() => clearTimeout(hoverTimer.current)}>
        <button
          ref={(element) => { menuButtons.current[name] = element; }}
          type="button"
          className="nav-link"
          aria-expanded={open}
          aria-controls={id}
          onClick={() => {
            clearTimeout(hoverTimer.current);
            setActiveMenu(open ? null : name);
          }}
        >
          {name}<Icon name="chevron" />
        </button>
        <div id={id} className="mega-menu" hidden={!open}>
          {menuLinks[name].map((item) => (
            <PageLink key={item.title} href={item.href} className="mega-menu-item" onClick={closeMenus}>
              <IconTile icon={item.icon} />
              <span><strong>{item.title}</strong><span>{item.description}</span></span>
            </PageLink>
          ))}
        </div>
      </div>
    );
  }

  return (
      <header
        className="site-header"
        ref={header}
        onPointerLeave={(event) => { if (event.pointerType === "mouse" && !mobileOpen) closeMenus(); }}
        onBlur={(event) => { if (!event.currentTarget.contains(event.relatedTarget)) closeMenus(); }}
        onKeyDown={(event) => {
          if (event.key !== "Escape") return;
          if (activeMenu) {
            menuButtons.current[activeMenu]?.focus();
            setActiveMenu(null);
            clearTimeout(hoverTimer.current);
          } else if (mobileOpen) {
            mobileButton.current?.focus();
            closeMenus();
          }
        }}
      >
        <div className="announcement">
          <span className="announcement-title">Unlimited IPv6</span>
          <span className="announcement-note">A fixed daily, weekly or monthly price with no per-GB billing</span>
          <ButtonLink href={`${productHref("ipv6")}#pricing`} arrow>See plans</ButtonLink>
        </div>
        <div className="site-navbar">
          <div className="shell navbar-inner">
            <Brand masked />
            <nav aria-label="Main navigation" id="main-navigation" className="main-navigation" data-mobile-open={mobileOpen}>
              {menu("Proxies")}
              <Link href="/pricing" className="nav-link nav-pricing" aria-current={segment === "pricing" ? "page" : undefined} onClick={closeMenus} onPointerEnter={() => { if (!mobileOpen) setActiveMenu(null); }}>Pricing</Link>
              {menu("Use Cases")}
              {menu("Resources")}
              <a href="#contact" className="nav-link" onClick={closeMenus} onPointerEnter={() => { if (!mobileOpen) setActiveMenu(null); }}>Contact</a>
              <div className="mobile-account">
                <AccountNavigationContext value={closeMenus}>{mobileAccount}</AccountNavigationContext>
              </div>
            </nav>
            <div className="nav-actions">
              <button type="button" className="icon-button theme-button" aria-label="Toggle color theme" onClick={toggleColorTheme}>
                <Icon name="sun" className="theme-sun" /><Icon name="moon" className="theme-moon" />
              </button>
              <AccountNavigationContext value={closeMenus}>{desktopAccount}</AccountNavigationContext>
              <button
                type="button"
                className="icon-button mobile-toggle"
                aria-label={mobileOpen ? "Close navigation" : "Open navigation"}
                aria-expanded={mobileOpen}
                aria-controls="main-navigation"
                ref={mobileButton}
                onClick={() => { if (mobileOpen) closeMenus(); else setMobileOpen(true); }}
              >
                <Icon name={mobileOpen ? "close" : "menu"} />
              </button>
            </div>
          </div>
        </div>
      </header>
  );
}
