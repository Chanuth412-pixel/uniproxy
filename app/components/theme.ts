type ColorTheme = "light" | "dark";

function setColorTheme(theme: ColorTheme) {
  document.documentElement.dataset.theme = theme;
  try { localStorage.setItem("uniproxy-theme", theme); } catch {}
}

// The public site defaults to dark.
export function toggleColorTheme() {
  setColorTheme(document.documentElement.dataset.theme === "light" ? "dark" : "light");
}

// The dashboard defaults to light.
export function toggleDashboardTheme() {
  setColorTheme(document.documentElement.dataset.theme === "dark" ? "light" : "dark");
}
