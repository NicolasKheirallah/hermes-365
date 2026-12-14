import { useEffect, useMemo, useState } from "react";
import {
  Badge,
  Body1,
  Button,
  Caption1,
  makeStyles,
  mergeClasses,
  shorthands,
  Spinner,
  Subtitle2,
  Text,
  Title3,
  tokens,
} from "@fluentui/react-components";
import {
  AppsRegular,
  ArrowRightRegular,
  ChatRegular,
  FolderRegular,
  SendRegular,
  ShieldCheckmarkRegular,
} from "@fluentui/react-icons";
import type { AgentProfile, ApprovalRequest, HealthDetailed, ProjectContext } from "@hermes365/contracts";
import { AgentIdentityChip } from "@hermes365/ui";
import type { AuditEventDto, Hermes365ApiClient, SkillDto } from "../api/client.js";

const useStyles = makeStyles({
  page: {
    display: "flex",
    flexDirection: "column",
    gap: "24px",
    padding: "28px 36px 36px",
    maxWidth: "1160px",
    margin: "0 auto",
  },
  heroSection: {
    display: "flex",
    flexDirection: "column",
    gap: "12px",
  },
  titleRow: {
    display: "flex",
    alignItems: "baseline",
    justifyContent: "space-between",
    gap: "12px",
    flexWrap: "wrap",
  },
  promptWrap: {
    position: "relative",
  },
  promptCard: {
    display: "flex",
    alignItems: "center",
    gap: "10px",
    padding: "8px 10px 8px 16px",
    borderRadius: tokens.borderRadiusXLarge,
    backgroundColor: tokens.colorNeutralBackground2,
    border: `1px solid ${tokens.colorNeutralStroke1}`,
    boxShadow: tokens.shadow4,
    transitionProperty: "border-color, box-shadow, background-color",
    transitionDuration: "140ms",
    ":focus-within": {
      ...shorthands.borderColor(tokens.colorBrandStroke1),
      boxShadow: tokens.shadow8,
      backgroundColor: tokens.colorNeutralBackground1,
    },
  },
  promptInput: {
    flex: 1,
    border: "none",
    outline: "none",
    backgroundColor: "transparent",
    color: tokens.colorNeutralForeground1,
    fontFamily: tokens.fontFamilyBase,
    fontSize: tokens.fontSizeBase300,
    lineHeight: tokens.lineHeightBase300,
    padding: "6px 0",
    "::placeholder": {
      color: tokens.colorNeutralForeground3,
    },
  },
  skillMenu: {
    position: "absolute",
    left: 0,
    right: 0,
    top: "100%",
    marginTop: "6px",
    maxHeight: "260px",
    overflowY: "auto",
    backgroundColor: tokens.colorNeutralBackground1,
    border: `1px solid ${tokens.colorNeutralStroke1}`,
    borderRadius: tokens.borderRadiusLarge,
    boxShadow: tokens.shadow16,
    padding: "6px",
    display: "flex",
    flexDirection: "column",
    gap: "2px",
    zIndex: 30,
  },
  skillOption: {
    display: "flex",
    alignItems: "center",
    justifyContent: "space-between",
    gap: "12px",
    width: "100%",
    textAlign: "left",
    padding: "7px 10px",
    borderRadius: tokens.borderRadiusMedium,
    border: "none",
    backgroundColor: "transparent",
    color: tokens.colorNeutralForeground1,
    cursor: "pointer",
  },
  skillOptionActive: {
    backgroundColor: tokens.colorNeutralBackground1Hover,
  },
  quickPrompts: {
    display: "flex",
    gap: "8px",
    flexWrap: "wrap",
  },
  quickChip: {
    padding: "6px 14px",
    borderRadius: tokens.borderRadiusCircular,
    border: `1px solid ${tokens.colorNeutralStroke2}`,
    backgroundColor: tokens.colorNeutralBackground2,
    color: tokens.colorNeutralForeground2,
    fontFamily: tokens.fontFamilyBase,
    fontSize: tokens.fontSizeBase200,
    cursor: "pointer",
    transitionProperty: "background-color, color, border-color",
    transitionDuration: "120ms",
    ":hover": {
      backgroundColor: tokens.colorNeutralBackground1Hover,
      color: tokens.colorNeutralForeground1,
      ...shorthands.borderColor(tokens.colorNeutralStroke1Hover),
    },
    ":focus-visible": {
      outlineStyle: "solid",
      outlineWidth: "2px",
      outlineColor: tokens.colorStrokeFocus2,
    },
  },
  telemetryStrip: {
    display: "flex",
    alignItems: "center",
    flexWrap: "wrap",
    gap: "24px",
    padding: "10px 16px",
    borderRadius: tokens.borderRadiusLarge,
    backgroundColor: tokens.colorNeutralBackground2,
    fontVariantNumeric: "tabular-nums",
  },
  telemetryItem: {
    display: "flex",
    alignItems: "baseline",
    gap: "6px",
  },
  telemetryValue: {
    fontWeight: tokens.fontWeightSemibold,
    color: tokens.colorNeutralForeground1,
    fontSize: tokens.fontSizeBase300,
  },
  columns: {
    display: "grid",
    gridTemplateColumns: "minmax(0, 1.55fr) minmax(280px, 1fr)",
    gap: "32px",
    alignItems: "start",
    "@media (max-width: 860px)": {
      gridTemplateColumns: "1fr",
    },
  },
  col: {
    display: "flex",
    flexDirection: "column",
    gap: "24px",
    minWidth: 0,
  },
  section: {
    display: "flex",
    flexDirection: "column",
    gap: "8px",
  },
  sectionHeader: {
    display: "flex",
    alignItems: "center",
    justifyContent: "space-between",
    gap: "8px",
  },
  list: {
    display: "flex",
    flexDirection: "column",
  },
  row: {
    display: "flex",
    alignItems: "center",
    justifyContent: "space-between",
    gap: "12px",
    padding: "10px 8px",
    borderBottom: `1px solid ${tokens.colorNeutralStroke2}`,
  },
  clickableRow: {
    display: "flex",
    alignItems: "center",
    justifyContent: "space-between",
    gap: "12px",
    width: "100%",
    padding: "10px 8px",
    border: "none",
    borderBottom: `1px solid ${tokens.colorNeutralStroke2}`,
    backgroundColor: "transparent",
    color: tokens.colorNeutralForeground1,
    cursor: "pointer",
    textAlign: "left",
    borderRadius: tokens.borderRadiusSmall,
    transitionProperty: "background-color",
    transitionDuration: "100ms",
    ":hover": {
      backgroundColor: tokens.colorNeutralBackground1Hover,
    },
    ":focus-visible": {
      outlineStyle: "solid",
      outlineWidth: "2px",
      outlineColor: tokens.colorStrokeFocus2,
      outlineOffset: "-2px",
    },
  },
  surfacePanel: {
    padding: "16px",
    borderRadius: tokens.borderRadiusLarge,
    backgroundColor: tokens.colorNeutralBackground2,
    display: "flex",
    flexDirection: "column",
    gap: "12px",
  },
  subtle: {
    color: tokens.colorNeutralForeground3,
  },
  mono: {
    fontFamily: "SF Mono, Cascadia Code, ui-monospace, monospace",
    fontSize: "12px",
    fontVariantNumeric: "tabular-nums",
  },
});

const QUICK_DIRECTIVES = [
  "Review active projects and flag blockers",
  "Summarize pending decisions across the workspace",
  "Prepare an executive status brief",
];

export interface HomeViewProps {
  health: HealthDetailed | null;
  agents: AgentProfile[];
  projects: ProjectContext[];
  approvals: ApprovalRequest[];
  auditEvents: AuditEventDto[];
  api: Hermes365ApiClient;
  onOpenAgent: (slug: string) => void;
  onQuickPromptChief: (promptText: string) => void;
  onNavigate: (view: "chief" | "projects" | "agents" | "approvals" | "diagnostics") => void;
}

export function HomeView({
  health,
  agents,
  projects,
  approvals,
  auditEvents,
  api,
  onOpenAgent,
  onQuickPromptChief,
  onNavigate,
}: HomeViewProps) {
  const styles = useStyles();
  const [directive, setDirective] = useState("");
  const [skills, setSkills] = useState<SkillDto[]>([]);
  const [skillMenuDismissed, setSkillMenuDismissed] = useState(false);
  const [activeSkillIndex, setActiveSkillIndex] = useState(0);

  const chief = agents.find((a) => a.isChiefOfStaff) ?? agents[0];
  const specialists = agents.filter((a) => a.slug !== chief?.slug).slice(0, 6);

  useEffect(() => {
    if (!health) return;
    void api
      .listSkills(chief?.slug ?? "chief-of-staff")
      .then(setSkills)
      .catch(() => undefined);
  }, [api, health, chief?.slug]);

  const slashToken = useMemo(() => {
    if (skillMenuDismissed) return null;
    const m = /(?:^|\s)\/([a-zA-Z0-9._-]*)$/.exec(directive);
    return m ? (m[1] ?? "").toLowerCase() : null;
  }, [directive, skillMenuDismissed]);

  const matchingSkills = useMemo(() => {
    if (slashToken === null) return null;
    return skills
      .filter(
        (s) =>
          !slashToken ||
          s.slug.toLowerCase().includes(slashToken) ||
          s.name.toLowerCase().includes(slashToken) ||
          s.description.toLowerCase().includes(slashToken)
      )
      .slice(0, 8);
  }, [slashToken, skills]);

  useEffect(() => {
    setActiveSkillIndex(0);
  }, [directive]);

  const insertSkill = (skill: SkillDto) => {
    setDirective((prev) => prev.replace(/(?:^|\s)\/[a-zA-Z0-9._-]*$/, (match) =>
      match.startsWith(" ") ? ` /${skill.slug} ` : `/${skill.slug} `
    ));
    setSkillMenuDismissed(true);
  };

  const submitDirective = () => {
    const trimmed = directive.trim();
    if (!trimmed) {
      onNavigate("chief");
      return;
    }
    setDirective("");
    onQuickPromptChief(trimmed);
  };

  return (
    <div className={styles.page}>
      <section className={styles.heroSection} aria-label="Brief Chief of Staff">
        <div className={styles.titleRow}>
          <Title3 as="h1" style={{ letterSpacing: "-0.015em" }}>
            What should your agents work on?
          </Title3>
          {health ? (
            <Caption1 className={styles.subtle}>
              Hermes {health.hermes.hermesVersion ?? "local"} ·{" "}
              {health.tunnel.connected ? "Teams connected" : "Local loopback"}
            </Caption1>
          ) : (
            <div style={{ display: "flex", alignItems: "center", gap: "6px" }}>
              <Spinner size="tiny" />
              <Caption1 className={styles.subtle}>Connecting to local Hermes...</Caption1>
            </div>
          )}
        </div>

        <div className={styles.promptWrap}>
          <div className={styles.promptCard}>
            <ChatRegular style={{ color: tokens.colorBrandForeground1, flexShrink: 0 }} aria-hidden="true" />
            <input
              type="text"
              className={styles.promptInput}
              placeholder={`Ask ${chief?.displayName ?? "Chief of Staff"} to start a project, delegate work, or type / for skills...`}
              aria-label="Ask Chief of Staff"
              value={directive}
              onChange={(e) => {
                setDirective(e.target.value);
                setSkillMenuDismissed(false);
                if (e.target.value.includes("/") && skills.length === 0) {
                  void api.listSkills(chief?.slug ?? "chief-of-staff").then(setSkills).catch(() => undefined);
                }
              }}
              onKeyDown={(e) => {
                if (matchingSkills && matchingSkills.length > 0) {
                  if (e.key === "ArrowDown") {
                    e.preventDefault();
                    setActiveSkillIndex((i) => (i + 1) % matchingSkills.length);
                    return;
                  }
                  if (e.key === "ArrowUp") {
                    e.preventDefault();
                    setActiveSkillIndex((i) => (i - 1 + matchingSkills.length) % matchingSkills.length);
                    return;
                  }
                  if (e.key === "Tab" || e.key === "Enter") {
                    e.preventDefault();
                    const chosen = matchingSkills[activeSkillIndex] ?? matchingSkills[0];
                    if (chosen) insertSkill(chosen);
                    return;
                  }
                  if (e.key === "Escape") {
                    e.preventDefault();
                    setSkillMenuDismissed(true);
                    return;
                  }
                }
                if (e.key === "Enter") {
                  e.preventDefault();
                  submitDirective();
                }
              }}
            />
            <Button
              size="small"
              appearance="subtle"
              icon={<AppsRegular />}
              onClick={() => {
                setDirective((prev) => (prev.endsWith("/") ? prev : `${prev ? prev + " " : ""}/`));
                setSkillMenuDismissed(false);
                if (skills.length === 0) {
                  void api.listSkills(chief?.slug ?? "chief-of-staff").then(setSkills).catch(() => undefined);
                }
              }}
            >
              Skills{skills.length > 0 ? ` (${skills.length})` : ""}
            </Button>
            <Button
              appearance="primary"
              size="small"
              icon={<SendRegular />}
              onClick={submitDirective}
            >
              Brief
            </Button>
          </div>

          {matchingSkills !== null && (
            <div className={styles.skillMenu} role="listbox" aria-label="Hermes skills">
              <div style={{ padding: "2px 8px 4px", display: "flex", justifyContent: "space-between" }}>
                <Caption1 className={styles.subtle}>Hermes skills (Tab or Enter to insert)</Caption1>
                <Caption1 className={styles.subtle}>{matchingSkills.length} shown</Caption1>
              </div>
              {matchingSkills.length === 0 ? (
                <Caption1 className={styles.subtle} style={{ padding: "8px" }}>
                  {skills.length === 0 ? "Loading skills..." : "No matching skills."}
                </Caption1>
              ) : (
                matchingSkills.map((skill, idx) => (
                  <button
                    key={`${skill.scope}-${skill.slug}`}
                    type="button"
                    role="option"
                    aria-selected={idx === activeSkillIndex}
                    className={mergeClasses(
                      styles.skillOption,
                      idx === activeSkillIndex && styles.skillOptionActive
                    )}
                    onMouseEnter={() => setActiveSkillIndex(idx)}
                    onMouseDown={(e) => {
                      e.preventDefault();
                      insertSkill(skill);
                    }}
                  >
                    <div style={{ display: "flex", flexDirection: "column", minWidth: 0 }}>
                      <Text weight="semibold" size={200}>
                        /{skill.slug}
                      </Text>
                      <Caption1 className={styles.subtle} truncate wrap={false}>
                        {skill.description || skill.name}
                      </Caption1>
                    </div>
                    <Badge appearance="tint" size="small">
                      {skill.scope}
                    </Badge>
                  </button>
                ))
              )}
            </div>
          )}
        </div>

        <div className={styles.quickPrompts}>
          {QUICK_DIRECTIVES.map((item) => (
            <button
              key={item}
              type="button"
              className={styles.quickChip}
              onClick={() => onQuickPromptChief(item)}
            >
              {item}
            </button>
          ))}
        </div>
      </section>

      <div className={styles.telemetryStrip} aria-label="Live workspace status">
        {!health ? (
          <Caption1 className={styles.subtle}>
            Waiting for local Hermes 365 service...
          </Caption1>
        ) : (
          <>
            <div className={styles.telemetryItem}>
              <span className={styles.telemetryValue}>
                {health.discoveredAgentsCount.value ?? agents.length}
              </span>
              <Caption1 className={styles.subtle}>agents</Caption1>
            </div>
            <div className={styles.telemetryItem}>
              <span className={styles.telemetryValue}>{projects.length}</span>
              <Caption1 className={styles.subtle}>projects</Caption1>
            </div>
            <div className={styles.telemetryItem}>
              <span className={styles.telemetryValue}>{skills.length}</span>
              <Caption1 className={styles.subtle}>skills</Caption1>
            </div>
            <div className={styles.telemetryItem}>
              <span className={styles.telemetryValue}>{health.activeRunsCount.value ?? 0}</span>
              <Caption1 className={styles.subtle}>active runs</Caption1>
            </div>
            <div className={styles.telemetryItem}>
              <span className={styles.telemetryValue}>{approvals.length}</span>
              <Caption1 className={styles.subtle}>pending approvals</Caption1>
            </div>
          </>
        )}
      </div>

      <div className={styles.columns}>
        <div className={styles.col}>
          <section className={styles.section}>
            <div className={styles.sectionHeader}>
              <Subtitle2 as="h2">Active projects ({projects.length})</Subtitle2>
              <Button appearance="subtle" size="small" onClick={() => onNavigate("projects")}>
                All projects
              </Button>
            </div>
            {projects.length === 0 ? (
              <Body1 className={styles.subtle}>
                {health ? "No Hermes projects found yet." : "Loading projects..."}
              </Body1>
            ) : (
              <div className={styles.list}>
                {projects.slice(0, 6).map((p) => (
                  <button
                    key={p.id}
                    type="button"
                    className={styles.clickableRow}
                    onClick={() => onNavigate("projects")}
                  >
                    <div style={{ display: "flex", alignItems: "center", gap: "10px", minWidth: 0 }}>
                      <FolderRegular style={{ color: tokens.colorBrandForeground1, flexShrink: 0 }} />
                      <div style={{ minWidth: 0 }}>
                        <Text weight="medium" size={300} block truncate wrap={false}>
                          {p.name}
                        </Text>
                        <Caption1 className={styles.subtle}>{p.description || p.slug}</Caption1>
                      </div>
                    </div>
                    <Badge appearance="tint" size="small">
                      {p.status}
                    </Badge>
                  </button>
                ))}
              </div>
            )}
          </section>

          <section className={styles.section}>
            <div className={styles.sectionHeader}>
              <Subtitle2 as="h2">Needs your approval ({approvals.length})</Subtitle2>
              <Button appearance="subtle" size="small" onClick={() => onNavigate("approvals")}>
                Open queue
              </Button>
            </div>
            {approvals.length === 0 ? (
              <Body1 className={styles.subtle}>
                Nothing is blocked on approval right now.
              </Body1>
            ) : (
              <div className={styles.list}>
                {approvals.slice(0, 4).map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    className={styles.clickableRow}
                    onClick={() => onNavigate("approvals")}
                  >
                    <div style={{ display: "flex", alignItems: "center", gap: "10px", minWidth: 0 }}>
                      <ShieldCheckmarkRegular style={{ color: tokens.colorPaletteMarigoldForeground1, flexShrink: 0 }} />
                      <div style={{ minWidth: 0 }}>
                        <Text weight="medium" size={300} block truncate wrap={false}>
                          {item.summary}
                        </Text>
                        <Caption1 className={styles.subtle}>
                          {item.profileSlug} · {item.resourceTarget}
                        </Caption1>
                      </div>
                    </div>
                    <Badge
                      appearance="tint"
                      color={item.riskLevel === "high" || item.riskLevel === "critical" ? "danger" : "warning"}
                    >
                      {item.riskLevel}
                    </Badge>
                  </button>
                ))}
              </div>
            )}
          </section>

          <section className={styles.section}>
            <div className={styles.sectionHeader}>
              <Subtitle2 as="h2">Recent activity</Subtitle2>
            </div>
            {auditEvents.length === 0 ? (
              <Body1 className={styles.subtle}>No activity recorded yet.</Body1>
            ) : (
              <div className={styles.list}>
                {auditEvents.slice(0, 6).map((evt) => (
                  <div key={evt.id} className={styles.row}>
                    <div style={{ minWidth: 0 }}>
                      <Text size={200} weight="medium">
                        {evt.action}
                      </Text>{" "}
                      <Caption1 className={styles.subtle}>{evt.target}</Caption1>
                    </div>
                    <div style={{ display: "flex", gap: "8px", alignItems: "center", flexShrink: 0 }}>
                      <Badge
                        appearance="tint"
                        color={evt.outcome === "allowed" ? "success" : "danger"}
                        size="small"
                      >
                        {evt.outcome}
                      </Badge>
                      <span className={`${styles.mono} ${styles.subtle}`}>
                        {new Date(evt.createdAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}
                      </span>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>
        </div>

        <aside className={styles.col} aria-label="Agent roster">
          {chief && (
            <div className={styles.surfacePanel}>
              <AgentIdentityChip agent={chief} />
              <Caption1 className={styles.subtle}>
                {chief.description || "Primary organizational coordinator across your Hermes profiles."}
              </Caption1>
              <Button
                appearance="primary"
                size="small"
                icon={<ArrowRightRegular />}
                iconPosition="after"
                onClick={() => onOpenAgent(chief.slug)}
              >
                Open Chief of Staff
              </Button>
            </div>
          )}

          <section className={styles.section}>
            <div className={styles.sectionHeader}>
              <Subtitle2 as="h2">Specialists</Subtitle2>
              <Button appearance="subtle" size="small" onClick={() => onNavigate("agents")}>
                Browse all ({agents.length})
              </Button>
            </div>
            {specialists.length === 0 ? (
              <Caption1 className={styles.subtle}>
                {health ? "No specialist profiles found." : "Loading agents..."}
              </Caption1>
            ) : (
              <div className={styles.list}>
                {specialists.map((agent) => (
                  <button
                    key={agent.slug}
                    type="button"
                    className={styles.clickableRow}
                    onClick={() => onOpenAgent(agent.slug)}
                  >
                    <AgentIdentityChip agent={agent} compact />
                    <ArrowRightRegular style={{ color: tokens.colorNeutralForeground3, flexShrink: 0 }} />
                  </button>
                ))}
              </div>
            )}
          </section>
        </aside>
      </div>
    </div>
  );
}
