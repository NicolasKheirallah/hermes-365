// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import axe from "axe-core";
import {
  AgentIdentityChip,
  CommandPalette,
  EmptyState,
  ErrorBoundary,
  MarkdownContent,
  PageHeader,
  SERIF_ACCENT_FONT,
  StatusPill,
} from "@hermes365/ui";
import type { AgentProfile } from "@hermes365/contracts";
import { HermesThemeProvider } from "@hermes365/ui";
import { parseAgentProfiles, parseHealthDetailed, parseProjectContexts } from "../apps/web/src/api/client.js";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const agent: AgentProfile = {
  slug: "chief-of-staff",
  displayName: "Chief of Staff",
  description: "Routes work",
  sectionId: "sec-ops",
  sectionName: "Personal Operations",
  model: "deepseek-test",
  provider: "test",
  skills: [],
  status: "awaiting_approval",
  isChiefOfStaff: true,
  activeRunCount: 1,
};

describe("@hermes365/ui components (E2E-adjacent DOM tests)", () => {
  it("resolves the italic-accent font via Fluent CSS vars, never the literal token name", () => {
    // Regression (Round 48): SERIF_ACCENT_FONT was the literal string
    // "tokens.fontFamilyBase", so the accent inherited its font by accident.
    // jsdom cannot resolve var() in computed style; assert the exported value.
    expect(SERIF_ACCENT_FONT.startsWith("var(--")).toBe(true);
    expect(SERIF_ACCENT_FONT).not.toBe("tokens.fontFamilyBase");
  });
  it("renders Markdown tables with scoped headers and safe links", () => {
    const md = [
      "# Title",
      "",
      "| Name | Status |",
      "| --- | --- |",
      "| Alpha | **done** |",
      "",
      "[docs](https://example.com) <script>alert(1)</script>",
      "",
      "```ts",
      "const x = 1;",
      "```",
    ].join("\n");
    const { container } = render(
      <HermesThemeProvider themeMode="default">
        <MarkdownContent text={md} />
      </HermesThemeProvider>,
    );
    const th = container.querySelector("th");
    expect(th?.getAttribute("scope")).toBe("col");
    expect(screen.getByText("Alpha")).toBeTruthy();
    expect(screen.getByText("done")).toBeTruthy();
    const link = screen.getByRole("link", { name: "docs" });
    expect(link.getAttribute("rel")).toContain("noopener");
    // Raw HTML is rendered as text, never parsed as DOM.
    expect(container.querySelector("script")).toBeNull();
    expect(screen.getByText(/Copy/)).toBeTruthy();
  });

  it("exposes agent status as screen-reader text, not colour alone", () => {
    render(
      <HermesThemeProvider themeMode="default">
        <AgentIdentityChip agent={agent} />
      </HermesThemeProvider>,
    );
    expect(screen.getByText(/Status: awaiting approval/)).toBeTruthy();
  });

  it("maps every presence status without crashing (idle/running/offline/unknown)", () => {
    const statuses = ["idle", "running", "offline"] as const;
    for (const status of statuses) {
      const { unmount } = render(
        <HermesThemeProvider themeMode="default">
          <AgentIdentityChip agent={{ ...agent, status }} />
        </HermesThemeProvider>,
      );
      expect(screen.getByText(new RegExp(`Status: ${status}`))).toBeTruthy();
      unmount();
    }
    // Unknown status string (forward-compat) hits the default branch.
    const odd = { ...agent, status: "paused" as AgentProfile["status"] };
    render(
      <HermesThemeProvider themeMode="default">
        <AgentIdentityChip agent={odd} />
      </HermesThemeProvider>,
    );
    expect(screen.getByText(/Status: paused/)).toBeTruthy();
  });

  it("palette exposes combobox + options and fuzzy-filters", () => {
    const onSelect = () => undefined;
    render(
      <HermesThemeProvider themeMode="default">
        <CommandPalette
          open
          onOpenChange={() => undefined}
          items={[
            { id: "a1", label: "Chief of Staff", group: "Agents", onSelect },
            { id: "a2", label: "Battery Diagnostics", group: "Agents", onSelect },
          ]}
        />
      </HermesThemeProvider>,
    );
    const input = screen.getByRole("combobox", { name: /Command palette search/i });
    expect(input.getAttribute("aria-expanded")).toBe("true");
    fireEvent.change(input, { target: { value: "cos" } });
    expect(screen.getByRole("option", { name: /Chief of Staff/ })).toBeTruthy();
  });

  it("palette keyboard: Home/End/PageDown/PageUp move the active option", () => {
    const onSelect = () => undefined;
    const items = Array.from({ length: 15 }, (_, i) => ({
      id: `item-${i}`,
      label: `Entry ${i}`,
      group: "Views",
      onSelect,
    }));
    render(
      <HermesThemeProvider themeMode="default">
        <CommandPalette open onOpenChange={() => undefined} items={items} />
      </HermesThemeProvider>,
    );
    const input = screen.getByRole("combobox", { name: /Command palette search/i });
    const selectedLabel = () =>
      screen
        .getAllByRole("option")
        .find((el) => el.getAttribute("aria-selected") === "true")
        ?.textContent ?? "";
    fireEvent.keyDown(input, { key: "End" });
    expect(selectedLabel()).toContain("Entry 14");
    fireEvent.keyDown(input, { key: "Home" });
    expect(selectedLabel()).toContain("Entry 0");
    fireEvent.keyDown(input, { key: "PageDown" });
    expect(selectedLabel()).toContain("Entry 10");
    fireEvent.keyDown(input, { key: "PageUp" });
    expect(selectedLabel()).toContain("Entry 0");
    fireEvent.keyDown(input, { key: "ArrowDown" });
    expect(selectedLabel()).toContain("Entry 1");
  });

  it("has no serious/critical axe violations (markdown + chip)", async () => {
    const { container } = render(
      <HermesThemeProvider themeMode="default">
        <div>
          <MarkdownContent text={"# Hello\n\n| A | B |\n| --- | --- |\n| 1 | 2 |\n"} />
          <AgentIdentityChip agent={agent} />
        </div>
      </HermesThemeProvider>,
    );
    const results = await axe.run(container, { resultTypes: ["violations"] });
    const serious = results.violations.filter((v) => v.impact === "serious" || v.impact === "critical");
    expect(serious.map((v) => `${v.id}: ${v.description}`)).toEqual([]);
  });
});

describe("web API client runtime parsing (safeParse + raw fallback)", () => {
  const ISO = "2026-01-01T00:00:00.000Z";
  const telemetry = (value: number) => ({ value, provenance: "measured" as const, observedAt: ISO });

  it("passes valid health payloads through without warning", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const raw = {
      status: "healthy",
      serviceVersion: "0.1.0",
      hermes: {
        hermesVersion: "0.23.1",
        gatewayReachable: true,
        runsApi: true,
        profileMultiplexing: true,
        roomGrants: false,
        kanbanCli: true,
        projectsCli: true,
        jobsApi: false,
        teammatesPlugin: false,
        runUnknownResolution: false,
        probedAt: ISO,
      },
      tunnel: { provider: "none", connected: false, publicUrl: null, lastCheckedAt: ISO },
      discoveredAgentsCount: telemetry(2),
      pendingApprovalsCount: telemetry(0),
      activeRunsCount: telemetry(0),
      checkedAt: ISO,
    };
    const parsed = await parseHealthDetailed(raw);
    expect(parsed.status).toBe("healthy");
    expect(parsed.hermes.hermesVersion).toBe("0.23.1");
    expect(parsed.discoveredAgentsCount.value).toBe(2);
    expect(warn).not.toHaveBeenCalled();
  });

  it("falls back to the raw health payload and warns once on drift", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const raw = { status: "bogus", checkedAt: 123 };
    const parsed = await parseHealthDetailed(raw);
    expect(parsed).toBe(raw);
    expect(warn).toHaveBeenCalledTimes(1);
    expect(String(warn.mock.calls[0]?.[0])).toContain("HealthDetailed validation failed");
  });

  it("passes valid agent profiles through (defaults applied) without warning", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const parsed = await parseAgentProfiles([{ slug: "chief-of-staff", displayName: "Chief of Staff" }]);
    expect(parsed).toHaveLength(1);
    expect(parsed[0]?.description).toBe("");
    expect(parsed[0]?.status).toBe("unknown");
    expect(parsed[0]?.skills).toEqual([]);
    expect(warn).not.toHaveBeenCalled();
  });

  it("falls back to the raw agents payload and warns once on drift", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const raw = [{ slug: 123, displayName: "Broken" }];
    const parsed = await parseAgentProfiles(raw);
    expect(parsed).toBe(raw);
    expect(warn).toHaveBeenCalledTimes(1);
    expect(String(warn.mock.calls[0]?.[0])).toContain("AgentProfile[] validation failed");
  });

  it("passes valid project contexts through (defaults applied) without warning", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const parsed = await parseProjectContexts([
      { id: "p1", slug: "alpha", name: "Alpha", createdAt: ISO, updatedAt: ISO },
    ]);
    expect(parsed).toHaveLength(1);
    expect(parsed[0]?.status).toBe("active");
    expect(parsed[0]?.chiefAgentSlug).toBe("chief-of-staff");
    expect(warn).not.toHaveBeenCalled();
  });

  it("renders PageHeader with eyebrow, accent split, subtitle, and actions", () => {
    render(
      <HermesThemeProvider themeMode="default">
        <PageHeader
          eyebrow="02 · Organization"
          title="Knowledge & Decisions"
          titleAccent="Decisions"
          subtitle="Subtext here"
          actions={<button type="button">Act</button>}
        />
      </HermesThemeProvider>,
    );
    const heading = screen.getByRole("heading", { name: "Knowledge & Decisions" });
    expect(heading.querySelector("em")?.textContent).toBe("Decisions");
    expect(screen.getByText("Subtext here")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Act" })).toBeTruthy();
  });

  it("fails loudly (throws in test/dev) when titleAccent is not a substring of title", () => {
    // Round 49: a mismatched accent used to be dropped silently. React logs
    // the render throw to console.error; silence it for the assertion.
    const err = vi.spyOn(console, "error").mockImplementation(() => undefined);
    expect(() =>
      render(
        <HermesThemeProvider themeMode="default">
          <PageHeader title="Knowledge & Decisions" titleAccent="Nope" />
        </HermesThemeProvider>,
      ),
    ).toThrow(/titleAccent "Nope" is not a substring of title "Knowledge & Decisions"/);
    err.mockRestore();
  });

  it("renders StatusPill labels for every state", () => {
    for (const [state, label] of [
      ["healthy", "Gateway Online"],
      ["degraded", "Connecting"],
      ["offline", "Gateway Offline"],
      ["running", "Running"],
    ] as const) {
      const { unmount } = render(
        <HermesThemeProvider themeMode="default">
          <StatusPill state={state} label={label} />
        </HermesThemeProvider>,
      );
      expect(screen.getByText(label)).toBeTruthy();
      unmount();
    }
  });

  it("renders EmptyState title, description, and action", () => {
    render(
      <HermesThemeProvider themeMode="default">
        <EmptyState
          eyebrow="Nothing here yet"
          title="No files listed"
          description="Bind a site to browse."
          action={<button type="button">Browse</button>}
        />
      </HermesThemeProvider>,
    );
    expect(screen.getByText("No files listed")).toBeTruthy();
    expect(screen.getByText("Bind a site to browse.")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Browse" })).toBeTruthy();
    // Title is a real heading (heading navigation lands on empty states).
    expect(screen.getByRole("heading", { level: 2, name: "No files listed" })).toBeTruthy();
  });

  it("renders EmptyState error variant without icon or eyebrow", () => {
    render(
      <HermesThemeProvider themeMode="default">
        <EmptyState variant="error" title="Could not load" description="Retry from Diagnostics." />
      </HermesThemeProvider>,
    );
    expect(screen.getByRole("heading", { level: 2, name: "Could not load" })).toBeTruthy();
    expect(screen.getByText("Retry from Diagnostics.")).toBeTruthy();
  });

  it("ErrorBoundary shows a recoverable panel for a throwing child", () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    function Boom(): never {
      throw new Error("kaboom");
    }
    render(
      <HermesThemeProvider themeMode="default">
        <ErrorBoundary label="this view">
          <Boom />
        </ErrorBoundary>
      </HermesThemeProvider>,
    );
    expect(screen.getByRole("button", { name: /reload/i })).toBeTruthy();
    expect(screen.getByText(/kaboom/)).toBeTruthy();
    expect(screen.queryByText("kaboom")).toBeTruthy();
  });

  it("falls back to the raw projects payload and warns once on drift", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const raw = "not-an-array";
    const parsed = await parseProjectContexts(raw);
    expect(parsed).toBe(raw);
    expect(warn).toHaveBeenCalledTimes(1);
    expect(String(warn.mock.calls[0]?.[0])).toContain("ProjectContext[] validation failed");
  });
});
