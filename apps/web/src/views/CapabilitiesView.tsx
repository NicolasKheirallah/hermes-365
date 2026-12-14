import { useEffect, useMemo, useState } from "react";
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
  Input,
  makeStyles,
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
import type { Hermes365ApiClient, SkillDto, ToolsetDto } from "../api/client.js";

const useStyles = makeStyles({
  page: {
    display: "flex",
    flexDirection: "column",
    gap: "20px",
    padding: "24px 32px 32px",
    maxWidth: "1160px",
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
  list: {
    display: "flex",
    flexDirection: "column",
  },
  row: {
    display: "grid",
    gridTemplateColumns: "minmax(200px, 1fr) minmax(0, 1.8fr) auto",
    alignItems: "center",
    gap: "16px",
    padding: "12px 10px",
    borderBottom: `1px solid ${tokens.colorNeutralStroke2}`,
    borderRadius: tokens.borderRadiusSmall,
    transitionProperty: "background-color",
    transitionDuration: "100ms",
    ":hover": {
      backgroundColor: tokens.colorNeutralBackground1Hover,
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
    padding: "16px",
    borderRadius: tokens.borderRadiusLarge,
    backgroundColor: tokens.colorNeutralBackground2,
  },
  subtle: {
    color: tokens.colorNeutralForeground3,
  },
  pre: {
    whiteSpace: "pre-wrap",
    fontFamily: "SF Mono, Cascadia Code, ui-monospace, monospace",
    fontSize: "12.5px",
    lineHeight: "1.55",
    maxHeight: "60vh",
    overflowY: "auto",
    padding: "14px",
    borderRadius: tokens.borderRadiusMedium,
    backgroundColor: tokens.colorNeutralBackground2,
    border: `1px solid ${tokens.colorNeutralStroke2}`,
  },
});

export interface CapabilitiesViewProps {
  api: Hermes365ApiClient;
  agents: AgentProfile[];
  activeProfileSlug: string;
  onUseSkillInChat: (skillSlug: string) => void;
}

export function CapabilitiesView({
  api,
  agents,
  activeProfileSlug,
  onUseSkillInChat,
}: CapabilitiesViewProps) {
  const styles = useStyles();
  const [profileSlug, setProfileSlug] = useState(activeProfileSlug);
  const [tab, setTab] = useState<"skills" | "toolsets" | "memory" | "artifacts">("skills");
  const [skills, setSkills] = useState<SkillDto[]>([]);
  const [toolsets, setToolsets] = useState<ToolsetDto[]>([]);
  const [memories, setMemories] = useState<
    Array<{ name: string; scope: "profile" | "global"; sizeBytes: number; updatedAt: string; content: string }>
  >([]);
  const [editingMemory, setEditingMemory] = useState<{ fileName: "MEMORY.md" | "USER.md"; content: string } | null>(null);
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

  useEffect(() => {
    setProfileSlug(activeProfileSlug);
  }, [activeProfileSlug]);

  const loadAll = (slug: string) => {
    void api.listSkills(slug).then(setSkills).catch(() => setSkills([]));
    void api.listToolsets(slug).then(setToolsets).catch(() => setToolsets([]));
    void api.listAgentMemory(slug).then(setMemories).catch(() => setMemories([]));
    void api.listArtifacts(slug).then(setArtifacts).catch(() => setArtifacts([]));
  };

  useEffect(() => {
    loadAll(profileSlug);
  }, [api, profileSlug]);

  const filteredSkills = useMemo(() => {
    const q = query.trim().toLowerCase();
    return skills.filter((s) => {
      if (scopeFilter !== "all" && s.scope !== scopeFilter) return false;
      if (!q) return true;
      return [s.slug, s.name, s.description, s.category ?? "", ...s.tags]
        .join(" ")
        .toLowerCase()
        .includes(q);
    });
  }, [skills, query, scopeFilter]);

  const inspectSkill = async (slug: string) => {
    try {
      const detail = await api.getSkillDetail(slug, profileSlug);
      setInspectedSkill(detail);
    } catch {
      // Ignore read failure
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
      setMemoryStatus(err instanceof Error ? err.message : "Failed to save memory file");
    }
  };

  return (
    <div className={styles.page}>
      <PageHeader
        title="Capabilities"
        subtitle={`Skills, toolsets, persistent memory, and artifacts for ${profileSlug}.`}
        actions={
          <div style={{ display: "flex", gap: "8px", alignItems: "center", flexWrap: "wrap" }}>
            {agents.length > 0 && (
              <div style={{ display: "flex", gap: "4px", flexWrap: "wrap" }}>
                {agents.slice(0, 4).map((a) => (
                  <Button
                    key={a.slug}
                    size="small"
                    appearance={profileSlug === a.slug ? "primary" : "subtle"}
                    onClick={() => setProfileSlug(a.slug)}
                  >
                    {a.displayName}
                  </Button>
                ))}
              </div>
            )}
            {tab === "skills" && (
              <Input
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

      <div className={styles.toolbar}>
        <TabList
          size="small"
          selectedValue={tab}
          onTabSelect={(_ev, d) => setTab(d.value as "skills" | "toolsets" | "memory" | "artifacts")}
          aria-label="Capabilities sections"
        >
          <Tab value="skills">Skills ({skills.length})</Tab>
          <Tab value="toolsets">Toolsets ({toolsets.length})</Tab>
          <Tab value="memory">Memory ({memories.length})</Tab>
          <Tab value="artifacts">Artifacts ({artifacts.length})</Tab>
        </TabList>

        {tab === "skills" && (
          <div style={{ display: "flex", gap: "6px" }}>
            {(["all", "profile", "global"] as const).map((scope) => (
              <Button
                key={scope}
                size="small"
                appearance={scopeFilter === scope ? "primary" : "subtle"}
                onClick={() => setScopeFilter(scope)}
              >
                {scope === "all" ? "All" : scope === "profile" ? "Profile" : "Global"}
              </Button>
            ))}
          </div>
        )}
      </div>

      {tab === "skills" &&
        (filteredSkills.length === 0 ? (
          <EmptyState
            icon={<AppsRegular />}
            title="No skills found"
            description="No installed Hermes skills match your current filter."
          />
        ) : (
          <div className={styles.list}>
            {filteredSkills.map((skill) => (
              <div key={`${skill.scope}-${skill.slug}`} className={styles.row}>
                <div style={{ display: "flex", flexDirection: "column", gap: "2px", minWidth: 0 }}>
                  <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
                    <Text weight="semibold" size={300}>
                      /{skill.slug}
                    </Text>
                    <Badge appearance="tint" color={skill.scope === "profile" ? "brand" : "subtle"} size="small">
                      {skill.scope}
                    </Badge>
                  </div>
                  {skill.category && <Caption1 className={styles.subtle}>{skill.category}</Caption1>}
                </div>
                <Caption1 className={styles.subtle}>{skill.description || skill.name}</Caption1>
                <div style={{ display: "flex", gap: "6px", justifyContent: "flex-end" }}>
                  <Button
                    size="small"
                    appearance="subtle"
                    icon={<DocumentTextRegular />}
                    onClick={() => void inspectSkill(skill.slug)}
                  >
                    SKILL.md
                  </Button>
                  <Button
                    size="small"
                    appearance="secondary"
                    icon={<ChatRegular />}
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
            description="Hermes did not report any toolsets for this profile."
          />
        ) : (
          <div className={styles.list}>
            {toolsets.map((ts) => (
              <div key={ts.name} className={styles.row}>
                <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
                  <Text weight="semibold" size={300}>
                    {ts.label || ts.name}
                  </Text>
                  <Badge appearance="tint" color={ts.enabled ? "success" : "subtle"} size="small">
                    {ts.enabled ? "Enabled" : "Disabled"}
                  </Badge>
                </div>
                <div style={{ display: "flex", flexDirection: "column", gap: "4px" }}>
                  <Caption1 className={styles.subtle}>{ts.description}</Caption1>
                  <div style={{ display: "flex", gap: "4px", flexWrap: "wrap" }}>
                    {ts.tools.slice(0, 6).map((tool) => (
                      <Badge key={tool} appearance="outline" size="small">
                        {tool}
                      </Badge>
                    ))}
                    {ts.tools.length > 6 && (
                      <Caption1 className={styles.subtle}>+{ts.tools.length - 6} more</Caption1>
                    )}
                  </div>
                </div>
                <Caption1 className={styles.subtle}>{ts.tools.length} tools</Caption1>
              </div>
            ))}
          </div>
        ))}

      {tab === "memory" && (
        <div style={{ display: "flex", flexDirection: "column", gap: "14px" }}>
          <div style={{ display: "flex", gap: "8px", alignItems: "center" }}>
            <Button
              size="small"
              appearance="secondary"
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
              onClick={() => {
                const existing = memories.find((m) => m.scope === "profile" && m.name === "USER.md");
                setEditingMemory({ fileName: "USER.md", content: existing?.content ?? "" });
              }}
            >
              Edit USER.md
            </Button>
            {memoryStatus && <Caption1 className={styles.subtle}>{memoryStatus}</Caption1>}
          </div>

          {editingMemory && (
            <div className={styles.memoryEditor}>
              <Text weight="semibold" size={300}>
                Editing {profileSlug}/memories/{editingMemory.fileName}
              </Text>
              <Textarea
                rows={10}
                value={editingMemory.content}
                onChange={(_ev, d) => setEditingMemory({ ...editingMemory, content: d.value })}
              />
              <div style={{ display: "flex", gap: "8px", justifyContent: "flex-end" }}>
                <Button size="small" appearance="subtle" onClick={() => setEditingMemory(null)}>
                  Cancel
                </Button>
                <Button size="small" appearance="primary" icon={<SaveRegular />} onClick={() => void saveMemory()}>
                  Save memory
                </Button>
              </div>
            </div>
          )}

          {memories.length === 0 ? (
            <EmptyState
              icon={<BrainCircuitRegular />}
              title="No memory files yet"
              description={`No MEMORY.md or USER.md files exist yet for ${profileSlug}. Use Edit above to create one.`}
            />
          ) : (
            <div className={styles.list}>
              {memories.map((mem) => (
                <div key={`${mem.scope}-${mem.name}`} className={styles.row}>
                  <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
                    <Text weight="semibold" size={300}>
                      {mem.name}
                    </Text>
                    <Badge appearance="tint" color={mem.scope === "profile" ? "brand" : "subtle"} size="small">
                      {mem.scope}
                    </Badge>
                  </div>
                  <Caption1 className={styles.subtle} truncate wrap={false}>
                    {mem.content.slice(0, 140) || "(empty)"}
                  </Caption1>
                  <Caption1 className={styles.subtle}>{mem.sizeBytes} bytes</Caption1>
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
            title="No artifacts found"
            description="Generated Hermes artifacts in ~/.hermes/artifacts/ or profile artifact folders will appear here."
          />
        ) : (
          <div className={styles.list}>
            {artifacts.map((art) => (
              <div key={art.id} className={styles.row}>
                <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
                  <Text weight="semibold" size={300}>
                    {art.name}
                  </Text>
                  <Badge appearance="tint" size="small">
                    {art.scope}
                  </Badge>
                </div>
                <Caption1 className={styles.subtle}>
                  {art.sizeBytes} bytes · Updated {new Date(art.updatedAt).toLocaleString()}
                </Caption1>
                <div style={{ display: "flex", justifyContent: "flex-end" }}>
                  <Button
                    size="small"
                    appearance="secondary"
                    disabled={!art.previewable}
                    onClick={() =>
                      void api
                        .getArtifactContent(art.id)
                        .then((res) => setPreviewArtifact({ name: res.name, content: res.content }))
                        .catch(() => undefined)
                    }
                  >
                    Preview
                  </Button>
                </div>
              </div>
            ))}
          </div>
        ))}

      <Dialog
        open={Boolean(inspectedSkill)}
        onOpenChange={(_ev, d) => {
          if (!d.open) setInspectedSkill(null);
        }}
      >
        <DialogSurface style={{ maxWidth: "740px", width: "92vw" }}>
          <DialogBody>
            <DialogTitle>
              /{inspectedSkill?.slug}{" "}
              {inspectedSkill && (
                <Badge appearance="tint" size="small" style={{ marginLeft: "8px" }}>
                  {inspectedSkill.scope}
                </Badge>
              )}
            </DialogTitle>
            <DialogContent>
              <pre className={styles.pre}>{inspectedSkill?.content}</pre>
            </DialogContent>
            <DialogActions>
              <Button appearance="secondary" onClick={() => setInspectedSkill(null)}>
                Close
              </Button>
              {inspectedSkill && (
                <Button
                  appearance="primary"
                  icon={<ChatRegular />}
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

      <Dialog
        open={Boolean(previewArtifact)}
        onOpenChange={(_ev, d) => {
          if (!d.open) setPreviewArtifact(null);
        }}
      >
        <DialogSurface style={{ maxWidth: "760px", width: "92vw" }}>
          <DialogBody>
            <DialogTitle>{previewArtifact?.name}</DialogTitle>
            <DialogContent>
              <pre className={styles.pre}>{previewArtifact?.content}</pre>
            </DialogContent>
            <DialogActions>
              <Button appearance="secondary" onClick={() => setPreviewArtifact(null)}>
                Close
              </Button>
            </DialogActions>
          </DialogBody>
        </DialogSurface>
      </Dialog>
    </div>
  );
}
