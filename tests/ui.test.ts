import { describe, expect, it, vi } from "vitest";
import { filterCommandItems, resolveTeamsTheme, type CommandItem } from "@hermes365/ui";
import {
  buildBriefingSynthesisPrompt,
  Hermes365ApiClient,
  isDiscussionResult,
  isDiscussionTurn,
} from "../apps/web/src/api/client.js";

describe("@hermes365/ui", () => {
  it("resolves Teams Light, Dark, and High-Contrast Fluent UI v9 themes", () => {
    const light = resolveTeamsTheme("default");
    const dark = resolveTeamsTheme("dark");
    const contrast = resolveTeamsTheme("contrast");
    expect(light.colorNeutralBackground1).not.toBe(dark.colorNeutralBackground1);
    expect(contrast.colorNeutralBackground1).toBeTruthy();
  });

  it("filters command palette items by label, subtitle, group, and keywords", () => {
    const items: CommandItem[] = [
      {
        id: "a1",
        label: "Chief of Staff",
        subtitle: "Personal Operations",
        group: "Agents",
        keywords: ["chief-of-staff", "briefing"],
        onSelect: () => undefined,
      },
      {
        id: "a2",
        label: "Hanterill QA Engineer",
        subtitle: "Engineering",
        group: "Agents",
        keywords: ["qa", "testing"],
        onSelect: () => undefined,
      },
    ];

    expect(filterCommandItems(items, "")).toHaveLength(2);
    expect(filterCommandItems(items, "briefing").map((i) => i.id)).toEqual(["a1"]);
    expect(filterCommandItems(items, "qa").map((i) => i.id)).toEqual(["a2"]);
    expect(filterCommandItems(items, "nonexistent")).toHaveLength(0);
    // Fuzzy subsequence: "cos" matches "Chief of Staff" label.
    expect(filterCommandItems(items, "cos").map((i) => i.id)).toContain("a1");
  });
});

describe("discussion stream shape guards (web client)", () => {
  it("accepts well-formed turns/results and rejects malformed payloads", () => {
    expect(isDiscussionTurn({ round: 1, profileSlug: "chief-of-staff", text: "hi", runId: "r1", timestamp: "t" })).toBe(
      true,
    );
    expect(isDiscussionTurn(null)).toBe(false);
    expect(isDiscussionTurn("turn")).toBe(false);
    expect(isDiscussionTurn({ profileSlug: 42, text: "hi" })).toBe(false);
    expect(isDiscussionTurn({ profileSlug: "chief-of-staff" })).toBe(false);
    expect(isDiscussionResult({ discussionId: "d1", turns: [], synthesis: "done" })).toBe(true);
    expect(isDiscussionResult({ discussionId: "d1" })).toBe(false);
    expect(isDiscussionResult(null)).toBe(false);
    expect(isDiscussionResult({ turns: "nope", synthesis: "done" })).toBe(false);
    expect(isDiscussionResult({ turns: [] })).toBe(false);
    expect(isDiscussionResult({ turns: [], synthesis: 42 })).toBe(false);
  });

  it("streamRunEvents yields raw events and warns exactly once on schema drift", async () => {
    const encoder = new TextEncoder();
    const valid = { type: "delta", runId: "r1", text: "hi", timestamp: "2026-12-15T02:00:00.000Z" };
    const invalidShape = { type: "delta", runId: "r1" };
    const invalidType = { type: "nope" };
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        for (const evt of [valid, invalidShape, invalidType]) {
          controller.enqueue(encoder.encode(`data: ${JSON.stringify(evt)}\n\n`));
        }
        controller.close();
      },
    });
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => ({ ok: true, body })),
    );
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    try {
      const client = new Hermes365ApiClient(async () => null, "http://test.local");
      const seen: Array<Record<string, unknown>> = [];
      for await (const evt of client.streamRunEvents("chief-of-staff", "r1")) {
        seen.push(evt as Record<string, unknown>);
      }
      // Detect-only: every JSON frame is yielded raw, valid or not.
      expect(seen).toHaveLength(3);
      expect(seen[0]).toMatchObject({ type: "delta", text: "hi" });
      const driftWarns = warnSpy.mock.calls.filter((c) => String(c[0]).includes("RunEvent validation failed"));
      expect(driftWarns).toHaveLength(1);
    } finally {
      warnSpy.mockRestore();
      vi.unstubAllGlobals();
    }
  });

  it("subscribeSystemEvents waits signed-out, connects, delivers frames, and exits on abort (TEST-1)", async () => {
    vi.useFakeTimers();
    try {
      const encoder = new TextEncoder();
      const streamHolder: { controller: ReadableStreamDefaultController<Uint8Array> | null } = { controller: null };
      const body = new ReadableStream<Uint8Array>({
        start(c) {
          streamHolder.controller = c;
        },
      });
      let tokenCalls = 0;
      const fetchMock = vi.fn(async () => ({ ok: true, status: 200, body }));
      vi.stubGlobal("fetch", fetchMock);
      const client = new Hermes365ApiClient(async () => (++tokenCalls === 1 ? null : "tok-1"), "http://test.local");
      const events: Array<[string, string | undefined]> = [];
      const states: string[] = [];
      const ac = new AbortController();
      const done = client.subscribeSystemEvents(
        (type, approvalId) => events.push([type, approvalId]),
        ac.signal,
        (s) => states.push(s),
      );
      await vi.advanceTimersByTimeAsync(999);
      expect(fetchMock).not.toHaveBeenCalled();
      expect(states).toContain("reconnecting");
      await vi.advanceTimersByTimeAsync(1);
      expect(fetchMock).toHaveBeenCalledTimes(1);
      expect(states).toContain("connected");
      expect(streamHolder.controller).not.toBeNull();
      streamHolder.controller?.enqueue(
        encoder.encode('event: approval.created\ndata: {"payload":{"approvalId":"appr-9"}}\n\n'),
      );
      await vi.advanceTimersByTimeAsync(0);
      expect(events).toEqual([["approval.created", "appr-9"]]);
      ac.abort();
      streamHolder.controller?.close();
      await vi.advanceTimersByTimeAsync(0);
      await expect(done).resolves.toBeUndefined();
    } finally {
      vi.unstubAllGlobals();
      vi.useRealTimers();
    }
  });

  it("subscribeSystemEvents backs off at least 5s after a 401 (TEST-1)", async () => {
    vi.useFakeTimers();
    try {
      const fetchMock = vi.fn(async () => ({ ok: false, status: 401, body: null }));
      vi.stubGlobal("fetch", fetchMock);
      const client = new Hermes365ApiClient(async () => "tok-1", "http://test.local");
      const ac = new AbortController();
      const done = client.subscribeSystemEvents(
        () => undefined,
        ac.signal,
        () => undefined,
      );
      await vi.advanceTimersByTimeAsync(0);
      expect(fetchMock).toHaveBeenCalledTimes(1);
      await vi.advanceTimersByTimeAsync(4_999);
      expect(fetchMock).toHaveBeenCalledTimes(1);
      await vi.advanceTimersByTimeAsync(1);
      expect(fetchMock).toHaveBeenCalledTimes(2);
      ac.abort();
      await vi.advanceTimersByTimeAsync(10_000);
      await expect(done).resolves.toBeUndefined();
    } finally {
      vi.unstubAllGlobals();
      vi.useRealTimers();
    }
  });
});

describe("buildBriefingSynthesisPrompt (web client)", () => {
  it("grounds the prompt in supplied facts with empty-section fallbacks", () => {
    const prompt = buildBriefingSynthesisPrompt({
      projectName: "Apollo",
      calendarLines: ["- Design review (2026-12-16)"],
      statsLines: ["- todo: 2", "- done: 1"],
      decisionLines: ["- Ship on Friday"],
    });
    expect(prompt).toContain('executive briefing draft for "Apollo"');
    expect(prompt).toContain("do not invent");
    expect(prompt).toContain("- Design review (2026-12-16)");
    expect(prompt).toContain("- todo: 2");
    expect(prompt).toContain("- Ship on Friday");
    expect(prompt).toContain("Risks and next steps");

    const empty = buildBriefingSynthesisPrompt({
      projectName: "Apollo",
      calendarLines: [],
      statsLines: [],
      decisionLines: [],
    });
    expect(empty).toContain("- (none scheduled)");
    expect(empty).toContain("- (board statistics unavailable)");
    expect(empty).toContain("- (none recorded yet)");
  });
});
