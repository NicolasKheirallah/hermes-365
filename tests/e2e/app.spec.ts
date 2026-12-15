import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";

import { mockApi, seedGraphTokenCache } from "./fixtures.js";

async function expectNoBlockingAxe(page: Page): Promise<void> {
  // Let the async Teams-host theme settle (light -> dark) before sampling colours.
  await page.waitForLoadState("networkidle").catch(() => undefined);
  await page.waitForTimeout(750);
  // [data-tabster-dummy] elements are Fluent UI's focus-trap sentinels
  // (aria-hidden + tabindex by design); axe flags them as aria-hidden-focus.
  const results = await new AxeBuilder({ page }).exclude("[data-tabster-dummy]").analyze();
  // Gate on moderate+ (audit UI-2): moderate violations (landmarks,
  // aria-valid-attr, target-size-adjacent rules) must not ship silently
  // behind a "passes axe" claim. Minor notes remain non-blocking.
  const blocking = results.violations.filter(
    (v) => v.impact === "serious" || v.impact === "critical" || v.impact === "moderate",
  );
  expect(blocking.map((v) => `${v.id}: ${v.description}`)).toEqual([]);
}

test.describe("Hermes 365 SPA (mocked API fixtures)", () => {
  test("loads the shell with mocked workspace data", async ({ page }) => {
    await mockApi(page);
    await page.goto("/app/");
    await expect(page.getByRole("heading", { name: "What should your agents work on?" })).toBeVisible();
    await expect(page.getByText("Gateway Online")).toBeVisible();
    await expect(page.getByRole("link", { name: "Skip to main content" })).toBeAttached();
    await expectNoBlockingAxe(page);
  });

  test("agents directory renders fixture agents and passes axe", async ({ page }) => {
    await mockApi(page);
    await page.goto("/app/");
    await page.getByRole("button", { name: "Agents", exact: true }).click();
    await expect(page.getByText("Documentation Writer")).toBeVisible();
    await expect(page.getByText(/Status: running/)).toBeAttached();
    await expectNoBlockingAxe(page);
  });

  test("synthesized briefing fills the Outlook draft from a streamed run", async ({ page }) => {
    await mockApi(page);
    await page.goto("/app/");
    await page.getByRole("button", { name: "Knowledge", exact: true }).click();
    await page.getByRole("tab", { name: /Calendar & Outlook/ }).click();
    await page.getByRole("button", { name: "Synthesize with AI" }).click();
    await expect(page.getByLabel("Briefing summary")).toHaveValue(
      /Executive briefing synthesized from fixture facts\./,
    );
  });

  test("automations jobs can be edited and deleted from the list", async ({ page }) => {
    await mockApi(page);
    await page.goto("/app/");
    await page.getByRole("button", { name: "Automations", exact: true }).click();
    await expect(page.getByText("Nightly fixture", { exact: true })).toBeVisible();
    await page.getByRole("button", { name: "Edit job Nightly fixture" }).click();
    const nameInput = page.getByLabel("Edit job name");
    await expect(nameInput).toHaveValue("Nightly fixture");
    await nameInput.fill("Nightly edited");
    await page.getByRole("button", { name: "Save job" }).click();
    await expect(page.getByText("Nightly edited", { exact: true })).toBeVisible();
    await page.getByRole("button", { name: "Delete job Nightly edited" }).click();
    await page.getByRole("button", { name: "Confirm delete job Nightly edited" }).click();
    await expect(page.getByText("No scheduled Hermes jobs configured for this profile.")).toBeVisible();
  });

  test("approvals can be approved from the web queue", async ({ page }) => {
    await mockApi(page);
    await page.goto("/app/");
    await page.getByRole("button", { name: "Approvals", exact: true }).click();
    await expect(page.getByText("Push release tag")).toBeVisible();
    await page.getByRole("button", { name: "Approve" }).click();
    // Fixture approval is high-risk, so approving takes a confirm step.
    await page.getByRole("button", { name: "Confirm approve" }).click();
    await expect(page.getByText("All caught up")).toBeVisible();
  });

  test("session can be renamed and model-locked from the sessions pane", async ({ page }) => {
    await mockApi(page);
    await page.goto("/app/");
    await page.getByRole("button", { name: "Agents", exact: true }).click();
    await page.getByRole("button", { name: "Chat" }).first().click();
    await page.getByRole("button", { name: "Sessions" }).click();
    // Title renders in both the sessions list row and the conversation header.
    await expect(page.getByRole("button", { name: /Fixture session/ }).first()).toBeVisible();
    await page.getByRole("button", { name: "Lock model for Fixture session" }).click();
    await page.getByRole("button", { name: "Rename Fixture session" }).click();
    const titleInput = page.getByLabel("Session title");
    await expect(titleInput).toHaveValue("Fixture session");
    await titleInput.fill("Renamed session");
    await page.getByRole("button", { name: "Save session name for Fixture session" }).click();
    await expect(page.getByRole("button", { name: /Renamed session/ }).first()).toBeVisible();
  });

  test("diagnostics shows database integrity and backup generations", async ({ page }) => {
    await mockApi(page);
    await page.goto("/app/");
    await page.getByRole("button", { name: "Diagnostics", exact: true }).click();
    await expect(page.getByText("Database Integrity")).toBeVisible();
    await expect(page.getByText(/OK \(checked/)).toBeVisible();
    await expect(page.getByText(/hermes365-2026-12-15T00-00-00-000Z\.db/)).toBeVisible();
  });

  test("knowledge decision log renders fixture decisions", async ({ page }) => {
    await mockApi(page);
    await page.goto("/app/");
    await page.getByRole("button", { name: "Knowledge", exact: true }).click();
    await expect(page.getByText("Ship on Fridays")).toBeVisible();
  });

  test("capabilities lists fixture skills and toolsets", async ({ page }) => {
    await mockApi(page);
    await page.goto("/app/");
    await page.getByRole("button", { name: "Capabilities", exact: true }).click();
    await expect(page.getByRole("tab", { name: /Skills \(1\)/ })).toBeVisible();
    await page.getByRole("tab", { name: /Toolsets/ }).click();
    await expect(page.getByText("Web tools")).toBeVisible();
  });

  test("notifications renders fixture audit events", async ({ page }) => {
    await mockApi(page);
    await page.goto("/app/");
    await page.getByRole("button", { name: "Notifications", exact: true }).click();
    await expect(page.getByText("approval.approved")).toBeVisible();
  });

  test("channel config route lists fixture projects", async ({ page }) => {
    await mockApi(page);
    await page.goto("/app/channel-config");
    await expect(page.getByText("Fixture Project")).toBeVisible();
    await expectNoBlockingAxe(page);
  });

  test("kanban page shows the selected project's board and switches projects", async ({ page }) => {
    await mockApi(page);
    await page.goto("/app/");
    await page.getByRole("button", { name: "Kanban", exact: true }).click();
    await expect(page.getByRole("heading", { name: "Kanban", exact: true })).toBeVisible();
    await expect(page.getByText("Fixture task for proj-1")).toBeVisible();
    await page.getByRole("combobox", { name: "Kanban project" }).click();
    await page.getByRole("option", { name: "Second Project" }).click();
    await expect(page.getByText("Fixture task for proj-2")).toBeVisible();
    // Shared selection: Projects opens on the same project.
    await page.getByRole("button", { name: /Projects/ }).click();
    await expect(page.getByText(/Board: board-two/).first()).toBeVisible();
  });

  test("run deep link renders fixture run details", async ({ page }) => {
    await mockApi(page);
    await page.goto("/app/runs/run-1?profile=chief-of-staff");
    await expect(page.getByText("Fixture run output")).toBeVisible();
    await expect(page.getByText("completed", { exact: true })).toBeVisible();
    await expectNoBlockingAxe(page);
  });

  test("command palette fuzzy-searches fixture agents", async ({ page }) => {
    await mockApi(page);
    await page.goto("/app/");
    await page.getByRole("button", { name: /Search agents, projects, or views/i }).click();
    const combobox = page.getByRole("combobox", { name: /Command palette search/i });
    await expect(combobox).toBeVisible();
    await combobox.fill("cos");
    await expect(page.getByRole("option", { name: /Chief of Staff Personal/ })).toBeVisible();
    await expectNoBlockingAxe(page);
  });

  test("sharepoint tab browses folders and reads documents", async ({ page }) => {
    await mockApi(page);
    await seedGraphTokenCache(page);
    await page.goto("/app/");
    await page.getByRole("button", { name: "Knowledge", exact: true }).click();
    await page.getByRole("tab", { name: /SharePoint/ }).click();
    // First SharePoint load can outwait the default 5s: client.request awaits
    // the deduped boot MSAL init for the seeded account (chunk load + init;
    // the old silent-iframe leg was deleted in R38 and cold boots skip MSAL
    // entirely per R39 — see teams-auth.ts). Later loads are instant.
    await expect(page.getByText("Reports", { exact: true })).toBeVisible({ timeout: 20_000 });
    await page.getByRole("button", { name: "Open folder Reports" }).click();
    await expect(page.getByText("Board minutes.md")).toBeVisible();
    await expect(page.getByRole("button", { name: /Back/ })).toBeVisible();
    await page.getByRole("button", { name: /Back/ }).click();
    await expect(page.getByText("Quarterly plan.docx")).toBeVisible();
    await page.getByRole("button", { name: "Read document Quarterly plan.docx" }).click();
    await expect(page.getByRole("region", { name: "Document content for Quarterly plan.docx" })).toBeVisible();
    await expect(page.getByText("Untrusted fixture body text for read-back.")).toBeVisible();
  });
});

test.describe("narrow viewport (Teams pane)", () => {
  test.use({ viewport: { width: 400, height: 800 } });
  test("shell fits a 400px pane without horizontal overflow and passes axe", async ({ page }) => {
    await mockApi(page);
    await page.goto("/app/");
    await expect(page.getByRole("heading", { name: "What should your agents work on?" })).toBeVisible();
    // Narrow Teams panes are first-class: the document itself must not
    // overflow horizontally (inner regions scroll instead).
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(overflow).toBeLessThanOrEqual(0);
    await expectNoBlockingAxe(page);
  });
});

test.describe("375px pane (Round 48 responsive proof)", () => {
  test.use({ viewport: { width: 375, height: 667 } });
  test("shell and Kanban fit a 375px pane without horizontal overflow", async ({ page }) => {
    await mockApi(page);
    await page.goto("/app/");
    await expect(page.getByRole("heading", { name: "What should your agents work on?" })).toBeVisible();
    const homeOverflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(homeOverflow).toBeLessThanOrEqual(0);
    await expectNoBlockingAxe(page);
    await page.getByRole("button", { name: "Kanban", exact: true }).click();
    // Generous timeout: first board load under full-suite CPU contention can
    // exceed the 5s default (same pattern as the SharePoint test above).
    await expect(page.getByText("Fixture task for proj-1")).toBeVisible({ timeout: 15_000 });
    const kanbanOverflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(kanbanOverflow).toBeLessThanOrEqual(0);
    await expectNoBlockingAxe(page);
    // ≤640px the rail is a bottom bar carrying only primary views +
    // Approvals + More; Diagnostics lives behind the palette (the mobile
    // overflow path), so navigate via More → search → Enter.
    await page.getByRole("button", { name: "More views — open search" }).click();
    await page.getByRole("combobox", { name: "Command palette search" }).fill("Diagnostics");
    await page.keyboard.press("Enter");
    await expect(page.getByText("Database Integrity")).toBeVisible();
    const diagOverflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(diagOverflow).toBeLessThanOrEqual(0);
    await expectNoBlockingAxe(page);
  });
});

test.describe("1920px wide", () => {
  test.use({ viewport: { width: 1920, height: 1080 } });
  test("shell renders at full desktop width without horizontal overflow", async ({ page }) => {
    await mockApi(page);
    await page.goto("/app/");
    await expect(page.getByRole("heading", { name: "What should your agents work on?" })).toBeVisible();
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(overflow).toBeLessThanOrEqual(0);
    await expectNoBlockingAxe(page);
  });
});

test.describe("200% zoom emulation (Round 50)", () => {
  // 960 CSS px wide at deviceScaleFactor 2 ≈ a 1920px display at 200% browser
  // zoom: layout must not overflow and axe must stay clean at the zoomed
  // effective width.
  test.use({ viewport: { width: 960, height: 540 }, deviceScaleFactor: 2 });
  test("shell fits at 200% zoom without horizontal overflow", async ({ page }) => {
    await mockApi(page);
    await page.goto("/app/");
    await expect(page.getByRole("heading", { name: "What should your agents work on?" })).toBeVisible();
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(overflow).toBeLessThanOrEqual(0);
    await expectNoBlockingAxe(page);
  });
});

test.describe("light theme", () => {
  test.use({ colorScheme: "light" });
  test("shell renders and passes axe in light scheme", async ({ page }) => {
    await mockApi(page);
    await page.goto("/app/");
    await expect(page.getByRole("heading", { name: "What should your agents work on?" })).toBeVisible();
    await expect(page.getByText("Gateway Online")).toBeVisible();
    await expectNoBlockingAxe(page);
  });
});

test.describe("every view passes axe (dark scheme)", () => {
  test("Chief of Staff view passes axe", async ({ page }) => {
    await mockApi(page);
    await page.goto("/app/");
    await page.getByRole("button", { name: "Chief of Staff", exact: true }).click();
    // Stable h1 rendered for every transcript state (visually hidden by design).
    await expect(page.getByRole("heading", { name: "Chief of Staff conversation" })).toBeAttached();
    await expectNoBlockingAxe(page);
  });

  test("agent conversation view passes axe", async ({ page }) => {
    await mockApi(page);
    await page.goto("/app/");
    await page.getByRole("button", { name: "Agents", exact: true }).click();
    await page.getByRole("button", { name: "Chat" }).first().click();
    await expect(page.getByRole("heading", { name: "Chief of Staff conversation" })).toBeAttached();
    await expectNoBlockingAxe(page);
  });

  test("Projects view passes axe", async ({ page }) => {
    await mockApi(page);
    await page.goto("/app/");
    await page.getByRole("button", { name: "Projects", exact: true }).click();
    await expect(page.getByRole("heading", { name: "Projects (2)" })).toBeVisible();
    await expectNoBlockingAxe(page);
  });

  test("Capabilities view passes axe", async ({ page }) => {
    await mockApi(page);
    await page.goto("/app/");
    await page.getByRole("button", { name: "Capabilities", exact: true }).click();
    await expect(page.getByRole("tab", { name: /Skills \(1\)/ })).toBeVisible();
    await expectNoBlockingAxe(page);
  });

  test("Knowledge view passes axe", async ({ page }) => {
    await mockApi(page);
    await page.goto("/app/");
    await page.getByRole("button", { name: "Knowledge", exact: true }).click();
    await expect(page.getByText("Ship on Fridays")).toBeVisible();
    await expectNoBlockingAxe(page);
  });

  test("Automations view passes axe", async ({ page }) => {
    await mockApi(page);
    await page.goto("/app/");
    await page.getByRole("button", { name: "Automations", exact: true }).click();
    await expect(page.getByText("Nightly fixture", { exact: true })).toBeVisible();
    await expectNoBlockingAxe(page);
  });

  test("Notifications view passes axe", async ({ page }) => {
    await mockApi(page);
    await page.goto("/app/");
    await page.getByRole("button", { name: "Notifications", exact: true }).click();
    await expect(page.getByText("approval.approved")).toBeVisible();
    await expectNoBlockingAxe(page);
  });

  test("Diagnostics view passes axe", async ({ page }) => {
    await mockApi(page);
    await page.goto("/app/");
    await page.getByRole("button", { name: "Diagnostics", exact: true }).click();
    await expect(page.getByText("Database Integrity")).toBeVisible();
    await expectNoBlockingAxe(page);
  });

  test("Kanban view passes axe", async ({ page }) => {
    await mockApi(page);
    await page.goto("/app/");
    await page.getByRole("button", { name: "Kanban", exact: true }).click();
    await expect(page.getByText("Fixture task for proj-1")).toBeVisible();
    await expectNoBlockingAxe(page);
  });

  test("Kanban card keyboard model: Ctrl+ArrowRight moves card and restores focus", async ({ page }) => {
    await mockApi(page);
    await page.goto("/app/");
    await page.getByRole("button", { name: "Kanban", exact: true }).click();
    const title = page.locator('[data-kanban-task-title="task-proj-1"]');
    await expect(title).toBeVisible();
    await title.focus();
    await page.keyboard.press("Control+ArrowRight");
    await expect(page.getByText("Moved to Scheduled.")).toBeVisible();
    // Focus returns to the moved card's title button after reload.
    await expect(page.locator(":focus")).toHaveAttribute("data-kanban-task-title", "task-proj-1");
    await title.press("ArrowDown");
    await expectNoBlockingAxe(page);
  });

  test("Approvals view passes axe", async ({ page }) => {
    await mockApi(page);
    await page.goto("/app/");
    await page.getByRole("button", { name: "Approvals", exact: true }).click();
    await expect(page.getByText("Push release tag")).toBeVisible();
    await expectNoBlockingAxe(page);
  });
});

test.describe("appearance and shell toggles", () => {
  test("high contrast theme passes axe", async ({ page }) => {
    await mockApi(page);
    await page.goto("/app/");
    await page.getByRole("button", { name: "Diagnostics", exact: true }).click();
    await expect(page.getByText("Database Integrity")).toBeVisible();
    await page.getByRole("button", { name: "High Contrast", exact: true }).click();
    await expectNoBlockingAxe(page);
    await page.getByRole("button", { name: "Home", exact: true }).click();
    await expect(page.getByRole("heading", { name: "What should your agents work on?" })).toBeVisible();
    await expectNoBlockingAxe(page);
  });

  test("high contrast with command palette open passes axe", async ({ page }) => {
    // Round 48 regression: the palette selected row used the HC cyan fill
    // (#1aebff) with white text; axe must stay clean with the palette open.
    await mockApi(page);
    await page.goto("/app/");
    await page.getByRole("button", { name: "Diagnostics", exact: true }).click();
    await expect(page.getByText("Database Integrity")).toBeVisible();
    await page.getByRole("button", { name: "High Contrast", exact: true }).click();
    await page.getByRole("button", { name: "Home", exact: true }).click();
    await page.getByRole("button", { name: /Search agents, projects, or views/i }).click();
    await expect(page.getByRole("combobox", { name: /Command palette search/i })).toBeVisible();
    await expectNoBlockingAxe(page);
  });

  test("density compact toggle does not break shell", async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 720 });
    await mockApi(page);
    await page.goto("/app/");
    await page.getByRole("button", { name: "Diagnostics", exact: true }).click();
    await expect(page.getByText("Database Integrity")).toBeVisible();
    await page.getByRole("button", { name: "Compact", exact: true }).click();
    const widths = await page.evaluate(() => ({
      documentScrollWidth: document.documentElement.scrollWidth,
      bodyScrollWidth: document.body?.scrollWidth ?? 0,
      innerWidth: window.innerWidth,
    }));
    expect(widths.documentScrollWidth).toBeLessThanOrEqual(widths.innerWidth);
    expect(widths.bodyScrollWidth).toBeLessThanOrEqual(widths.innerWidth);
    await expectNoBlockingAxe(page);
    await page.getByRole("button", { name: "Comfortable", exact: true }).click();
  });

  test("shortcuts dialog passes axe", async ({ page }) => {
    await mockApi(page);
    await page.goto("/app/");
    await page.getByRole("button", { name: "Keyboard shortcuts" }).click();
    await expect(page.getByText("Open the command palette")).toBeVisible();
    await expectNoBlockingAxe(page);
  });
});

test.describe("live region announcements and focus management", () => {
  test("approval decision announces via shell live region and focus stays sane", async ({ page }) => {
    await mockApi(page);
    await page.goto("/app/");
    await page.getByRole("button", { name: "Approvals", exact: true }).click();
    await expect(page.getByText("Push release tag")).toBeVisible();
    await page.getByRole("button", { name: "Approve" }).click();
    // Fixture approval is high-risk, so approving takes a confirm step.
    await page.getByRole("button", { name: "Confirm approve" }).click();
    await expect(page.getByText("All caught up")).toBeVisible();
    // Shell announcer (App.tsx WorkspaceShell): a visually-hidden div with
    // aria-live="polite" aria-atomic="true" rendering liveAnnouncement; its
    // approvals-length effect sets "No approvals waiting. All clear." when
    // the pending count drops to 0.
    const announcer = page.locator('[aria-live="polite"][aria-atomic="true"]');
    await expect
      .poll(async () => (await announcer.textContent()) ?? "", { timeout: 10_000 })
      .toContain("No approvals waiting. All clear.");
    // The Confirm approve button unmounts with the pending row; focus must
    // land somewhere sane, not drop to <body>. The received object prints
    // tag/aria-label/text if this fails.
    const activeElement = await page.evaluate(() => {
      const el = document.activeElement;
      return {
        tag: el?.tagName ?? "NONE",
        label: el?.getAttribute("aria-label") ?? null,
        text: (el?.textContent ?? "").trim().slice(0, 120),
      };
    });
    expect(activeElement).not.toMatchObject({ tag: "BODY" });
  });

  test("palette Escape returns focus to the search trigger", async ({ page }) => {
    await mockApi(page);
    await page.goto("/app/");
    const trigger = page.getByRole("button", { name: /Search agents, projects, or views/i });
    const readActiveElement = () =>
      page.evaluate(() => {
        const el = document.activeElement;
        return {
          tag: el?.tagName ?? "NONE",
          label: el?.getAttribute("aria-label") ?? null,
          text: (el?.textContent ?? "").trim().slice(0, 120),
        };
      });
    const combobox = page.getByRole("combobox", { name: /Command palette search/i });
    // Object matcher (not a boolean) so a failure prints the actual
    // activeElement tag/aria-label/text.
    const expectTriggerFocused = () =>
      expect.poll(readActiveElement).toMatchObject({
        tag: "BUTTON",
        text: expect.stringContaining("Search agents, projects, or views"),
      });

    await trigger.focus();
    await page.keyboard.press("Meta+k");
    await expect(combobox).toBeVisible();
    await page.keyboard.press("Escape");
    await expectTriggerFocused();

    await trigger.focus();
    await page.keyboard.press("Control+k");
    await expect(combobox).toBeVisible();
    await page.keyboard.press("Escape");
    await expectTriggerFocused();
  });

  test("density compact persists across reload", async ({ page }) => {
    await mockApi(page);
    await page.goto("/app/");
    await page.getByRole("button", { name: "Diagnostics", exact: true }).click();
    await expect(page.getByText("Database Integrity")).toBeVisible();
    await page.getByRole("button", { name: "Compact", exact: true }).click();
    await expect.poll(() => page.evaluate(() => window.localStorage.getItem("hermes365-density"))).toBe("compact");

    await page.reload();
    await expect(page.getByText("Database Integrity")).toBeVisible();

    // App.tsx applies compact density as inline `zoom: 0.88` on the
    // view-transition wrapper (main#main-content > div), initialized
    // synchronously from localStorage "hermes365-density".
    const readDensityState = () =>
      page.evaluate(() => {
        const main = document.querySelector("main#main-content");
        const wrapper = main
          ? Array.from(main.children).find((el) => (el.getAttribute("style") ?? "").includes("zoom"))
          : undefined;
        return {
          stored: window.localStorage.getItem("hermes365-density"),
          styleAttr: wrapper?.getAttribute("style") ?? null,
          inlineZoom: wrapper instanceof HTMLElement ? wrapper.style.getPropertyValue("zoom") : null,
          computedZoom: wrapper ? getComputedStyle(wrapper).getPropertyValue("zoom") : null,
        };
      });
    await expect.poll(async () => (await readDensityState()).inlineZoom).toBe("0.88");
    const densityState = await readDensityState();
    expect(densityState.stored).toBe("compact");
    expect(densityState.styleAttr).toContain("zoom");
  });
});

const NAV_VIEWPORT_VIEWS = [
  "Chief of Staff",
  "Projects",
  "Kanban",
  "Agents",
  "Capabilities",
  "Approvals",
  "Knowledge",
  "Automations",
  "Notifications",
  "Diagnostics",
] as const;

async function expectNoHorizontalOverflow(page: Page, label: string): Promise<void> {
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow, `${label} at this viewport`).toBeLessThanOrEqual(0);
}

test.describe("responsive viewport matrix (audit UI-3)", () => {
  test("375px Teams pane: no horizontal document overflow across views", async ({ page }) => {
    test.setTimeout(180_000);
    await page.setViewportSize({ width: 375, height: 800 });
    await mockApi(page);
    await page.goto("/app/");
    await expect(page.getByRole("heading", { name: "What should your agents work on?" })).toBeVisible();
    await expectNoHorizontalOverflow(page, "Home @375");
    for (const label of NAV_VIEWPORT_VIEWS) {
      // Match by anchored prefix (collapsed-rail names carry counts).
      // At pane width the mobile bottom bar only carries primary views;
      // the rest navigate via the command palette ("More views" entry).
      const navButton = page.getByRole("button", { name: new RegExp(`^${label}([ ,]|$)`) }).first();
      if (await navButton.isVisible().catch(() => false)) {
        await navButton.click();
        // Prove navigation actually landed on the requested view before
        // measuring overflow (aria-current="page" on the active nav item).
        await expect(navButton).toHaveAttribute("aria-current", "page", { timeout: 5_000 });
      } else {
        await page.getByRole("button", { name: /More views/i }).click();
        const combobox = page.getByRole("combobox", { name: /Command palette search/i });
        await combobox.fill(label);
        await page
          .getByRole("option", { name: new RegExp(label) })
          .first()
          .click();
        await page.waitForTimeout(500);
      }
      await page.waitForTimeout(250);
      await expectNoHorizontalOverflow(page, `${label} @375`);
    }
  });

  test("1920px desktop: no horizontal document overflow across views", async ({ page }) => {
    test.setTimeout(180_000);
    await page.setViewportSize({ width: 1920, height: 1080 });
    await mockApi(page);
    await page.goto("/app/");
    await expect(page.getByRole("heading", { name: "What should your agents work on?" })).toBeVisible();
    await expectNoHorizontalOverflow(page, "Home @1920");
    for (const label of NAV_VIEWPORT_VIEWS) {
      const navButton = page.getByRole("button", { name: new RegExp(`^${label}([ ,]|$)`) }).first();
      await navButton.click();
      // Prove navigation actually landed on the requested view before
      // measuring overflow (aria-current="page" on the active nav item).
      await expect(navButton).toHaveAttribute("aria-current", "page", { timeout: 5_000 });
      await page.waitForTimeout(250);
      await expectNoHorizontalOverflow(page, `${label} @1920`);
    }
  });
});
