import { useEffect, useMemo, useRef, useState } from "react";
import {
  Avatar,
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
  Textarea,
  tokens,
} from "@fluentui/react-components";
import {
  AddRegular,
  AppsRegular,
  AttachRegular,
  BranchForkRegular,
  DeleteRegular,
  DismissRegular,
  HistoryRegular,
  PanelRightRegular,
  SendRegular,
  SettingsRegular,
  StopRegular,
} from "@fluentui/react-icons";
import type { AgentProfile, RunEvent } from "@hermes365/contracts";
import { AgentIdentityChip, MarkdownContent } from "@hermes365/ui";
import type { Hermes365ApiClient, SkillDto } from "../api/client.js";

interface ChatTurn {
  id: string;
  role: "user" | "agent";
  text: string;
  timestamp: string;
  runId?: string;
  streaming?: boolean;
  error?: string;
}

const useStyles = makeStyles({
  shell: {
    display: "flex",
    height: "100%",
    minHeight: 0,
    overflow: "hidden",
  },
  sessionsPane: {
    width: "248px",
    flexShrink: 0,
    borderRight: `1px solid ${tokens.colorNeutralStroke2}`,
    backgroundColor: tokens.colorNeutralBackground2,
    display: "flex",
    flexDirection: "column",
    minHeight: 0,
  },
  sessionsHeader: {
    display: "flex",
    alignItems: "center",
    justifyContent: "space-between",
    padding: "10px 12px",
    borderBottom: `1px solid ${tokens.colorNeutralStroke2}`,
    gap: "6px",
  },
  sessionsList: {
    flex: 1,
    overflowY: "auto",
    padding: "6px",
    display: "flex",
    flexDirection: "column",
    gap: "2px",
  },
  sessionRow: {
    display: "flex",
    alignItems: "center",
    justifyContent: "space-between",
    gap: "6px",
    padding: "7px 8px",
    borderRadius: tokens.borderRadiusMedium,
    border: "none",
    backgroundColor: "transparent",
    color: tokens.colorNeutralForeground2,
    cursor: "pointer",
    textAlign: "left",
    width: "100%",
    ":hover": {
      backgroundColor: tokens.colorNeutralBackground1Hover,
      color: tokens.colorNeutralForeground1,
    },
  },
  sessionRowActive: {
    backgroundColor: tokens.colorNeutralBackground1Selected,
    color: tokens.colorNeutralForeground1,
    fontWeight: tokens.fontWeightSemibold,
  },
  main: {
    display: "flex",
    flexDirection: "column",
    flex: 1,
    minWidth: 0,
    minHeight: 0,
    backgroundColor: tokens.colorNeutralBackground1,
  },
  header: {
    display: "flex",
    alignItems: "center",
    justifyContent: "space-between",
    padding: "10px 24px",
    borderBottom: `1px solid ${tokens.colorNeutralStroke2}`,
    backgroundColor: tokens.colorNeutralBackground1,
    gap: "12px",
  },
  transcriptScroll: {
    flex: 1,
    overflowY: "auto",
    padding: "24px 24px 16px",
  },
  transcriptInner: {
    maxWidth: "820px",
    margin: "0 auto",
    display: "flex",
    flexDirection: "column",
    gap: "20px",
    minHeight: "100%",
  },
  emptyHero: {
    margin: "auto",
    display: "flex",
    flexDirection: "column",
    alignItems: "center",
    textAlign: "center",
    gap: "10px",
    maxWidth: "520px",
    padding: "32px 16px",
  },
  starterGrid: {
    display: "flex",
    flexWrap: "wrap",
    justifyContent: "center",
    gap: "8px",
    marginTop: "8px",
  },
  userTurn: {
    alignSelf: "flex-end",
    maxWidth: "78%",
    padding: "10px 16px",
    borderRadius: tokens.borderRadiusXLarge,
    backgroundColor: tokens.colorBrandBackground2,
    color: tokens.colorNeutralForeground1,
    whiteSpace: "pre-wrap",
    fontSize: tokens.fontSizeBase300,
    lineHeight: tokens.lineHeightBase300,
  },
  agentTurn: {
    alignSelf: "stretch",
    display: "flex",
    flexDirection: "column",
    gap: "8px",
    padding: "4px 0",
  },
  agentTurnHeader: {
    display: "flex",
    alignItems: "center",
    gap: "8px",
  },
  agentTurnBody: {
    paddingLeft: "36px",
  },
  errorBox: {
    padding: "10px 14px",
    borderRadius: tokens.borderRadiusMedium,
    backgroundColor: tokens.colorPaletteRedBackground1,
    border: `1px solid ${tokens.colorPaletteRedBorder1}`,
    color: tokens.colorPaletteRedForeground1,
  },
  composerArea: {
    padding: "8px 24px 18px",
    backgroundColor: tokens.colorNeutralBackground1,
  },
  composerInner: {
    position: "relative",
    maxWidth: "820px",
    margin: "0 auto",
  },
  composerCard: {
    display: "flex",
    flexDirection: "column",
    gap: "6px",
    padding: "10px 12px 8px",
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
  composerInput: {
    width: "100%",
    border: "none",
    outline: "none",
    resize: "none",
    backgroundColor: "transparent",
    color: tokens.colorNeutralForeground1,
    fontFamily: tokens.fontFamilyBase,
    fontSize: tokens.fontSizeBase300,
    lineHeight: tokens.lineHeightBase300,
    minHeight: "42px",
    maxHeight: "160px",
    padding: "2px 4px",
    "::placeholder": {
      color: tokens.colorNeutralForeground3,
    },
  },
  composerFooter: {
    display: "flex",
    alignItems: "center",
    justifyContent: "space-between",
    gap: "8px",
  },
  skillMenu: {
    position: "absolute",
    left: 0,
    right: 0,
    bottom: "100%",
    marginBottom: "8px",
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
    zIndex: 20,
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
  clarifyBar: {
    maxWidth: "820px",
    margin: "0 auto 10px",
    padding: "10px 14px",
    borderRadius: tokens.borderRadiusLarge,
    backgroundColor: tokens.colorNeutralBackground2,
    border: `1px solid ${tokens.colorBrandStroke1}`,
    display: "flex",
    gap: "10px",
    alignItems: "center",
  },
  inspector: {
    width: "340px",
    borderLeft: `1px solid ${tokens.colorNeutralStroke2}`,
    backgroundColor: tokens.colorNeutralBackground2,
    display: "flex",
    flexDirection: "column",
    minHeight: 0,
  },
  inspectorHeader: {
    display: "flex",
    alignItems: "center",
    justifyContent: "space-between",
    padding: "12px 16px",
    borderBottom: `1px solid ${tokens.colorNeutralStroke2}`,
  },
  inspectorBody: {
    flex: 1,
    overflowY: "auto",
    padding: "12px 16px",
    display: "flex",
    flexDirection: "column",
    gap: "8px",
  },
  eventRow: {
    padding: "8px 10px",
    borderRadius: tokens.borderRadiusMedium,
    backgroundColor: tokens.colorNeutralBackground1,
    border: `1px solid ${tokens.colorNeutralStroke2}`,
    fontFamily: "SF Mono, Cascadia Code, ui-monospace, monospace",
    fontSize: "12px",
  },
  subtle: {
    color: tokens.colorNeutralForeground3,
  },
});

export interface ConversationViewProps {
  agent: AgentProfile;
  api: Hermes365ApiClient;
  initialPromptDraft?: string | null;
  onDraftConsumed?: () => void;
  onApprovalsUpdated: () => void;
  onChangeModel: (agent: AgentProfile) => void;
}

export function ConversationView({
  agent,
  api,
  initialPromptDraft,
  onDraftConsumed,
  onApprovalsUpdated,
  onChangeModel,
}: ConversationViewProps) {
  const styles = useStyles();
  const [turns, setTurns] = useState<ChatTurn[]>([]);
  const [sessions, setSessions] = useState<Array<{ id: string; title: string; updatedAt?: string }>>([]);
  const [sessionsOpen, setSessionsOpen] = useState(false);
  const [sessionFilter, setSessionFilter] = useState("");
  const [activeSessionKey, setActiveSessionKey] = useState<string>(`h365:web:${agent.slug}`);
  const [attachedFiles, setAttachedFiles] = useState<Array<{ name: string; content: string }>>([]);
  const [prompt, setPrompt] = useState("");
  const [skills, setSkills] = useState<SkillDto[]>([]);
  const [skillMenuDismissed, setSkillMenuDismissed] = useState(false);
  const [activeSkillIndex, setActiveSkillIndex] = useState(0);
  const [steerText, setSteerText] = useState("");
  const [clarifyQuestion, setClarifyQuestion] = useState<string | null>(null);
  const [clarifyAnswer, setClarifyAnswer] = useState("");
  const [activeRunId, setActiveRunId] = useState<string | null>(null);
  const [streaming, setStreaming] = useState(false);
  const [inspectorOpen, setInspectorOpen] = useState(false);
  const [events, setEvents] = useState<RunEvent[]>([]);
  const abortRef = useRef<AbortController | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const endRef = useRef<HTMLDivElement | null>(null);

  const loadSessions = () => {
    void api
      .listSessions(agent.slug)
      .then((raw) =>
        setSessions(
          raw.map((s) => ({
            id: String(s.id ?? s.session_id ?? s.sessionKey ?? ""),
            title: String(s.title ?? s.name ?? s.id ?? "Untitled session"),
            updatedAt: typeof s.updated_at === "string" ? s.updated_at : typeof s.updatedAt === "string" ? s.updatedAt : undefined,
          })).filter((s) => Boolean(s.id))
        )
      )
      .catch(() => setSessions([]));
  };

  useEffect(() => {
    setActiveSessionKey(`h365:web:${agent.slug}`);
    setTurns([]);
    loadSessions();
    void api
      .listSkills(agent.slug)
      .then(setSkills)
      .catch(() => setSkills([]));
  }, [api, agent.slug]);

  const openSession = async (sessionId: string) => {
    setActiveSessionKey(sessionId);
    try {
      const msgs = await api.getSessionMessages(agent.slug, sessionId);
      setTurns(
        msgs
          .filter(
            (m) =>
              (m.role === "user" || m.role === "assistant") &&
              typeof m.content === "string" &&
              m.content.trim().length > 0
          )
          .map((m, idx) => ({
            id: `hist-${idx}-${Date.now()}`,
            role: m.role === "user" ? "user" : "agent",
            text: m.content,
            timestamp: m.timestamp
              ? new Date(m.timestamp).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })
              : "",
          }))
      );
    } catch {
      setTurns([]);
    }
  };

  const startNewSession = () => {
    setActiveSessionKey(`h365:web:${agent.slug}:${Date.now()}`);
    setTurns([]);
    setAttachedFiles([]);
  };

  const handleFilePick = async (files: FileList | null) => {
    if (!files) return;
    const added: Array<{ name: string; content: string }> = [];
    for (const f of Array.from(files).slice(0, 3)) {
      if (f.size > 100_000) continue;
      const text = await f.text().catch(() => "");
      if (text) added.push({ name: f.name, content: text });
    }
    if (added.length > 0) setAttachedFiles((prev) => [...prev, ...added]);
  };

  useEffect(() => {
    if (initialPromptDraft) {
      setPrompt(initialPromptDraft);
      setSkillMenuDismissed(false);
      onDraftConsumed?.();
    }
  }, [initialPromptDraft, onDraftConsumed]);

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [turns]);

  const slashMatch = useMemo(() => {
    if (skillMenuDismissed || streaming) return null;
    const match = /(?:^|\s)\/([a-zA-Z0-9._-]*)$/.exec(prompt);
    if (!match) return null;
    const term = (match[1] ?? "").toLowerCase();
    const filtered = skills.filter(
      (s) =>
        !term ||
        s.slug.toLowerCase().includes(term) ||
        s.name.toLowerCase().includes(term) ||
        s.description.toLowerCase().includes(term)
    );
    return filtered.slice(0, 8);
  }, [prompt, skills, skillMenuDismissed, streaming]);

  useEffect(() => {
    setActiveSkillIndex(0);
  }, [prompt]);

  const selectSkill = (skill: SkillDto) => {
    setPrompt((prev) =>
      prev.replace(/(?:^|\s)\/[a-zA-Z0-9._-]*$/, (m) =>
        m.startsWith(" ") ? ` /${skill.slug} ` : `/${skill.slug} `
      )
    );
    setSkillMenuDismissed(true);
  };

  const handleSend = async (overrideText?: string) => {
    const trimmed = (overrideText ?? prompt).trim();
    if (!trimmed || streaming) return;

    const attachmentBlock =
      attachedFiles.length > 0
        ? "\n\n" +
          attachedFiles
            .map((f) => `--- Attached file: ${f.name} ---\n${f.content.slice(0, 20_000)}`)
            .join("\n\n")
        : "";
    const fullPrompt = `${trimmed}${attachmentBlock}`;

    const now = new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
    const userTurn: ChatTurn = {
      id: `u-${Date.now()}`,
      role: "user",
      text: attachedFiles.length > 0 ? `${trimmed}\n[Attached: ${attachedFiles.map((f) => f.name).join(", ")}]` : trimmed,
      timestamp: now,
    };
    const agentTurnId = `a-${Date.now()}`;
    setTurns((prev) => [
      ...prev,
      userTurn,
      { id: agentTurnId, role: "agent", text: "", timestamp: now, streaming: true },
    ]);
    setPrompt("");
    setAttachedFiles([]);
    setStreaming(true);

    const controller = new AbortController();
    abortRef.current = controller;

    try {
      const run = await api.createRun({
        profileSlug: agent.slug,
        prompt: fullPrompt,
        sessionKey: activeSessionKey,
      });
      setActiveRunId(run.runId);

      setTurns((prev) =>
        prev.map((t) => (t.id === agentTurnId ? { ...t, runId: run.runId } : t))
      );

      for await (const evt of api.streamRunEvents(agent.slug, run.runId, controller.signal)) {
        setEvents((prev) => [evt, ...prev].slice(0, 100));

        if (evt.type === "delta") {
          setTurns((prev) =>
            prev.map((t) =>
              t.id === agentTurnId ? { ...t, text: t.text + evt.text } : t
            )
          );
        } else if (evt.type === "approval_required") {
          onApprovalsUpdated();
        } else if (evt.type === "clarify_required") {
          setClarifyQuestion(evt.question);
        } else if (evt.type === "completed") {
          setTurns((prev) =>
            prev.map((t) =>
              t.id === agentTurnId
                ? { ...t, text: evt.outputText || t.text, streaming: false }
                : t
            )
          );
        } else if (evt.type === "failed") {
          setTurns((prev) =>
            prev.map((t) =>
              t.id === agentTurnId ? { ...t, error: evt.error, streaming: false } : t
            )
          );
        }
      }

      setTurns((prev) =>
        prev.map((t) => (t.id === agentTurnId ? { ...t, streaming: false } : t))
      );
    } catch (err) {
      setTurns((prev) =>
        prev.map((t) =>
          t.id === agentTurnId
            ? {
                ...t,
                streaming: false,
                error: err instanceof Error ? err.message : "Failed to reach Hermes gateway",
              }
            : t
        )
      );
    } finally {
      setStreaming(false);
      setActiveRunId(null);
      abortRef.current = null;
    }
  };

  const handleStop = () => {
    abortRef.current?.abort();
    if (activeRunId) {
      void api.stopRun(activeRunId, agent.slug).catch(() => undefined);
    }
  };

  const handleSteer = async () => {
    if (!activeRunId || !steerText.trim()) return;
    const msg = steerText.trim();
    setSteerText("");
    await api.steerRun(activeRunId, agent.slug, msg).catch(() => undefined);
  };

  const starterPrompts = useMemo(() => {
    const firstSkill = skills[0];
    return [
      agent.isChiefOfStaff
        ? "Summarize current priorities and active projects"
        : `What can you help me with as ${agent.displayName}?`,
      firstSkill ? `/${firstSkill.slug} ` : "Propose a structured plan for a new project",
      "Check what tools and context you have access to",
    ];
  }, [agent, skills]);

  return (
    <div className={styles.shell}>
      {sessionsOpen && (
        <aside className={styles.sessionsPane} aria-label="Session history">
          <div className={styles.sessionsHeader}>
            <Text weight="semibold" size={300}>
              Sessions
            </Text>
            <Button
              size="small"
              appearance="subtle"
              icon={<AddRegular />}
              onClick={startNewSession}
            >
              New
            </Button>
          </div>
          <div style={{ padding: "6px 8px" }}>
            <input
              type="text"
              placeholder="Filter sessions..."
              aria-label="Filter sessions"
              value={sessionFilter}
              onChange={(e) => setSessionFilter(e.target.value)}
              style={{
                width: "100%",
                padding: "5px 8px",
                borderRadius: tokens.borderRadiusSmall,
                border: `1px solid ${tokens.colorNeutralStroke2}`,
                backgroundColor: tokens.colorNeutralBackground1,
                color: tokens.colorNeutralForeground1,
                fontSize: "12px",
              }}
            />
          </div>
          <div className={styles.sessionsList}>
            {sessions
              .filter((s) => !sessionFilter.trim() || s.title.toLowerCase().includes(sessionFilter.toLowerCase()))
              .map((s) => (
                <div
                  key={s.id}
                  className={mergeClasses(
                    styles.sessionRow,
                    activeSessionKey === s.id && styles.sessionRowActive
                  )}
                >
                  <button
                    type="button"
                    onClick={() => void openSession(s.id)}
                    style={{
                      flex: 1,
                      minWidth: 0,
                      border: "none",
                      background: "transparent",
                      color: "inherit",
                      textAlign: "left",
                      cursor: "pointer",
                      overflow: "hidden",
                      textOverflow: "ellipsis",
                      whiteSpace: "nowrap",
                      fontSize: "12.5px",
                    }}
                  >
                    {s.title}
                  </button>
                  <Button
                    size="small"
                    appearance="transparent"
                    icon={<BranchForkRegular />}
                    aria-label={`Fork ${s.title}`}
                    onClick={() => void api.forkSession(agent.slug, s.id).then(loadSessions).catch(() => undefined)}
                  />
                  <Button
                    size="small"
                    appearance="transparent"
                    icon={<DeleteRegular />}
                    aria-label={`Delete ${s.title}`}
                    onClick={() => void api.deleteSession(agent.slug, s.id).then(loadSessions).catch(() => undefined)}
                  />
                </div>
              ))}
            {sessions.length === 0 && (
              <Caption1 className={styles.subtle} style={{ padding: "8px" }}>
                No saved sessions yet.
              </Caption1>
            )}
          </div>
        </aside>
      )}

      <div className={styles.main}>
        <div className={styles.header}>
          <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
            <Button
              appearance={sessionsOpen ? "subtle" : "transparent"}
              size="small"
              icon={<HistoryRegular />}
              onClick={() => {
                setSessionsOpen((v) => !v);
                loadSessions();
              }}
            >
              Sessions
            </Button>
            <AgentIdentityChip agent={agent} />
          </div>
          <div style={{ display: "flex", gap: "8px", alignItems: "center" }}>
            <Button
              appearance="subtle"
              size="small"
              icon={<SettingsRegular />}
              onClick={() => onChangeModel(agent)}
            >
              {agent.model ?? "Select model"}
            </Button>
            <Button
              appearance={inspectorOpen ? "subtle" : "transparent"}
              size="small"
              icon={<PanelRightRegular />}
              onClick={() => setInspectorOpen((v) => !v)}
            >
              Inspector{events.length > 0 ? ` (${events.length})` : ""}
            </Button>
          </div>
        </div>

        <div className={styles.transcriptScroll} aria-live="polite" aria-label="Conversation transcript">
          <div className={styles.transcriptInner}>
            {turns.length === 0 ? (
              <div className={styles.emptyHero}>
                <Avatar
                  name={agent.displayName}
                  size={48}
                  color={agent.isChiefOfStaff ? "brand" : "colorful"}
                />
                <Subtitle2>{agent.displayName}</Subtitle2>
                <Body1 className={styles.subtle}>
                  {agent.description ||
                    "Runs locally on your Hermes Agent runtime. Type / to invoke installed skills."}
                </Body1>
                <div className={styles.starterGrid}>
                  {starterPrompts.map((s) => (
                    <Button
                      key={s}
                      size="small"
                      appearance="outline"
                      onClick={() => {
                        if (s.startsWith("/")) {
                          setPrompt(s);
                        } else {
                          void handleSend(s);
                        }
                      }}
                    >
                      {s.trim()}
                    </Button>
                  ))}
                </div>
              </div>
            ) : (
              turns.map((turn) =>
                turn.role === "user" ? (
                  <div key={turn.id} className={styles.userTurn}>
                    {turn.text}
                  </div>
                ) : (
                  <article key={turn.id} className={styles.agentTurn}>
                    <div className={styles.agentTurnHeader}>
                      <Avatar
                        name={agent.displayName}
                        size={28}
                        color={agent.isChiefOfStaff ? "brand" : "colorful"}
                      />
                      <Text weight="semibold" size={300}>
                        {agent.displayName}
                      </Text>
                      <Caption1 className={styles.subtle}>{turn.timestamp}</Caption1>
                    </div>
                    <div className={styles.agentTurnBody}>
                      {turn.error ? (
                        <div className={styles.errorBox}>
                          <Text size={300}>{turn.error}</Text>
                        </div>
                      ) : turn.text ? (
                        <MarkdownContent text={turn.text} />
                      ) : (
                        turn.streaming && (
                          <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
                            <Spinner size="tiny" />
                            <Caption1 className={styles.subtle}>Working locally in Hermes...</Caption1>
                          </div>
                        )
                      )}
                      {turn.streaming && turn.text && (
                        <div style={{ marginTop: "8px", display: "flex", alignItems: "center", gap: "6px" }}>
                          <Spinner size="tiny" />
                          <Caption1 className={styles.subtle}>Streaming...</Caption1>
                        </div>
                      )}
                    </div>
                  </article>
                )
              )
            )}
            <div ref={endRef} />
          </div>
        </div>

        <div className={styles.composerArea}>
          {clarifyQuestion && activeRunId && (
            <div className={styles.clarifyBar}>
              <Caption1 style={{ fontWeight: 600 }}>Question: {clarifyQuestion}</Caption1>
              <Textarea
                style={{ flex: 1 }}
                placeholder="Reply to agent..."
                value={clarifyAnswer}
                onChange={(_ev, d) => setClarifyAnswer(d.value)}
              />
              <Button
                appearance="primary"
                size="small"
                disabled={!clarifyAnswer.trim()}
                onClick={() => {
                  const ans = clarifyAnswer.trim();
                  setClarifyAnswer("");
                  setClarifyQuestion(null);
                  void api.clarifyRun(activeRunId, agent.slug, ans).catch(() => undefined);
                }}
              >
                Answer
              </Button>
            </div>
          )}

          <div className={styles.composerInner}>
            {slashMatch && slashMatch.length > 0 && (
              <div className={styles.skillMenu} role="listbox" aria-label="Hermes skills">
                <div style={{ padding: "2px 8px 4px", display: "flex", justifyContent: "space-between" }}>
                  <Caption1 className={styles.subtle}>Hermes skills (Tab or Enter to insert)</Caption1>
                  <Caption1 className={styles.subtle}>{slashMatch.length} shown</Caption1>
                </div>
                {slashMatch.map((skill, idx) => (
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
                      selectSkill(skill);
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
                ))}
              </div>
            )}

            <div className={styles.composerCard}>
              {streaming && activeRunId ? (
                <>
                  <textarea
                    className={styles.composerInput}
                    placeholder="Steer active run mid-execution..."
                    aria-label="Steer active run"
                    value={steerText}
                    onChange={(e) => setSteerText(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" && !e.shiftKey) {
                        e.preventDefault();
                        void handleSteer();
                      }
                    }}
                  />
                  <div className={styles.composerFooter}>
                    <Caption1 className={styles.subtle}>Run in progress</Caption1>
                    <div style={{ display: "flex", gap: "8px" }}>
                      <Button
                        size="small"
                        appearance="secondary"
                        disabled={!steerText.trim()}
                        onClick={() => void handleSteer()}
                      >
                        Steer
                      </Button>
                      <Button
                        size="small"
                        appearance="secondary"
                        icon={<StopRegular />}
                        onClick={handleStop}
                      >
                        Stop
                      </Button>
                    </div>
                  </div>
                </>
              ) : (
                <>
                  <textarea
                    className={styles.composerInput}
                    placeholder={`Message ${agent.displayName}... Type / for skills`}
                    aria-label={`Message ${agent.displayName}`}
                    value={prompt}
                    onChange={(e) => {
                      setPrompt(e.target.value);
                      setSkillMenuDismissed(false);
                      if (e.target.value.includes("/") && skills.length === 0) {
                        void api.listSkills(agent.slug).then(setSkills).catch(() => undefined);
                      }
                    }}
                    onKeyDown={(e) => {
                      if (slashMatch && slashMatch.length > 0) {
                        if (e.key === "ArrowDown") {
                          e.preventDefault();
                          setActiveSkillIndex((i) => (i + 1) % slashMatch.length);
                          return;
                        }
                        if (e.key === "ArrowUp") {
                          e.preventDefault();
                          setActiveSkillIndex((i) => (i - 1 + slashMatch.length) % slashMatch.length);
                          return;
                        }
                        if (e.key === "Tab" || (e.key === "Enter" && !e.shiftKey)) {
                          e.preventDefault();
                          const chosen = slashMatch[activeSkillIndex] ?? slashMatch[0];
                          if (chosen) selectSkill(chosen);
                          return;
                        }
                        if (e.key === "Escape") {
                          e.preventDefault();
                          setSkillMenuDismissed(true);
                          return;
                        }
                      }
                      if (e.key === "Enter" && !e.shiftKey) {
                        e.preventDefault();
                        void handleSend();
                      }
                    }}
                  />
                  <div className={styles.composerFooter}>
                    <div style={{ display: "flex", alignItems: "center", gap: "4px", flexWrap: "wrap" }}>
                      <Button
                        size="small"
                        appearance="subtle"
                        icon={<AppsRegular />}
                        onClick={() => {
                          setPrompt("/");
                          setSkillMenuDismissed(false);
                        }}
                      >
                        Skills ({skills.length})
                      </Button>
                      <Button
                        size="small"
                        appearance="subtle"
                        icon={<AttachRegular />}
                        onClick={() => fileInputRef.current?.click()}
                      >
                        Attach
                      </Button>
                      <input
                        ref={fileInputRef}
                        type="file"
                        multiple
                        accept=".md,.txt,.json,.yaml,.yml,.csv,.ts,.js,.py,.html,.css"
                        style={{ display: "none" }}
                        onChange={(e) => void handleFilePick(e.target.files)}
                      />
                      {attachedFiles.map((f, idx) => (
                        <Badge key={`${f.name}-${idx}`} appearance="tint" size="small">
                          {f.name}
                        </Badge>
                      ))}
                    </div>
                    <Button
                      size="small"
                      appearance="primary"
                      icon={<SendRegular />}
                      disabled={!prompt.trim()}
                      onClick={() => void handleSend()}
                    >
                      Send
                    </Button>
                  </div>
                </>
              )}
            </div>
          </div>
        </div>
      </div>

      {inspectorOpen && (
        <aside className={styles.inspector} aria-label="Execution Inspector">
          <div className={styles.inspectorHeader}>
            <Text weight="semibold" size={300}>
              Execution Inspector
            </Text>
            <Button
              appearance="subtle"
              size="small"
              icon={<DismissRegular />}
              aria-label="Close execution inspector"
              onClick={() => setInspectorOpen(false)}
            />
          </div>
          <div className={styles.inspectorBody}>
            {events.length === 0 ? (
              <Caption1 className={styles.subtle}>
                Tool calls, approvals, and stream events appear here during execution.
              </Caption1>
            ) : (
              events.map((evt, idx) => (
                <div key={`${evt.runId}-${idx}`} className={styles.eventRow}>
                  <div style={{ display: "flex", justifyContent: "space-between", marginBottom: "4px" }}>
                    <Badge appearance="tint" size="small">
                      {evt.type}
                    </Badge>
                    <Caption1 className={styles.subtle}>
                      {new Date(evt.timestamp).toLocaleTimeString()}
                    </Caption1>
                  </div>
                  <div>
                    {"toolName" in evt
                      ? `${evt.toolName}${evt.summary ? ` — ${evt.summary}` : ""}`
                      : "summary" in evt
                        ? evt.summary
                        : "text" in evt
                          ? evt.text.slice(0, 160)
                          : "error" in evt
                            ? evt.error
                            : evt.runId}
                  </div>
                </div>
              ))
            )}
          </div>
        </aside>
      )}
    </div>
  );
}
