"use client";

import { toggleDashboardTheme } from "../theme";

export function ThemeControl({ variant = "button" }: { variant?: "button" | "menu" }) {
  return (
    <button type="button" className={variant === "menu" ? "dash-menu-item dash-theme" : "button button--secondary dash-theme"}
      onClick={toggleDashboardTheme}>
      <span className="theme-to-dark">Use dark theme</span><span className="theme-to-light">Use light theme</span>
    </button>
  );
}
