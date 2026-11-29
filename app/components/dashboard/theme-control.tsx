"use client";

import { Icon } from "../ui";
import { toggleColorTheme } from "../theme";

export function ThemeControl({ compact = false }: { compact?: boolean }) {
  return (
    <button type="button" className={compact ? "icon-button dash-theme" : "button button--secondary dash-theme"}
      aria-label={compact ? "Toggle color theme" : undefined} onClick={toggleColorTheme}>
      <Icon name="sun" className="theme-sun" /><Icon name="moon" className="theme-moon" />
      {!compact && <><span className="theme-sun">Use light theme</span><span className="theme-moon">Use dark theme</span></>}
    </button>
  );
}
