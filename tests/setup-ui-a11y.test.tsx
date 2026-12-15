// @vitest-environment jsdom
// Accessibility regression tests for apps/setup-ui (Round-48 residues).
//
// Feasibility notes (measured, not assumed):
// - Full <App /> render IS feasible: mock fetch for /api/state, seed the
//   launch token in sessionStorage so initialToken() finds it, and seed a
//   saved theme so the initializer skips matchMedia.
// - jsdom has no layout, so rendered hit-area heights cannot be measured
//   from the DOM; the CSS min-height/min-width floors are therefore parsed
//   from index.css source instead (and the copy-domain button's DOM class /
//   absence of an inline padding override is asserted on the render).
// - jsdom does not synthesize click activation from Enter/Space key events
//   on a <button> (verified: 0 clicks), and @testing-library/user-event is
//   not installed. Keyboard operability is therefore asserted via the
//   native-<button> semantics plus focusability (the browser provides
//   Enter/Space activation for native buttons), and toggling via the same
//   click event a keyboard activation produces. A clickable-<div> switch
//   fails the tag/focus assertions -- that is the regression this catches.

import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import App from "../apps/setup-ui/src/App.js";
import type { SetupState } from "../apps/setup-ui/src/api.js";

const fixtureState: SetupState = {
  tools: [{ name: "node", label: "Node.js ≥ 22.13", ok: true, version: "22.0.0", required: true }],
  modeDetected: "full",
  envPresent: true,
  env: {
    publicBaseUrl: null,
    tunnelProvider: "tailscale",
    port: "3978",
    chiefOfStaff: null,
    entraClientIdMasked: null,
    entraConfigured: false,
    botSecretPresent: false,
    hermesKeyPresent: false,
  },
  tailscaleDomain: "fixture.example.ts.net",
  hermesProfiles: 1,
  serviceRunning: false,
};

async function renderApp() {
  sessionStorage.setItem("h365-setup-token", "test-token");
  localStorage.setItem("h365-setup-theme", "dark");
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => ({
      ok: true,
      status: 200,
      json: async () => fixtureState,
    })),
  );
  const utils = render(<App />);
  await screen.findByRole("switch", { name: /Dry run/ });
  return utils;
}

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("setup-ui switch semantics", () => {
  it("renders each switch row as one native <button role=switch>, focusable and toggleable", async () => {
    const { container } = await renderApp();

    const rows = Array.from(container.querySelectorAll(".switch-row"));
    expect(rows.length).toBeGreaterThanOrEqual(3);
    for (const row of rows) {
      // Regression (Round 48): the row was a clickable <div onClick> wrapping
      // a button. The row itself must be the button now.
      expect(row.tagName).toBe("BUTTON");
      expect(row.getAttribute("type")).toBe("button");
      expect(row.getAttribute("role")).toBe("switch");
      expect(row.getAttribute("aria-checked")).not.toBeNull();
    }

    const dryRun = screen.getByRole("switch", { name: /Dry run/ });
    expect(dryRun.getAttribute("aria-checked")).toBe("false");

    // Keyboard path: a native button is focusable and browsers dispatch
    // click on Enter/Space. jsdom cannot synthesize that activation (see
    // header), so assert focusability here and toggle via click.
    dryRun.focus();
    expect(document.activeElement).toBe(dryRun);
    fireEvent.click(dryRun);
    expect(dryRun.getAttribute("aria-checked")).toBe("true");
    fireEvent.click(dryRun);
    expect(dryRun.getAttribute("aria-checked")).toBe("false");

    // Whole-row click still works: clicking the label text toggles too.
    fireEvent.click(screen.getByText(/Dry run/));
    expect(dryRun.getAttribute("aria-checked")).toBe("true");
  });

  it("puts interactive roles only on native controls (no div/span switches or buttons)", async () => {
    const { container } = await renderApp();
    const interactiveRoles = new Set(["button", "switch", "checkbox", "radio", "tab", "link", "menuitem", "option"]);
    const nativeTags = new Set(["BUTTON", "INPUT", "A", "SELECT", "TEXTAREA"]);
    for (const el of Array.from(container.querySelectorAll("[role]"))) {
      const role = el.getAttribute("role");
      if (role && interactiveRoles.has(role)) {
        expect(nativeTags.has(el.tagName), `<${el.tagName.toLowerCase()} role="${role}">`).toBe(true);
      }
    }
    expect(container.querySelector("div.switch-row")).toBeNull();
    expect(container.querySelector("span.switch-row")).toBeNull();
  });

  it("has no clickable <div> in App.tsx except the dialog backdrop mechanics", () => {
    // React onClick handlers are not introspectable from the jsdom DOM, so
    // this invariant is checked on the source: every <div ... onClick> must
    // be the modal scrim or the modal card that stops propagation. Both are
    // dismissal mechanics with keyboard alternatives (Esc / Cancel / Close),
    // covered by the dialog test below -- they are not primary controls.
    const src = readFileSync(resolve(import.meta.dirname, "../apps/setup-ui/src/App.tsx"), "utf8");
    const divClicks = Array.from(src.matchAll(/<div\b[^>]*?\bonClick\s*=/gs), (m) => m[0]);
    expect(divClicks.length).toBeGreaterThan(0);
    for (const tag of divClicks) {
      expect(tag).toMatch(/className="(scrim|card modal)"/);
      expect(tag).not.toContain("switch-row");
    }
  });

  it("closes the uninstall dialog with Escape (keyboard alternative to backdrop click)", async () => {
    await renderApp();
    fireEvent.click(screen.getByRole("button", { name: /Uninstall Hermes 365/ }));
    expect(screen.getByRole("dialog")).toBeTruthy();
    fireEvent.keyDown(window, { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });
});

describe("setup-ui hit-area floors", () => {
  const css = readFileSync(resolve(import.meta.dirname, "../apps/setup-ui/src/index.css"), "utf8");

  function ruleBody(selector: string): string {
    const escaped = selector.replaceAll(".", "\\.");
    const m = new RegExp(`${escaped}\\s*\\{([^}]*)\\}`).exec(css);
    if (!m?.[1]) throw new Error(`selector ${selector} not found in index.css`);
    return m[1];
  }

  function px(body: string, prop: string): number {
    const m = new RegExp(`${prop}\\s*:\\s*([0-9.]+)px`).exec(body);
    if (!m?.[1]) throw new Error(`${prop} not found in rule: ${body.trim()}`);
    return Number(m[1]);
  }

  it("floors .btn/.btn-sm/.btn-icon/.acc-btn/.check/.switch-row hit areas at >=36px", () => {
    // jsdom measures no layout (all rects 0), so floors are asserted on the
    // CSS declarations that produce them in a browser.
    expect(px(ruleBody(".btn"), "min-height")).toBeGreaterThanOrEqual(36);
    expect(px(ruleBody(".btn-sm"), "min-height")).toBeGreaterThanOrEqual(36);
    expect(px(ruleBody(".btn-sm"), "min-width")).toBeGreaterThanOrEqual(36);
    expect(px(ruleBody(".btn-icon"), "min-height")).toBeGreaterThanOrEqual(36);
    expect(px(ruleBody(".btn-icon"), "min-width")).toBeGreaterThanOrEqual(36);
    expect(px(ruleBody(".acc-btn"), "min-height")).toBeGreaterThanOrEqual(36);
    expect(px(ruleBody(".check"), "min-height")).toBeGreaterThanOrEqual(36);
    expect(px(ruleBody(".switch-row"), "min-height")).toBeGreaterThanOrEqual(36);
  });

  it("keeps the switch track itself a 24px visual", () => {
    expect(px(ruleBody(".switch"), "height")).toBe(24);
  });

  it("copy-domain button uses the floored .btn-sm class with no inline padding override", async () => {
    await renderApp();
    const copy = screen.getByRole("button", { name: "Copy public domain" });
    expect(copy.classList.contains("btn-sm")).toBe(true);
    // Was style={{ padding: 5 }} (~26px target); the class floor now governs.
    expect(copy.getAttribute("style") ?? "").not.toContain("padding");
  });
});

describe("setup-ui pre-mount theme script (index.html)", () => {
  const html = readFileSync(resolve(import.meta.dirname, "../apps/setup-ui/index.html"), "utf8");

  function runThemeScript(saved: string | null, osLight: boolean) {
    const m = /<script>([\s\S]*?)<\/script>/.exec(html);
    if (!m?.[1]) throw new Error("inline pre-mount script not found in index.html");
    const attrs: Record<string, string> = {};
    const dataset: Record<string, string> = {};
    const fakeDocument = {
      documentElement: { dataset },
      querySelector: () => ({
        setAttribute: (k: string, v: string) => {
          attrs[k] = v;
        },
      }),
    };
    const fakeStorage = {
      getItem: (k: string) => (k === "h365-setup-theme" ? saved : null),
    };
    const fakeWindow = {
      matchMedia: (q: string) => ({ matches: osLight && q.includes("light") }),
    };
    new Function("document", "localStorage", "window", m[1])(fakeDocument, fakeStorage, fakeWindow);
    return { theme: dataset.theme, themeColor: attrs.content };
  }

  it("sits before the <style> that paints the pre-mount background", () => {
    expect(html.indexOf("<script>")).toBeGreaterThan(-1);
    expect(html.indexOf("<script>")).toBeLessThan(html.indexOf("<style>"));
    expect(html).toContain("h365-setup-theme");
    expect(html).toContain("prefers-color-scheme: light");
  });

  it("honors the OS scheme on first visit and a saved choice afterwards", () => {
    expect(runThemeScript(null, true).theme).toBe("light");
    expect(runThemeScript(null, false).theme).toBe("dark");
    expect(runThemeScript("dark", true).theme).toBe("dark");
    expect(runThemeScript("light", false).theme).toBe("light");
    // Unknown saved values fall back to the OS scheme, not a forced theme.
    expect(runThemeScript("bogus", true).theme).toBe("light");
    expect(runThemeScript("bogus", false).theme).toBe("dark");
    // theme-color meta follows the resolved theme.
    expect(runThemeScript(null, true).themeColor).toBe("#f4f4f2");
    expect(runThemeScript(null, false).themeColor).toBe("#0a0a0b");
  });
});
