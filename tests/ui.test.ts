import { describe, expect, it } from "vitest";
import { filterCommandItems, resolveTeamsTheme, type CommandItem } from "@hermes365/ui";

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
  });
});
