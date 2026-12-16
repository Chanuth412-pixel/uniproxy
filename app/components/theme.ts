type ColorTheme = "light" | "dark";

function setColorTheme(theme: ColorTheme) {
  document.documentElement.dataset.theme = theme;
  try { localStorage.setItem("uniproxy-theme", theme); } catch {}
}

// Public site: with no saved choice the page is dark.
export function toggleColorTheme() {
  setColorTheme(document.documentElement.dataset.theme === "light" ? "dark" : "light");
}

// Dashboard: with no saved choice the page is light.
export function toggleDashboardTheme() {
  setColorTheme(document.documentElement.dataset.theme === "dark" ? "light" : "dark");
}
