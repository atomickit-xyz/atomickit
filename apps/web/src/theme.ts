// Light/dark toggle shared by both pages. Follows the system setting until the visitor picks one.
const KEY = "atomickit-theme";
const root = document.documentElement;
const system = window.matchMedia("(prefers-color-scheme: dark)");

function saved(): "light" | "dark" | null {
  try {
    const v = localStorage.getItem(KEY);
    return v === "light" || v === "dark" ? v : null;
  } catch {
    return null;
  }
}

function apply(theme: "light" | "dark") {
  root.dataset.theme = theme;
  for (const b of document.querySelectorAll<HTMLButtonElement>("button.theme-btn")) {
    b.textContent = theme === "dark" ? "Light mode" : "Dark mode";
    b.setAttribute("aria-pressed", String(theme === "dark"));
  }
}

apply(saved() ?? (system.matches ? "dark" : "light"));
system.addEventListener("change", (e) => { if (!saved()) apply(e.matches ? "dark" : "light"); });

for (const b of document.querySelectorAll<HTMLButtonElement>("button.theme-btn")) {
  b.addEventListener("click", () => {
    const next = root.dataset.theme === "dark" ? "light" : "dark";
    try { localStorage.setItem(KEY, next); } catch { /* private mode: still switch for this visit */ }
    apply(next);
  });
}
