import { useMemo, useState } from "react";
import {
  Badge,
  Button,
  Caption1,
  Dropdown,
  Input,
  makeStyles,
  Option,
  Skeleton,
  SkeletonItem,
  Subtitle2,
  tokens,
} from "@fluentui/react-components";
import { ChatRegular, PeopleTeamRegular, SearchRegular, SettingsRegular } from "@fluentui/react-icons";
import type { AgentProfile } from "@hermes365/contracts";
import { AgentIdentityChip, EmptyState, PageHeader } from "@hermes365/ui";

const useStyles = makeStyles({
  page: {
    display: "flex",
    flexDirection: "column",
    gap: "20px",
    padding: "24px clamp(16px, 4vw, 32px) 32px",
    maxWidth: "1160px",
    "@media (min-width: 1600px)": {
      // Ultrawide panes: fill the canvas (directory grid stretches) instead
      // of centering a 1440px column in dead space.
      maxWidth: "none",
      paddingTop: "16px",
      gap: "16px",
    },
    margin: "0 auto",
    width: "100%",
    boxSizing: "border-box",
  },
  tabsWrap: {
    overflowX: "auto",
    maxWidth: "100%",
    borderBottom: `1px solid ${tokens.colorNeutralStroke2}`,
    paddingBottom: "8px",
    // No fade mask (DESIGN.md: no decorative gradients; consistent with the
    // Kanban scroller). Overflow is cued by the scrollbar + proximity snap;
    // the partially visible next filter stays fully legible, never clipped
    // mid-word behind a gradient.
    scrollSnapType: "x proximity",
  },
  // Section FILTER (not tabs): pressed-button group. The grid below is one
  // list re-filtered in place — there is no tabpanel per section, so tab
  // semantics would promise panes that do not exist.
  filterRow: {
    display: "flex",
    gap: "6px",
    flexWrap: "nowrap",
    width: "max-content",
    minWidth: "100%",
  },
  filterBtn: {
    minHeight: "36px",
    flex: "0 0 auto",
    scrollSnapAlign: "start",
  },
  search: {
    minWidth: 0,
    maxWidth: "380px",
    width: "100%",
    flex: "1 1 180px",
    minHeight: "44px",
    "@media (max-width: 560px)": {
      flex: "1 1 100%",
      maxWidth: "none",
    },
  },
  group: {
    display: "flex",
    flexDirection: "column",
    gap: "6px",
  },
  list: {
    display: "flex",
    flexDirection: "column",
  },
  row: {
    display: "grid",
    gridTemplateColumns: "minmax(220px, 1.2fr) minmax(0, 1.5fr) auto",
    alignItems: "center",
    gap: "16px",
    padding: "10px 10px",
    borderBottom: `1px solid ${tokens.colorNeutralStroke2}`,
    borderRadius: tokens.borderRadiusSmall,
    transitionProperty: "opacity",
    transitionDuration: "150ms",
    transitionTimingFunction: "cubic-bezier(0.2, 0, 0, 1)",
    "@media (prefers-reduced-motion: reduce)": { transitionProperty: "none" },
    ":hover": {
      boxShadow: `inset 2px 0 0 0 ${tokens.colorBrandStroke1}`,
    },
    // Pane widths 821-1100px: let the identity track shrink below its
    // 220px floor instead of squeezing the meta column into ellipsis.
    "@media (max-width: 1100px)": {
      gridTemplateColumns: "minmax(0, 1.2fr) minmax(0, 1.5fr) auto",
    },
    "@media (min-width: 1600px)": {
      gridTemplateColumns: "minmax(220px, 320px) minmax(0, 480px) auto",
    },
    "@media (max-width: 820px)": {
      gridTemplateColumns: "1fr",
      gap: "8px",
    },
  },
  metaCol: {
    display: "flex",
    flexDirection: "column",
    gap: "4px",
    minWidth: 0,
    // Cap the description column so ultrawide rows keep text near identity.
    maxWidth: "560px",
    // 821–1100px panes: wrap the description instead of ellipsizing
    // mid-token (measured R24); ≥1100px keeps the cap + truncate.
    "@media (max-width: 1100px)": {
      "& span": {
        display: "-webkit-box",
        WebkitLineClamp: 3,
        WebkitBoxOrient: "vertical",
        overflow: "hidden",
        whiteSpace: "normal",
        textOverflow: "clip",
      },
    },
  },
  skillRow: {
    display: "flex",
    gap: "4px",
    flexWrap: "wrap",
    alignItems: "center",
  },
  actions: {
    display: "flex",
    gap: "6px",
    alignItems: "center",
    justifyContent: "flex-end",
    flexWrap: "wrap",
    "@media (min-width: 1600px)": { marginLeft: "auto" },
    "@media (max-width: 820px)": {
      justifyContent: "flex-start",
    },
  },
  actionBtn: {
    minHeight: "44px",
  },
  subtle: {
    color: tokens.colorNeutralForeground3,
  },
  nums: {
    fontVariantNumeric: "tabular-nums",
  },
  sortDropdown: {
    flex: "0 1 200px",
    minWidth: 0,
    minHeight: "44px",
    "& button": { minHeight: "44px" },
    "@media (max-width: 560px)": {
      flex: "1 1 100%",
      maxWidth: "none",
    },
  },
});

export interface AgentDirectoryViewProps {
  agents: AgentProfile[];
  /** True until the first workspace fetch settles; distinguishes loading from an empty org. */
  loading?: boolean;
  onOpenAgent: (slug: string) => void;
  onChangeModel: (agent: AgentProfile) => void;
  onSetChiefOfStaff: (slug: string) => void;
}

type AgentSortMode = "name" | "running";

export function AgentDirectoryView({
  agents,
  loading = false,
  onOpenAgent,
  onChangeModel,
  onSetChiefOfStaff,
}: AgentDirectoryViewProps) {
  const styles = useStyles();
  const [query, setQuery] = useState("");
  const [selectedSection, setSelectedSection] = useState<string>("All");
  const [sortMode, setSortMode] = useState<AgentSortMode>("name");

  const sections = useMemo(() => {
    const set = new Set<string>();
    for (const a of agents) {
      set.add(a.sectionName || "General Specialists");
    }
    return ["All", ...Array.from(set).sort()];
  }, [agents]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return agents.filter((a) => {
      const sec = a.sectionName || "General Specialists";
      if (selectedSection !== "All" && sec !== selectedSection) return false;
      if (!q) return true;
      return [a.displayName, a.slug, a.description, sec, a.model ?? "", ...a.skills]
        .join(" ")
        .toLowerCase()
        .includes(q);
    });
  }, [agents, query, selectedSection]);

  const grouped = useMemo(() => {
    const map = new Map<string, AgentProfile[]>();
    for (const a of filtered) {
      const sec = a.sectionName || "General Specialists";
      const list = map.get(sec) ?? [];
      list.push(a);
      map.set(sec, list);
    }
    // Sort applies within each existing section group; group order itself
    // (first appearance in the filtered source) is unchanged.
    const byName = (a: AgentProfile, b: AgentProfile) =>
      a.displayName.localeCompare(b.displayName) || a.slug.localeCompare(b.slug);
    for (const list of map.values()) {
      list.sort(sortMode === "running" ? (a, b) => b.activeRunCount - a.activeRunCount || byName(a, b) : byName);
    }
    return Array.from(map.entries());
  }, [filtered, sortMode]);

  return (
    <div className={styles.page}>
      <PageHeader
        title={`Agents (${filtered.length})`}
        titleAccent="Agents"
        subtitle="Discovered read-only from your local Hermes profiles."
        actions={
          agents.length > 0 ? (
            <>
              <Dropdown
                className={styles.sortDropdown}
                aria-label="Sort agents"
                selectedOptions={[sortMode]}
                value={sortMode === "running" ? "Running first" : "Name A–Z"}
                onOptionSelect={(_ev, data) => setSortMode(data.optionValue === "running" ? "running" : "name")}
              >
                <Option value="name" text="Name A–Z">
                  Name A–Z
                </Option>
                <Option value="running" text="Running first">
                  Running first
                </Option>
              </Dropdown>
              <Input
                className={styles.search}
                contentBefore={<SearchRegular />}
                placeholder="Filter by name or skill…"
                aria-label="Filter by name, skill, or model"
                value={query}
                onChange={(_ev, data) => setQuery(data.value)}
              />
              {query && (
                <Button
                  appearance="subtle"
                  size="small"
                  className={styles.actionBtn}
                  aria-label="Clear agent search"
                  onClick={() => setQuery("")}
                >
                  Clear search
                </Button>
              )}
            </>
          ) : undefined
        }
      />

      <Caption1 role="status" aria-live="polite" className={`${styles.subtle} ${styles.nums}`}>
        {loading && agents.length === 0
          ? "Loading agents…"
          : agents.length === 0
            ? "0 agents"
            : `${filtered.length} of ${agents.length} agents shown${selectedSection !== "All" ? ` in ${selectedSection}` : ""}`}
      </Caption1>

      <div className={styles.tabsWrap}>
        {/* biome-ignore lint/a11y/useSemanticElements: filter button group — fieldset would imply form semantics these toggles don't carry */}
        <div role="group" aria-label="Agent teams" className={styles.filterRow}>
          {sections.map((sec) => (
            <Button
              key={sec}
              size="small"
              appearance={sec === selectedSection ? "primary" : "outline"}
              aria-pressed={sec === selectedSection}
              className={styles.filterBtn}
              title={sec}
              onClick={() => setSelectedSection(sec)}
            >
              {sec}
            </Button>
          ))}
        </div>
      </div>

      {loading && agents.length === 0 ? (
        <div role="status" aria-label="Loading agents" style={{ display: "flex", flexDirection: "column", gap: "8px" }}>
          {[0, 1, 2, 3, 4, 5].map((n) => (
            <Skeleton key={`agent-skeleton-${n}`} aria-hidden="true">
              <SkeletonItem style={{ height: "44px", width: "100%" }} />
            </Skeleton>
          ))}
          <Caption1 className={styles.subtle}>Loading agents…</Caption1>
          <Caption1 className={styles.subtle}>
            Discovering agents from your local Hermes profiles. This usually takes a moment.
          </Caption1>
        </div>
      ) : agents.length === 0 ? (
        <EmptyState
          icon={<PeopleTeamRegular />}
          title="No agents discovered yet"
          description="Hermes hasn't reported any agent profiles yet. If the gateway is running, check Diagnostics for discovery issues. Agents appear here as soon as they're found."
          action={
            <Button
              appearance="secondary"
              size="small"
              className={styles.actionBtn}
              onClick={() => window.location.reload()}
            >
              Refresh
            </Button>
          }
        />
      ) : grouped.length === 0 ? (
        <EmptyState
          icon={<PeopleTeamRegular />}
          title="No matching agents"
          description="No agents match this search in this team. Try a different name, skill, or model, or clear the filters to see everyone again."
          action={
            <Button
              appearance="secondary"
              size="small"
              className={styles.actionBtn}
              onClick={() => {
                setQuery("");
                setSelectedSection("All");
              }}
            >
              Reset filters
            </Button>
          }
        />
      ) : (
        grouped.map(([sectionName, list]) => (
          <section key={sectionName} className={styles.group}>
            <Subtitle2 as="h2" className={styles.nums}>
              {sectionName} ({list.length})
            </Subtitle2>
            <div className={styles.list}>
              {list.map((agent) => (
                <div key={agent.slug} className={styles.row}>
                  <AgentIdentityChip agent={agent} />
                  <div className={styles.metaCol}>
                    <Caption1
                      className={styles.subtle}
                      truncate
                      wrap={false}
                      title={agent.description || `Hermes profile · ${agent.slug}`}
                    >
                      {agent.description || `Hermes profile · ${agent.slug}`}
                    </Caption1>
                    {agent.skills.length > 0 && (
                      <div className={styles.skillRow}>
                        {agent.skills.slice(0, 3).map((skill) => (
                          <Badge key={skill} appearance="tint" size="small">
                            /{skill}
                          </Badge>
                        ))}
                        {agent.skills.length > 3 && (
                          <Caption1
                            className={`${styles.subtle} ${styles.nums}`}
                            aria-label={`${agent.skills.length - 3} more skills`}
                            title={`${agent.skills.length - 3} more skills`}
                          >
                            +{agent.skills.length - 3}
                          </Caption1>
                        )}
                      </div>
                    )}
                  </div>
                  <div className={styles.actions}>
                    {!agent.isChiefOfStaff && (
                      <Button
                        size="small"
                        appearance="outline"
                        className={styles.actionBtn}
                        aria-label={`Set Chief of Staff: ${agent.displayName}`}
                        onClick={() => onSetChiefOfStaff(agent.slug)}
                      >
                        Set Chief
                      </Button>
                    )}
                    <Button
                      size="small"
                      appearance="outline"
                      className={styles.actionBtn}
                      icon={<SettingsRegular />}
                      aria-label={`Change model for ${agent.displayName}`}
                      onClick={() => onChangeModel(agent)}
                    >
                      Model
                    </Button>
                    <Button
                      size="small"
                      appearance="secondary"
                      className={styles.actionBtn}
                      icon={<ChatRegular />}
                      aria-label={`Chat with ${agent.displayName}`}
                      onClick={() => onOpenAgent(agent.slug)}
                    >
                      Chat
                    </Button>
                  </div>
                </div>
              ))}
            </div>
          </section>
        ))
      )}
    </div>
  );
}
