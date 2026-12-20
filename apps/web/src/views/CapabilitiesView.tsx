import {
  Badge,
  Button,
  Caption1,
  Dialog,
  DialogActions,
  DialogBody,
  DialogContent,
  DialogSurface,
  DialogTitle,
  Dropdown,
  Input,
  makeStyles,
  Option,
  Skeleton,
  SkeletonItem,
  Tab,
  TabList,
  Text,
  Textarea,
  tokens,
} from "@fluentui/react-components";
import {
  AppsRegular,
  BrainCircuitRegular,
  ChatRegular,
  DocumentTextRegular,
  FolderRegular,
  SaveRegular,
  SearchRegular,
} from "@fluentui/react-icons";
import type { AgentProfile } from "@hermes365/contracts";
import { EmptyState, PageHeader } from "@hermes365/ui";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { Hermes365ApiClient, SkillDto, ToolsetDto } from "../api/client.js";

const useStyles = makeStyles({
  page: {
    display: "flex",
    flexDirection: "column",
    gap: "20px",
    padding: "24px clamp(16px, 4vw, 32px) 32px",
    maxWidth: "1160px",
    "@media (min-width: 1600px)": {
      maxWidth: "none",
    },
    margin: "0 auto",
  },
  toolbar: {
    display: "flex",
    alignItems: "center",
    justifyContent: "space-between",
    gap: "12px",
    flexWrap: "wrap",
    borderBottom: `1px solid ${tokens.colorNeutralStroke2}`,
    paddingBottom: "8px",
  },
  tabsScroll: {
    overflowX: "auto",
    maxWidth: "100%",
    minWidth: 0,
    "& [role='tab']": { minHeight: "36px" },
  },
  // Single switching tabpanel holding each pane's content; mirrors the page
  // flex rhythm so wrapping the former fragment changes no layout.
  tabPanel: {
    display: "flex",
    flexDirection: "column",
    gap: "20px",
    minWidth: 0,
  },
  search: {
    minWidth: 0,
    flex: "1 1 180px",
    minHeight: "44px",
    "& input": { minHeight: "44px" },
  },
  list: {
    display: "flex",
    flexDirection: "column",
  },
  row: {
    display: "grid",
    gridTemplateColumns: "minmax(200px, 1fr) minmax(0, 1.8fr) auto",
    alignItems: "center",
    gap: "16px",
    padding: "10px 10px",
    borderBottom: `1px solid ${tokens.colorNeutralStroke2}`,
    borderRadius: tokens.borderRadiusSmall,
    transitionProperty: "opacity",
    transitionDuration: "150ms",
    transitionTimingFunction: "cubic-bezier(0.2, 0, 0, 1)",
    ":hover": {
      boxShadow: `inset 2px 0 0 0 ${tokens.colorBrandStroke1}`,
    },
    "@media (prefers-reduced-motion: reduce)": {
      transitionDuration: "0ms",
    },
    "@media (max-width: 820px)": {
      gridTemplateColumns: "1fr",
      gap: "8px",
    },
  },
  memoryEditor: {
    display: "flex",
    flexDirection: "column",
    gap: "10px",
    paddingTop: "14px",
    borderTop: `1px solid ${tokens.colorNeutralStroke2}`,
  },
  banner: {
    padding: "10px 12px",
    borderRadius: tokens.borderRadiusMedium,
    backgroundColor: tokens.colorPaletteRedBackground1,
    border: `1px solid ${tokens.colorPaletteRedBorderActive}`,
    display: "flex",
    flexDirection: "column",
    gap: "4px",
  },
  bannerRow: {
    display: "flex",
    gap: "8px",
    alignItems: "center",
    flexWrap: "wrap",
  },
  actionBtn: {
    minHeight: "44px",
  },
  detailsSummary: {
    minHeight: "44px",
    lineHeight: "44px",
    cursor: "pointer",
  },
  dialogInput: {
    minHeight: "44px",
    "& input": { minHeight: "44px" },
  },
  subtle: {
    color: tokens.colorNeutralForeground3,
  },
  nums: {
    fontVariantNumeric: "tabular-nums",
  },
  pre: {
    whiteSpace: "pre-wrap",
    overflowWrap: "anywhere",
    fontFamily: tokens.fontFamilyMonospace,
    fontSize: "12.5px",
    lineHeight: "1.55",
    fontVariantNumeric: "tabular-nums",
    maxHeight: "60vh",
    overflowY: "auto",
    padding: "14px",
    borderRadius: tokens.borderRadiusMedium,
    backgroundColor: tokens.colorNeutralBackground2,
    border: `1px solid ${tokens.colorNeutralStroke2}`,
  },
  // Mount stagger: fade + 6px rise, transform/opacity only, fill backwards so
  // the from-state applies during each row's delay. Delay lives in classes
  // (never inline) so the reduced-motion guard can zero duration AND delay.
  mountIn: {
    animationName: {
      from: { opacity: 0, transform: "translateY(6px)" },
      to: { opacity: 1, transform: "translateY(0px)" },
    },
    animationDuration: "200ms",
    animationTimingFunction: "cubic-bezier(0.2, 0, 0, 1)",
    animationFillMode: "backwards",
    "@media (prefers-reduced-motion: reduce)": { animationDuration: "0ms" },
  },
  mountIn40: {
    animationDelay: "40ms",
    "@media (prefers-reduced-motion: reduce)": { animationDelay: "0ms", animationDuration: "0ms" },
  },
  mountIn80: {
    animationDelay: "80ms",
    "@media (prefers-reduced-motion: reduce)": { animationDelay: "0ms", animationDuration: "0ms" },
  },
  mountIn120: {
    animationDelay: "120ms",
    "@media (prefers-reduced-motion: reduce)": { animationDelay: "0ms", animationDuration: "0ms" },
  },
});

export interface CapabilitiesViewProps {
  api: Hermes365ApiClient;
  agents: AgentProfile[];
  activeProfileSlug: string;
  onUseSkillInChat: (skillSlug: string) => void;
}

export function CapabilitiesView({ api, agents, activeProfileSlug, onUseSkillInChat }: CapabilitiesViewProps) {
  const styles = useStyles();
  const mountStagger = ["", styles.mountIn40, styles.mountIn80, styles.mountIn120];
  const [profileSlug, setProfileSlug] = useState(activeProfileSlug);
  const [tab, setTab] = useState<"skills" | "toolsets" | "memory" | "artifacts">("skills");
  const [skills, setSkills] = useState<SkillDto[]>([]);
  const [installOpen, setInstallOpen] = useState(false);
  const [installId, setInstallId] = useState("");
  const [installCategory, setInstallCategory] = useState("");
  const [installMsg, setInstallMsg] = useState<string | null>(null);
  const [installBusy, setInstallBusy] = useState(false);
  const [toolsets, setToolsets] = useState<ToolsetDto[]>([]);
  const [memories, setMemories] = useState<
    Array<{ name: string; scope: "profile" | "global"; sizeBytes: number; updatedAt: string; content: string }>
  >([]);
  const [editingMemory, setEditingMemory] = useState<{ fileName: "MEMORY.md" | "USER.md"; content: string } | null>(
    null,
  );
  const [memoryStatus, setMemoryStatus] = useState<string | null>(null);
  const [artifacts, setArtifacts] = useState<
    Array<{
      id: string;
      name: string;
      scope: "profile" | "global";
      profileSlug: string | null;
      extension: string;
      sizeBytes: number;
      updatedAt: string;
      previewable: boolean;
    }>
  >([]);
  const [previewArtifact, setPreviewArtifact] = useState<{ name: string; content: string } | null>(null);
  const [query, setQuery] = useState("");
  const [scopeFilter, setScopeFilter] = useState<"all" | "profile" | "global">("all");
  const [inspectedSkill, setInspectedSkill] = useState<{
    slug: string;
    scope: string;
    content: string;
  } | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [workiqCaps, setWorkiqCaps] = useState<{
    enabled: boolean;
    connected: boolean;
    provenance: "measured" | "unavailable";
    requiredScope: string;
    tools: Array<{ name: string }>;
  } | null>(null);
  const [agentIdStatus, setAgentIdStatus] = useState<{
    configured: boolean;
    mode: "fic" | "client_secret" | "unconfigured";
    blueprintId: string | null;
    agentIdentityId: string | null;
    provenance: "measured";
  } | null>(null);

  useEffect(() => {
    let active = true;
    void api
      .getWorkIQCapabilities(false)
      .then((res) => {
        if (active) setWorkiqCaps(res);
      })
      .catch(() => undefined);
    void api
      .getAgentIdentityStatus()
      .then((res) => {
        if (active) setAgentIdStatus(res);
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [api]);

  useEffect(() => {
    setProfileSlug(activeProfileSlug);
    // A search/scope from the previous profile must not silently filter
    // the newly selected profile's skills.
    setQuery("");
    setScopeFilter("all");
  }, [activeProfileSlug]);

  const [loadError, setLoadError] = useState<string | null>(null);
  const onLoadFail = useCallback((e: unknown) => {
    setLoadError((prev) => prev ?? (e instanceof Error ? e.message : "Could not load capabilities."));
  }, []);
  // Generation guard: switching profiles mid-load must not let the previous
  // profile's slower responses overwrite the newly selected profile's data.
  const loadGenRef = useRef(0);
  const loadAll = useCallback(
    (slug: string) => {
      const gen = ++loadGenRef.current;
      const current = () => gen === loadGenRef.current;
      setLoadError(null);
      setLoaded(false);
      let settled = 0;
      const track = (p: Promise<unknown>) => {
        void p
          .then(() => undefined)
          .catch(() => undefined)
          .finally(() => {
            if (!current()) return;
            settled += 1;
            if (settled === 4) setLoaded(true);
          });
      };
      const guard =
        <T,>(apply: (v: T) => void) =>
        (v: T) => {
          if (current()) apply(v);
        };
      const guardFail = (e: unknown) => {
        if (current()) onLoadFail(e);
      };
      track(api.listSkills(slug).then(guard(setSkills)).catch(guardFail));
      track(api.listToolsets(slug).then(guard(setToolsets)).catch(guardFail));
      track(api.listAgentMemory(slug).then(guard(setMemories)).catch(guardFail));
      track(api.listArtifacts(slug).then(guard(setArtifacts)).catch(guardFail));
    },
    [api, onLoadFail],
  );

  useEffect(() => {
    loadAll(profileSlug);
  }, [loadAll, profileSlug]);

  const filteredSkills = useMemo(() => {
    const q = query.trim().toLowerCase();
    return skills.filter((s) => {
      if (scopeFilter !== "all" && s.scope !== scopeFilter) return false;
      if (!q) return true;
      return [s.slug, s.name, s.description, s.category ?? "", ...s.tags].join(" ").toLowerCase().includes(q);
    });
  }, [skills, query, scopeFilter]);

  const inspectSkill = async (slug: string) => {
    try {
      const detail = await api.getSkillDetail(slug, profileSlug);
      setInspectedSkill(detail);
    } catch (e) {
      setLoadError(e instanceof Error ? e.message : `Couldn't read SKILL.md for /${slug}. Try again.`);
    }
  };

  const saveMemory = async () => {
    if (!editingMemory) return;
    setMemoryStatus(null);
    try {
      await api.saveAgentMemory(profileSlug, editingMemory.fileName, editingMemory.content);
      setMemoryStatus(`Saved ${editingMemory.fileName} for ${profileSlug}.`);
      setEditingMemory(null);
      loadAll(profileSlug);
    } catch (err) {
      setMemoryStatus(`We couldn't save that memory file. ${err instanceof Error ? err.message : "Try again."}`);
    }
  };

  return (
    <div className={styles.page}>
      <PageHeader
        title="Capabilities"
        titleAccent="Capabilities"
        subtitle={`Skills, toolsets, persistent memory, and artifacts for ${profileSlug}.`}
        actions={
          <div
            style={{
              display: "flex",
              gap: "8px",
              alignItems: "center",
              flexWrap: "wrap",
              minWidth: 0,
              maxWidth: "100%",
            }}
          >
            {agents.length > 0 && (
              <Dropdown
                aria-label="Choose agent profile"
                selectedOptions={[profileSlug]}
                value={agents.find((a) => a.slug === profileSlug)?.displayName ?? profileSlug}
                onOptionSelect={(_ev, data) => {
                  if (typeof data.optionValue === "string") {
                    setProfileSlug(data.optionValue);
                    setQuery("");
                    setScopeFilter("all");
                  }
                }}
                style={{ flex: "0 1 200px", minWidth: 0, maxWidth: "280px", minHeight: "44px" }}
              >
                {agents.map((a) => (
                  <Option key={a.slug} value={a.slug} text={a.displayName}>
                    {a.displayName}
                  </Option>
                ))}
              </Dropdown>
            )}
            {tab === "skills" && loaded && skills.length > 0 && (
              <Input
                className={styles.search}
                contentBefore={<SearchRegular />}
                placeholder="Search skills..."
                aria-label="Search skills"
                value={query}
                onChange={(_ev, d) => setQuery(d.value)}
              />
            )}
          </div>
        }
      />

      {loadError && (
        <div role="alert" className={styles.banner}>
          <div className={styles.bannerRow}>
            <Text size={300} style={{ color: tokens.colorPaletteRedForeground1 }}>
              We couldn't load capabilities.
            </Text>
            <Button
              size="small"
              appearance="secondary"
              className={styles.actionBtn}
              onClick={() => loadAll(profileSlug)}
            >
              Retry
            </Button>
          </div>
          <details>
            <summary className={styles.detailsSummary}>Details</summary>
            <Caption1 className={styles.subtle}>{loadError}</Caption1>
          </details>
        </div>
      )}
      <div className={styles.toolbar}>
        <div className={styles.tabsScroll}>
          <TabList
            size="small"
            selectedValue={tab}
            onTabSelect={(_ev, d) => setTab(d.value as "skills" | "toolsets" | "memory" | "artifacts")}
            aria-label="Capabilities sections"
          >
            <Tab id="capabilities-tab-skills" value="skills">
              Skills{loaded ? ` (${skills.length})` : ""}
            </Tab>
            <Tab id="capabilities-tab-toolsets" value="toolsets">
              Toolsets{loaded ? ` (${toolsets.length})` : ""}
            </Tab>
            <Tab id="capabilities-tab-memory" value="memory">
              Memory{loaded ? ` (${memories.length})` : ""}
            </Tab>
            <Tab id="capabilities-tab-artifacts" value="artifacts">
              Artifacts{loaded ? ` (${artifacts.length})` : ""}
            </Tab>
          </TabList>
        </div>

        {tab === "skills" && (
          <div style={{ display: "flex", gap: "6px", alignItems: "center", flexWrap: "wrap", minWidth: 0 }}>
            <Button size="small" appearance="outline" className={styles.actionBtn} onClick={() => setInstallOpen(true)}>
              Install Skill…
            </Button>
            {loaded &&
              skills.length > 0 &&
              (["all", "profile", "global"] as const).map((scope) => (
                <Button
                  key={scope}
                  size="small"
                  className={styles.actionBtn}
                  aria-pressed={scopeFilter === scope}
                  appearance={scopeFilter === scope ? "primary" : "outline"}
                  onClick={() => setScopeFilter(scope)}
                >
                  {scope === "all" ? "All" : scope === "profile" ? "Profile" : "Global"}
                </Button>
              ))}
          </div>
        )}
      </div>

      {!loaded ? (
        <div
          role="status"
          aria-label="Loading capabilities"
          style={{ display: "flex", flexDirection: "column", gap: "8px" }}
        >
          {[0, 1, 2, 3].map((n) => (
            <Skeleton key={`capability-skeleton-${n}`} aria-hidden="true">
              <SkeletonItem style={{ height: "48px", width: "100%" }} />
            </Skeleton>
          ))}
          <Caption1 className={styles.subtle}>Loading capabilities for {profileSlug}…</Caption1>
        </div>
      ) : (
        <div
          role="tabpanel"
          id="capabilities-tabpanel"
          aria-labelledby={`capabilities-tab-${tab}`}
          className={styles.tabPanel}
        >
          {tab === "skills" &&
            (filteredSkills.length === 0 ? (
              skills.length === 0 ? (
                <EmptyState
                  icon={<AppsRegular />}
                  title="No skills installed yet"
                  description={`This profile doesn't have any Hermes skills yet. Install one to give ${profileSlug} new instructions it can follow in chat.`}
                  action={
                    <Button
                      appearance="secondary"
                      size="small"
                      className={styles.actionBtn}
                      onClick={() => setInstallOpen(true)}
                    >
                      Install a skill…
                    </Button>
                  }
                />
              ) : (
                <EmptyState
                  icon={<AppsRegular />}
                  title="No skills match"
                  description="No installed skills match your search and scope filter. Try a different search, or show all skills again."
                  action={
                    <Button
                      appearance="secondary"
                      size="small"
                      className={styles.actionBtn}
                      onClick={() => {
                        setQuery("");
                        setScopeFilter("all");
                      }}
                    >
                      Reset search
                    </Button>
                  }
                />
              )
            ) : (
              <div className={styles.list}>
                {filteredSkills.map((skill, index) => (
                  <div
                    key={`${skill.scope}-${skill.slug}`}
                    className={`${styles.row} ${styles.mountIn} ${mountStagger[index % 4]}`}
                  >
                    <div style={{ display: "flex", flexDirection: "column", gap: "2px", minWidth: 0 }}>
                      <div style={{ display: "flex", alignItems: "center", gap: "8px", flexWrap: "wrap", minWidth: 0 }}>
                        <Text weight="semibold" size={300} style={{ overflowWrap: "anywhere" }}>
                          /{skill.slug}
                        </Text>
                        <Badge appearance="tint" color={skill.scope === "profile" ? "brand" : "subtle"} size="small">
                          {skill.scope}
                        </Badge>
                      </div>
                      {skill.category && <Caption1 className={styles.subtle}>{skill.category}</Caption1>}
                    </div>
                    <Caption1 className={styles.subtle} style={{ minWidth: 0, overflowWrap: "anywhere" }}>
                      {skill.description || skill.name}
                    </Caption1>
                    <div style={{ display: "flex", gap: "6px", justifyContent: "flex-end", flexWrap: "wrap" }}>
                      <Button
                        size="small"
                        appearance="subtle"
                        className={styles.actionBtn}
                        icon={<DocumentTextRegular />}
                        aria-label={`Read SKILL.md for /${skill.slug}`}
                        onClick={() => void inspectSkill(skill.slug)}
                      >
                        SKILL.md
                      </Button>
                      <Button
                        size="small"
                        appearance="secondary"
                        className={styles.actionBtn}
                        icon={<ChatRegular />}
                        aria-label={`Use in chat: skill /${skill.slug}`}
                        onClick={() => onUseSkillInChat(skill.slug)}
                      >
                        Use in chat
                      </Button>
                    </div>
                  </div>
                ))}
              </div>
            ))}

          {tab === "toolsets" &&
            (toolsets.length === 0 ? (
              <EmptyState
                icon={<AppsRegular />}
                title="No toolsets reported"
                description={`Hermes didn't report any toolsets for ${profileSlug}. Toolsets appear here once this profile has web or local tools enabled. Enable them in the profile config, then reload.`}
                action={
                  <Button
                    appearance="secondary"
                    size="small"
                    className={styles.actionBtn}
                    onClick={() => loadAll(profileSlug)}
                  >
                    Reload
                  </Button>
                }
              />
            ) : (
              <div className={styles.list}>
                {toolsets.map((ts, index) => (
                  <div key={ts.name} className={`${styles.row} ${styles.mountIn} ${mountStagger[index % 4]}`}>
                    <div style={{ display: "flex", alignItems: "center", gap: "8px", flexWrap: "wrap", minWidth: 0 }}>
                      <Text weight="semibold" size={300} style={{ overflowWrap: "anywhere" }}>
                        {ts.label || ts.name}
                      </Text>
                      <Badge appearance="tint" color={ts.enabled ? "success" : "subtle"} size="small">
                        {ts.enabled ? "Enabled" : "Disabled"}
                      </Badge>
                    </div>
                    <div style={{ display: "flex", flexDirection: "column", gap: "4px", minWidth: 0 }}>
                      <Caption1 className={styles.subtle}>{ts.description}</Caption1>
                      <div style={{ display: "flex", gap: "4px", flexWrap: "wrap" }}>
                        {ts.tools.slice(0, 6).map((tool) => (
                          <Badge key={tool} appearance="outline" size="small">
                            {tool}
                          </Badge>
                        ))}
                        {ts.tools.length > 6 && (
                          <Caption1 className={`${styles.subtle} ${styles.nums}`}>+{ts.tools.length - 6} more</Caption1>
                        )}
                      </div>
                    </div>
                    <Caption1 className={`${styles.subtle} ${styles.nums}`}>{ts.tools.length} tools</Caption1>
                  </div>
                ))}
              </div>
            ))}

          {tab === "memory" && (
            <div style={{ display: "flex", flexDirection: "column", gap: "14px" }}>
              <div style={{ display: "flex", gap: "8px", alignItems: "center", flexWrap: "wrap" }}>
                <Button
                  size="small"
                  appearance="secondary"
                  className={styles.actionBtn}
                  onClick={() => {
                    const existing = memories.find((m) => m.scope === "profile" && m.name === "MEMORY.md");
                    setEditingMemory({ fileName: "MEMORY.md", content: existing?.content ?? "" });
                  }}
                >
                  Edit MEMORY.md
                </Button>
                <Button
                  size="small"
                  appearance="secondary"
                  className={styles.actionBtn}
                  onClick={() => {
                    const existing = memories.find((m) => m.scope === "profile" && m.name === "USER.md");
                    setEditingMemory({ fileName: "USER.md", content: existing?.content ?? "" });
                  }}
                >
                  Edit USER.md
                </Button>
                {memoryStatus &&
                  (() => {
                    const isMemoryError = memoryStatus.startsWith("We couldn't");
                    return (
                      <Caption1
                        className={styles.subtle}
                        role={isMemoryError ? "alert" : "status"}
                        style={isMemoryError ? { color: tokens.colorPaletteRedForeground1 } : undefined}
                      >
                        {memoryStatus}
                      </Caption1>
                    );
                  })()}
              </div>

              {editingMemory && (
                <div className={styles.memoryEditor}>
                  <Text weight="semibold" size={300}>
                    Editing {profileSlug}/memories/{editingMemory.fileName}
                  </Text>
                  <Caption1 className={styles.subtle}>Saved changes apply to new runs for this profile.</Caption1>
                  <Textarea
                    aria-label={`Edit ${editingMemory.fileName} content`}
                    rows={10}
                    value={editingMemory.content}
                    onChange={(_ev, d) => setEditingMemory({ ...editingMemory, content: d.value })}
                  />
                  <div style={{ display: "flex", gap: "8px", justifyContent: "flex-end", flexWrap: "wrap" }}>
                    <Button
                      size="small"
                      appearance="subtle"
                      className={styles.actionBtn}
                      onClick={() => setEditingMemory(null)}
                    >
                      Cancel
                    </Button>
                    <Button
                      size="small"
                      appearance="primary"
                      className={styles.actionBtn}
                      icon={<SaveRegular />}
                      onClick={() => void saveMemory()}
                    >
                      Save memory
                    </Button>
                  </div>
                </div>
              )}

              {memories.length === 0 ? (
                <EmptyState
                  icon={<BrainCircuitRegular />}
                  title="No memory files yet"
                  description={`No MEMORY.md or USER.md files exist yet for ${profileSlug}. Choose Edit above to create one. Start with what this agent should always remember.`}
                />
              ) : (
                <div className={styles.list}>
                  {memories.map((mem) => (
                    <div key={`${mem.scope}-${mem.name}`} className={styles.row}>
                      <div style={{ display: "flex", alignItems: "center", gap: "8px", flexWrap: "wrap", minWidth: 0 }}>
                        <Text weight="semibold" size={300} style={{ overflowWrap: "anywhere" }}>
                          {mem.name}
                        </Text>
                        <Badge appearance="tint" color={mem.scope === "profile" ? "brand" : "subtle"} size="small">
                          {mem.scope}
                        </Badge>
                      </div>
                      <Caption1
                        className={styles.subtle}
                        truncate
                        wrap={false}
                        style={{ minWidth: 0 }}
                        title={mem.content || undefined}
                      >
                        {mem.content.slice(0, 140) || "(empty)"}
                      </Caption1>
                      <Caption1 className={`${styles.subtle} ${styles.nums}`}>
                        {mem.sizeBytes.toLocaleString()} bytes
                      </Caption1>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {tab === "artifacts" &&
            (artifacts.length === 0 ? (
              <EmptyState
                icon={<FolderRegular />}
                title="No artifacts yet"
                description="Generated Hermes artifacts in ~/.hermes/artifacts/ or profile artifact folders will appear here once an agent creates a file."
              />
            ) : (
              <div className={styles.list}>
                {artifacts.map((art) => (
                  <div key={art.id} className={styles.row}>
                    <div style={{ display: "flex", alignItems: "center", gap: "8px", flexWrap: "wrap", minWidth: 0 }}>
                      <Text weight="semibold" size={300} style={{ overflowWrap: "anywhere" }}>
                        {art.name}
                      </Text>
                      <Badge appearance="tint" size="small">
                        {art.scope}
                      </Badge>
                    </div>
                    <Caption1
                      className={`${styles.subtle} ${styles.nums}`}
                      style={{ minWidth: 0, overflowWrap: "anywhere" }}
                    >
                      {art.sizeBytes.toLocaleString()} bytes · Updated {new Date(art.updatedAt).toLocaleString()}
                    </Caption1>
                    <div style={{ display: "flex", justifyContent: "flex-end" }}>
                      <Button
                        size="small"
                        appearance="secondary"
                        className={styles.actionBtn}
                        disabled={!art.previewable}
                        title={!art.previewable ? "Preview unavailable for this file type" : undefined}
                        aria-label={`Preview ${art.name}`}
                        onClick={() => {
                          const gen = loadGenRef.current;
                          void api
                            .getArtifactContent(art.id)
                            .then((res) => {
                              if (gen === loadGenRef.current) {
                                setPreviewArtifact({ name: res.name, content: res.content });
                              }
                            })
                            .catch((e) => {
                              if (gen === loadGenRef.current) {
                                setLoadError(e instanceof Error ? e.message : "Could not load the artifact preview.");
                              }
                            });
                        }}
                      >
                        Preview
                      </Button>
                    </div>
                  </div>
                ))}
              </div>
            ))}
        </div>
      )}

      <Dialog
        open={Boolean(inspectedSkill)}
        onOpenChange={(_ev, d) => {
          if (!d.open) setInspectedSkill(null);
        }}
      >
        <DialogSurface style={{ maxWidth: "740px", width: "92vw" }}>
          <DialogBody>
            <DialogTitle style={{ overflowWrap: "anywhere" }}>
              /{inspectedSkill?.slug}{" "}
              {inspectedSkill && (
                <Badge appearance="tint" size="small" style={{ marginLeft: "8px" }}>
                  {inspectedSkill.scope}
                </Badge>
              )}
            </DialogTitle>
            <DialogContent>
              {/* biome-ignore lint/a11y/noNoninteractiveTabindex: scrollable skill content must be keyboard-focusable to scroll */}
              <section className={styles.pre} tabIndex={0} aria-label="Skill content">
                {inspectedSkill?.content}
              </section>
            </DialogContent>
            <DialogActions>
              <Button appearance="secondary" className={styles.actionBtn} onClick={() => setInspectedSkill(null)}>
                Close
              </Button>
              {inspectedSkill && (
                <Button
                  appearance="primary"
                  className={styles.actionBtn}
                  icon={<ChatRegular />}
                  aria-label={`Use in chat: skill /${inspectedSkill.slug}`}
                  onClick={() => {
                    const slug = inspectedSkill.slug;
                    setInspectedSkill(null);
                    onUseSkillInChat(slug);
                  }}
                >
                  Use in chat
                </Button>
              )}
            </DialogActions>
          </DialogBody>
        </DialogSurface>
      </Dialog>

      <Dialog open={installOpen} onOpenChange={(_ev, d) => !d.open && setInstallOpen(false)}>
        <DialogSurface style={{ maxWidth: "520px", width: "92vw" }}>
          <DialogBody>
            <DialogTitle>Install Hermes Skill</DialogTitle>
            <DialogContent style={{ display: "flex", flexDirection: "column", gap: "10px" }}>
              <Caption1 className={styles.subtle}>
                Installing a skill gives its instructions influence over your agents. Only install identifiers you trust
                (registry path like `openai/skills/skill-creator` or an https SKILL.md URL). Blocked-scan skills remain
                blocked, since Hermes 365 never passes --force.
              </Caption1>
              <Input
                className={styles.dialogInput}
                aria-label="Skill identifier"
                placeholder="Skill identifier or SKILL.md URL"
                value={installId}
                onChange={(_ev, d) => setInstallId(d.value)}
              />
              <Input
                className={styles.dialogInput}
                aria-label="Install category (optional)"
                placeholder="Category folder (optional)"
                value={installCategory}
                onChange={(_ev, d) => setInstallCategory(d.value)}
              />
              {installMsg &&
                (() => {
                  const isInstallError = installMsg.startsWith("We couldn't");
                  return (
                    <Text
                      size={300}
                      role={isInstallError ? "alert" : "status"}
                      style={isInstallError ? { color: tokens.colorPaletteRedForeground1 } : undefined}
                    >
                      {installMsg}
                    </Text>
                  );
                })()}
            </DialogContent>
            <DialogActions>
              <Button appearance="secondary" className={styles.actionBtn} onClick={() => setInstallOpen(false)}>
                Cancel
              </Button>
              <Button
                appearance="primary"
                className={styles.actionBtn}
                disabled={!installId.trim() || installBusy}
                onClick={() => {
                  setInstallBusy(true);
                  setInstallMsg(null);
                  void api
                    .installSkill({
                      identifier: installId.trim(),
                      category: installCategory.trim() || undefined,
                      confirmed: true,
                    })
                    .then(() => {
                      setInstallMsg("Skill installed. Refreshing the list…");
                      setInstallId("");
                      setInstallCategory("");
                      loadAll(profileSlug);
                    })
                    .catch((e) =>
                      setInstallMsg(`We couldn't install that skill. ${e instanceof Error ? e.message : "Try again."}`),
                    )
                    .finally(() => setInstallBusy(false));
                }}
              >
                {installBusy ? "Installing…" : "Install Skill"}
              </Button>
            </DialogActions>
          </DialogBody>
        </DialogSurface>
      </Dialog>

      <Dialog
        open={Boolean(previewArtifact)}
        onOpenChange={(_ev, d) => {
          if (!d.open) setPreviewArtifact(null);
        }}
      >
        <DialogSurface style={{ maxWidth: "760px", width: "92vw" }}>
          <DialogBody>
            <DialogTitle style={{ overflowWrap: "anywhere" }}>{previewArtifact?.name}</DialogTitle>
            <DialogContent>
              {/* biome-ignore lint/a11y/noNoninteractiveTabindex: scrollable artifact content must be keyboard-focusable to scroll */}
              <section className={styles.pre} tabIndex={0} aria-label="Artifact content">
                {previewArtifact?.content}
              </section>
            </DialogContent>
            <DialogActions>
              <Button appearance="secondary" className={styles.actionBtn} onClick={() => setPreviewArtifact(null)}>
                Close
              </Button>
            </DialogActions>
          </DialogBody>
        </DialogSurface>
      </Dialog>

      {(workiqCaps || agentIdStatus) && (
        <section
          aria-label="Microsoft Work IQ and Entra Agent ID Status"
          style={{
            padding: "14px 16px",
            borderRadius: "8px",
            border: "1px solid var(--colorNeutralStroke2)",
            background: "var(--colorNeutralBackground2)",
            display: "flex",
            flexDirection: "column",
            gap: "6px",
          }}
        >
          <Text weight="semibold" size={300}>
            Microsoft 365 Intelligence &amp; Autonomous Identity
          </Text>
          {workiqCaps && (
            <Caption1>
              Work IQ: {workiqCaps.enabled ? "enabled" : "optional (disabled)"} ·{" "}
              {workiqCaps.connected ? `connected (${workiqCaps.tools.length} MCP tools)` : "not connected"} ·{" "}
              provenance: {workiqCaps.provenance}
            </Caption1>
          )}
          {agentIdStatus && (
            <Caption1>
              Entra Agent ID: {agentIdStatus.configured ? `configured (${agentIdStatus.mode})` : "unconfigured"} ·{" "}
              provenance: {agentIdStatus.provenance}
            </Caption1>
          )}
        </section>
      )}
    </div>
  );
}
