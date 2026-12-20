import {
  Button,
  Caption1,
  Input,
  makeStyles,
  Skeleton,
  SkeletonItem,
  Spinner,
  Tab,
  TabList,
  Text,
  Textarea,
  tokens,
} from "@fluentui/react-components";
import {
  BookOpenRegular,
  CalendarRegular,
  DeleteRegular,
  DocumentRegular,
  FolderRegular,
  MailRegular,
  SparkleRegular,
} from "@fluentui/react-icons";
import type { ProjectContext } from "@hermes365/contracts";
import { EmptyState, PageHeader } from "@hermes365/ui";
import { useCallback, useEffect, useRef, useState } from "react";
import { ApiError, buildBriefingSynthesisPrompt, type Hermes365ApiClient } from "../api/client.js";
import { WorkIQAndM365Panel } from "./WorkIQAndM365Panel.js";

const useStyles = makeStyles({
  page: {
    display: "flex",
    flexDirection: "column",
    gap: "20px",
    padding: "24px clamp(16px, 4vw, 32px) 32px",
    maxWidth: "1020px",
    "@media (min-width: 1600px)": {
      maxWidth: "none",
    },
    margin: "0 auto",
  },
  tabsWrap: {
    width: "100%",
    borderBottom: `1px solid ${tokens.colorNeutralStroke2}`,
    overflowX: "auto",
    maxWidth: "100%",
    "& [role='tab']": { minHeight: "36px" },
    // Narrow panes: wrap tabs instead of clipping the last tab mid-word.
    "@media (max-width: 560px)": {
      // Scrollable single row: the partially-visible next tab is itself
      // the scroll cue (a fade mask here hid it entirely — measured R47).
      overflowX: "auto",
      "& [role='tablist']": { flexWrap: "nowrap", gap: "2px", width: "100%", marginInline: 0 },
      "& [role='tab']": { flex: "0 0 auto", minWidth: 0, fontSize: "11px", padding: "0 4px" },
      "& [data-tab-count]": { display: "none" },
      "& [role='tab'] svg": { display: "none" },
    },
  },
  // Single switching tabpanel holding each pane's content; mirrors the page
  // flex rhythm so wrapping the pane conditionals changes no layout.
  tabPanel: {
    display: "flex",
    flexDirection: "column",
    gap: "20px",
    minWidth: 0,
  },
  list: {
    display: "flex",
    flexDirection: "column",
  },
  row: {
    padding: "10px 10px",
    borderBottom: `1px solid ${tokens.colorNeutralStroke2}`,
    display: "flex",
    flexDirection: "column",
    gap: "4px",
  },
  form: {
    display: "flex",
    flexDirection: "column",
    gap: "10px",
    paddingTop: "14px",
    borderTop: `1px solid ${tokens.colorNeutralStroke2}`,
  },
  // Programmatically associated form labels (htmlFor → input id): clicking
  // the visible label focuses the field; required-ness is in the name.
  fieldLabel: {
    fontSize: tokens.fontSizeBase300,
    fontWeight: tokens.fontWeightSemibold,
    color: tokens.colorNeutralForeground1,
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
    maxWidth: "100%",
    ":disabled": { color: tokens.colorNeutralForeground3 },
  },
  subtle: { color: tokens.colorNeutralForeground3 },
  nums: { fontVariantNumeric: "tabular-nums" },
  fileButton: {
    minHeight: "44px",
    height: "auto",
    justifyContent: "flex-start",
    textAlign: "left",
    width: "100%",
    transitionProperty: "transform, opacity",
    transitionDuration: "160ms",
    transitionTimingFunction: "cubic-bezier(0.2, 0, 0, 1)",
    ":hover": {
      transform: "translateY(-1px)",
    },
    "@media (prefers-reduced-motion: reduce)": {
      transitionDuration: "0ms",
      ":hover": {
        transform: "none",
      },
    },
  },
  fileButtonContent: {
    display: "flex",
    flexDirection: "column",
    alignItems: "flex-start",
    gap: "4px",
    textAlign: "left",
    whiteSpace: "normal",
    width: "100%",
  },
  textInput: {
    minHeight: "44px",
    "& input": { minHeight: "44px" },
  },
  inlineLink: {
    display: "inline-flex",
    alignItems: "center",
    minHeight: "36px",
    color: tokens.colorBrandForegroundLink,
  },
  detailsSummary: {
    minHeight: "44px",
    lineHeight: "44px",
    cursor: "pointer",
  },
  docPanel: {
    padding: "14px",
    borderRadius: tokens.borderRadiusMedium,
    border: `1px solid ${tokens.colorNeutralStroke2}`,
    backgroundColor: tokens.colorNeutralBackground2,
    display: "flex",
    flexDirection: "column",
    gap: "10px",
  },
  docHeader: {
    display: "flex",
    justifyContent: "space-between",
    alignItems: "flex-start",
    gap: "8px",
    flexWrap: "wrap",
  },
  docTitle: {
    display: "flex",
    flexDirection: "column",
    gap: "2px",
    minWidth: "0",
  },
  docBody: {
    fontFamily: tokens.fontFamilyMonospace,
    fontSize: tokens.fontSizeBase200,
    lineHeight: tokens.lineHeightBase300,
    whiteSpace: "pre-wrap",
    wordBreak: "break-word",
    overflowWrap: "anywhere",
    overflowY: "auto",
    maxHeight: "320px",
    margin: "0",
    padding: "12px",
    borderRadius: tokens.borderRadiusMedium,
    backgroundColor: tokens.colorNeutralBackground1,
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

interface GraphLoadError {
  message: string;
  auth: boolean;
}

// Structured auth-ness from the ApiError status/code at catch time, rather
// than regex-matching message text (reworded server messages must not flip
// the Connect affordance).
function toGraphLoadError(e: unknown, fallback: string): GraphLoadError {
  return {
    message: e instanceof Error ? e.message : fallback,
    auth: e instanceof ApiError && (e.status === 401 || e.status === 403 || e.code === "GRAPH_TOKEN_UNAVAILABLE"),
  };
}

export interface KnowledgeViewProps {
  projects: ProjectContext[];
  api: Hermes365ApiClient;
  onConnectMicrosoft365?: () => void;
  onConnectWorkIQ?: () => void;
  /** Shared App-level selection (null = first project). */
  selectedProjectId: string | null;
  onSelectProject: (id: string | null) => void;
  /** Owner role gates Microsoft 365 writes server-side; reflect it in the UI. */
  canWriteM365?: boolean;
}

export function KnowledgeView({
  projects,
  api,
  onConnectMicrosoft365,
  onConnectWorkIQ,
  selectedProjectId,
  onSelectProject,
  // Fail-closed default (Round 48): M365 write UI only on a positive owner
  // grant from the shell; the server still enforces.
  canWriteM365 = false,
}: KnowledgeViewProps) {
  const styles = useStyles();
  const mountStagger = ["", styles.mountIn40, styles.mountIn80, styles.mountIn120];
  const [tab, setTab] = useState<"decisions" | "sharepoint" | "outlook" | "workiq">("decisions");
  const projectId = selectedProjectId ?? "";
  const setProjectId = (id: string) => onSelectProject(id);
  const [decisions, setDecisions] = useState<
    Array<{ id: string; title: string; rationale: string; sourceUrl: string | null; createdAt: string }>
  >([]);
  const [title, setTitle] = useState("");
  const [rationale, setRationale] = useState("");
  const [decisionQuery, setDecisionQuery] = useState("");

  // SharePoint state
  const [spFiles, setSpFiles] = useState<
    Array<{ id: string; name: string; webUrl?: string; lastModifiedDateTime?: string; isFolder?: boolean }>
  >([]);
  const [spTruncated, setSpTruncated] = useState(false);
  const [spFolderStack, setSpFolderStack] = useState<Array<{ id: string; name: string }>>([]);
  const [confirmingDeleteDecisionId, setConfirmingDeleteDecisionId] = useState<string | null>(null);
  const [deletingDecisionId, setDeletingDecisionId] = useState<string | null>(null);
  const [draftLink, setDraftLink] = useState<string | null>(null);
  const [spDocName, setSpDocName] = useState("executive-brief.md");
  const [spDocContent, setSpDocContent] = useState("");
  const [spMsg, setSpMsg] = useState<string | null>(null);
  const [publishingSp, setPublishingSp] = useState(false);
  const [spReadItem, setSpReadItem] = useState<{ id: string; name: string } | null>(null);
  const [spReadContent, setSpReadContent] = useState<string | null>(null);
  const [spReadingId, setSpReadingId] = useState<string | null>(null);
  const [spReadError, setSpReadError] = useState<{ headline: string; message: string } | null>(null);
  const [spVersions, setSpVersions] = useState<Array<Record<string, unknown>>>([]);
  const [spVersionsBusy, setSpVersionsBusy] = useState(false);

  // Outlook & Calendar state
  const [calendarEvents, setCalendarEvents] = useState<
    Array<{ id: string; subject: string; start?: string; end?: string; webLink?: string }>
  >([]);
  const [calendarTruncated, setCalendarTruncated] = useState(false);
  const [draftTo, setDraftTo] = useState("");
  const [draftSubject, setDraftSubject] = useState("");
  const [draftBody, setDraftBody] = useState("");
  const [outlookMsg, setOutlookMsg] = useState<string | null>(null);
  const [savingOutlookDraft, setSavingOutlookDraft] = useState(false);
  const [synthesizing, setSynthesizing] = useState(false);
  const synthesisAbortRef = useRef<AbortController | null>(null);

  const activeProjectId = projectId || projects[0]?.id || "";

  const [decisionsError, setDecisionsError] = useState<string | null>(null);
  // (toGraphLoadError is module-level below.)
  const [sharePointError, setSharePointError] = useState<GraphLoadError | null>(null);
  const [calendarError, setCalendarError] = useState<GraphLoadError | null>(null);
  const [decisionMsg, setDecisionMsg] = useState<string | null>(null);
  const [savingDecision, setSavingDecision] = useState(false);
  // The top banner is SharePoint's alone; calendar failures surface in the
  // calendar pane's own inline banner (previously both announced the same
  // calendar error whenever SharePoint was healthy).
  const graphError = sharePointError;
  // Auth-shaped failures get the Connect action + heading; plain content
  // errors (e.g. 404 no SharePoint site linked) must not masquerade as
  // connection failures.
  const graphAuthError = graphError?.auth ?? false;

  const [decisionsLoaded, setDecisionsLoaded] = useState(false);
  const [spLoaded, setSpLoaded] = useState(false);
  const [calendarLoaded, setCalendarLoaded] = useState(false);

  // Generation guards: a slower fetch for the previously selected project
  // must not overwrite the newly selected project's data when it lands.
  const decisionsGenRef = useRef(0);
  const spGenRef = useRef(0);
  const spReadGenRef = useRef(0);
  const panelRef = useRef<HTMLElement | null>(null);
  const activeProjectIdRef = useRef(activeProjectId);
  activeProjectIdRef.current = activeProjectId;

  const loadDecisions = useCallback(() => {
    if (!activeProjectId) return;
    const gen = ++decisionsGenRef.current;
    void api
      .listDecisions(activeProjectId)
      .then((d) => {
        if (gen !== decisionsGenRef.current) return;
        setDecisions(d);
        setDecisionsError(null);
      })
      .catch((e) => {
        if (gen !== decisionsGenRef.current) return;
        setDecisionsError(e instanceof Error ? e.message : "Could not load decisions.");
      })
      .finally(() => {
        if (gen === decisionsGenRef.current) setDecisionsLoaded(true);
      });
  }, [api, activeProjectId]);
  const loadSharePoint = useCallback(
    (folderId?: string) => {
      if (!activeProjectId) return;
      const gen = ++spGenRef.current;
      void api
        .listProjectSharePointFiles(activeProjectId, folderId)
        .then((f) => {
          if (gen !== spGenRef.current) return;
          setSpFiles(f.documents);
          setSpTruncated(f.truncated);
          setSharePointError(null);
        })
        .catch((e) => {
          if (gen !== spGenRef.current) return;
          setSpTruncated(false);
          setSharePointError(toGraphLoadError(e, "Could not load SharePoint files."));
        })
        .finally(() => {
          if (gen === spGenRef.current) setSpLoaded(true);
        });
    },
    [api, activeProjectId],
  );
  const loadCalendar = useCallback(() => {
    void api
      .listUpcomingCalendar()
      .then((res) => {
        setCalendarEvents(res.events);
        setCalendarTruncated(res.truncated);
        setCalendarError(null);
      })
      .catch((e) => {
        setCalendarTruncated(false);
        setCalendarError(toGraphLoadError(e, "Could not load calendar."));
      })
      .finally(() => setCalendarLoaded(true));
  }, [api]);

  const handleReadSharePointFile = useCallback(
    async (file: { id: string; name: string }) => {
      if (!activeProjectId) return;
      const gen = ++spReadGenRef.current;
      const projectIdAtStart = activeProjectId;
      setSpReadItem(file);
      setSpReadContent(null);
      setSpReadError(null);
      setSpReadingId(file.id);
      try {
        const { content } = await api.readProjectSharePointItem(projectIdAtStart, file.id);
        if (gen !== spReadGenRef.current) return;
        setSpReadContent(content ?? "");
      } catch (e) {
        if (gen !== spReadGenRef.current) return;
        const message = e instanceof Error ? e.message : "Could not read that document.";
        const status = e instanceof ApiError ? e.status : undefined;
        const noSiteLinked = status === 404 || /no SharePoint site linked/i.test(message) || /\b404\b/.test(message);
        setSpReadError({
          headline: noSiteLinked ? "No SharePoint site is linked for this project." : "We couldn't read that document.",
          message,
        });
      } finally {
        if (gen === spReadGenRef.current) setSpReadingId(null);
      }
    },
    [api, activeProjectId],
  );

  const handleCloseSharePointDocument = useCallback(() => {
    spReadGenRef.current++;
    setSpReadItem(null);
    setSpReadContent(null);
    setSpReadingId(null);
    setSpReadError(null);
  }, []);

  useEffect(() => {
    if (!spReadItem || spReadContent === null) return;
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    panelRef.current?.scrollIntoView({ block: "nearest", behavior: reduced ? "auto" : "smooth" });
  }, [spReadItem, spReadContent]);

  useEffect(() => {
    setSpFolderStack([]);
    setConfirmingDeleteDecisionId(null);
    setDraftLink(null);
    loadDecisions();
    loadSharePoint();
    loadCalendar();
  }, [loadDecisions, loadSharePoint, loadCalendar]);

  const handleAddDecision = async () => {
    if (!activeProjectId || !title.trim() || !rationale.trim() || savingDecision) return;
    setSavingDecision(true);
    try {
      await api.recordDecision(activeProjectId, {
        title: title.trim(),
        rationale: rationale.trim(),
      });
      setTitle("");
      setRationale("");
      setDecisionMsg("Decision saved.");
      loadDecisions();
    } catch (e) {
      setDecisionMsg(`We couldn't save that decision. ${e instanceof Error ? e.message : "Try again."}`);
    } finally {
      setSavingDecision(false);
    }
  };

  // Move focus into the two-step confirm cluster when it opens (the trigger
  // button unmounts, which would otherwise drop focus to <body>).
  useEffect(() => {
    if (confirmingDeleteDecisionId) {
      document.getElementById(`confirm-delete-decision-${confirmingDeleteDecisionId}`)?.focus();
    }
  }, [confirmingDeleteDecisionId]);

  const handleDeleteDecision = async (decisionId: string) => {
    if (!activeProjectId || deletingDecisionId) return;
    setDeletingDecisionId(decisionId);
    try {
      await api.deleteDecision(activeProjectId, decisionId);
      setConfirmingDeleteDecisionId(null);
      setDecisionMsg("Decision deleted.");
      loadDecisions();
    } catch (e) {
      setDecisionMsg(`We couldn't delete that decision. ${e instanceof Error ? e.message : "Try again."}`);
    } finally {
      setDeletingDecisionId(null);
    }
  };

  /** Shared fact collection for the template draft and the AI synthesis. */
  const collectBriefingFacts = async () => {
    const projectName = projects.find((p) => p.id === activeProjectId)?.name ?? "the project";
    let statsLines: string[] = [];
    if (activeProjectId) {
      try {
        const { stats } = await api.getKanbanStats(activeProjectId);
        const byStatus = (stats as { by_status?: Record<string, number> })?.by_status;
        statsLines = byStatus
          ? Object.entries(byStatus).map(([k, v]) => `- ${k}: ${v}`)
          : ["- (board statistics unavailable)"];
      } catch {
        statsLines = ["- (board statistics unavailable)"];
      }
    }
    return {
      projectName,
      calendarLines: calendarEvents
        .slice(0, 5)
        .map(
          (ev) =>
            `- ${ev.subject}${ev.start ? ` (${new Date(ev.start).toLocaleString()}${ev.end ? ` – ${new Date(ev.end).toLocaleString()}` : ""})` : ""}`,
        ),
      statsLines,
      decisionLines: decisions.slice(0, 5).map((d) => `- ${d.title}`),
    };
  };

  const handleSynthesizeBriefing = async () => {
    if (!activeProjectId || synthesizing) return;
    const chiefSlug = projects.find((p) => p.id === activeProjectId)?.chiefAgentSlug ?? "chief-of-staff";
    const controller = new AbortController();
    synthesisAbortRef.current = controller;
    setSynthesizing(true);
    setOutlookMsg(null);
    let accumulated = "";
    try {
      const facts = await collectBriefingFacts();
      const prompt = buildBriefingSynthesisPrompt(facts);
      const run = await api.createRun({
        profileSlug: chiefSlug,
        prompt,
        sessionKey: `h365:briefing:${activeProjectId}`,
      });
      let finalText = "";
      for await (const evt of api.streamRunEvents(chiefSlug, run.runId, controller.signal)) {
        if (evt.type === "delta") {
          accumulated += evt.text;
          setDraftBody(accumulated);
        } else if (evt.type === "completed") {
          finalText = evt.outputText || accumulated;
        } else if (evt.type === "failed") {
          throw new Error(evt.error || "Synthesis run failed.");
        }
      }
      const body = (finalText || accumulated).trim();
      if (!body) throw new Error("Synthesis returned no text. Try again or use Generate Briefing Draft.");
      setDraftBody(body);
      if (!draftSubject.trim()) setDraftSubject(`Executive briefing: ${facts.projectName}`);
      setOutlookMsg("Synthesized briefing ready. Review before saving the Outlook draft.");
    } catch (e) {
      if (controller.signal.aborted) {
        if (accumulated.trim()) setDraftBody(accumulated);
        setOutlookMsg("Synthesis stopped.");
      } else {
        setOutlookMsg(e instanceof Error ? e.message : "Synthesis failed. Try Generate Briefing Draft instead.");
      }
    } finally {
      synthesisAbortRef.current = null;
      setSynthesizing(false);
    }
  };

  const loadingBlock = (label: string) => (
    <div role="status" aria-label={label} style={{ display: "flex", flexDirection: "column", gap: "8px" }}>
      {[0, 1, 2].map((n) => (
        <Skeleton key={`${label}-skeleton-${n}`} aria-hidden="true">
          <SkeletonItem style={{ height: "48px", width: "100%" }} />
        </Skeleton>
      ))}
      <Caption1 className={styles.subtle}>{label}…</Caption1>
    </div>
  );

  return (
    <div className={styles.page}>
      <PageHeader
        title="Knowledge & Microsoft 365"
        titleAccent="Microsoft 365"
        subtitle="Project decision logs, SharePoint document publishing, and Outlook executive briefings."
      />

      {graphError && (
        <div role="alert" className={styles.banner}>
          <div className={styles.bannerRow}>
            <Text size={300} style={{ color: tokens.colorPaletteRedForeground1 }}>
              {graphAuthError ? "We couldn't connect to Microsoft 365." : "Microsoft 365 content unavailable."}
            </Text>
            {graphAuthError && onConnectMicrosoft365 && (
              <Button size="small" appearance="primary" className={styles.actionBtn} onClick={onConnectMicrosoft365}>
                Connect Microsoft 365
              </Button>
            )}
            <Button
              size="small"
              appearance="secondary"
              className={styles.actionBtn}
              onClick={() => {
                loadSharePoint(spFolderStack.at(-1)?.id);
                loadCalendar();
              }}
            >
              Retry
            </Button>
          </div>
          <details>
            <summary className={styles.detailsSummary}>Details</summary>
            <Caption1 className={styles.subtle}>{graphError.message}</Caption1>
          </details>
        </div>
      )}
      {decisionsError && (
        <div role="alert" className={styles.banner}>
          <div className={styles.bannerRow}>
            <Text size={300} style={{ color: tokens.colorPaletteRedForeground1 }}>
              We couldn't load decisions.
            </Text>
            <Button size="small" appearance="secondary" className={styles.actionBtn} onClick={loadDecisions}>
              Retry
            </Button>
          </div>
          <details>
            <summary className={styles.detailsSummary}>Details</summary>
            <Caption1 className={styles.subtle}>{decisionsError}</Caption1>
          </details>
        </div>
      )}

      {projects.length > 0 && (
        <div style={{ display: "flex", gap: "6px", flexWrap: "wrap" }}>
          {projects.map((p) => (
            <Button
              key={p.id}
              size="small"
              className={styles.actionBtn}
              appearance={activeProjectId === p.id ? "primary" : "outline"}
              aria-pressed={activeProjectId === p.id}
              onClick={() => {
                setProjectId(p.id);
                setDecisionsLoaded(false);
                setSpLoaded(false);
                spReadGenRef.current++;
                setSpReadItem(null);
                setSpReadContent(null);
                setSpReadingId(null);
                setSpReadError(null);
              }}
            >
              {p.name}
            </Button>
          ))}
        </div>
      )}

      <div className={styles.tabsWrap}>
        <TabList
          size="small"
          selectedValue={tab}
          onTabSelect={(_ev, d) => setTab(d.value as "decisions" | "sharepoint" | "outlook" | "workiq")}
          aria-label="Knowledge tabs"
        >
          <Tab id="knowledge-tab-decisions" value="decisions" icon={<BookOpenRegular />}>
            Decision Log <span data-tab-count>({decisions.length})</span>
          </Tab>
          <Tab id="knowledge-tab-sharepoint" value="sharepoint" icon={<DocumentRegular />}>
            SharePoint <span data-tab-count>({spFiles.length})</span>
          </Tab>
          <Tab id="knowledge-tab-outlook" value="outlook" icon={<CalendarRegular />}>
            Calendar & Outlook <span data-tab-count>({calendarEvents.length})</span>
          </Tab>
          <Tab id="knowledge-tab-workiq" value="workiq" icon={<SparkleRegular />}>
            Work IQ &amp; M365
          </Tab>
        </TabList>
      </div>

      <div role="tabpanel" id="knowledge-tabpanel" aria-labelledby={`knowledge-tab-${tab}`} className={styles.tabPanel}>
        {tab === "decisions" && (
          <>
            {activeProjectId && decisionsLoaded && decisions.length === 0 && (
              <EmptyState
                icon={<BookOpenRegular />}
                title="No decisions recorded yet"
                description="Decisions you record below appear here with their rationale, so the team and future agents can see why things were decided."
              />
            )}
            {activeProjectId ? (
              <div className={styles.form}>
                <Text weight="semibold" size={300}>
                  Record a project decision
                </Text>
                <Caption1 className={styles.subtle}>
                  Keep the title short. The rationale records why: the trade-offs and where the evidence came from.
                </Caption1>
                <label htmlFor="decision-title" className={styles.fieldLabel}>
                  Decision title (required)
                </label>
                <Input
                  id="decision-title"
                  required
                  className={styles.textInput}
                  aria-label="Decision title"
                  placeholder="Decision title (e.g. Tailscale ingress)"
                  value={title}
                  onChange={(_ev, d) => setTitle(d.value)}
                />
                <label htmlFor="decision-rationale" className={styles.fieldLabel}>
                  Rationale (required)
                </label>
                <Textarea
                  id="decision-rationale"
                  required
                  aria-label="Decision rationale"
                  placeholder="Rationale, trade-offs, and provenance…"
                  value={rationale}
                  onChange={(_ev, d) => setRationale(d.value)}
                />
                <div style={{ display: "flex", gap: "8px", alignItems: "center", flexWrap: "wrap" }}>
                  <Button
                    appearance="primary"
                    size="small"
                    className={styles.actionBtn}
                    disabled={savingDecision || !title.trim() || !rationale.trim()}
                    onClick={() => void handleAddDecision()}
                  >
                    Save decision
                  </Button>
                  {decisionMsg &&
                    (() => {
                      const isDecisionError = decisionMsg.startsWith("We couldn't");
                      return (
                        <Text
                          size={300}
                          role={isDecisionError ? "alert" : "status"}
                          style={isDecisionError ? { color: tokens.colorPaletteRedForeground1 } : undefined}
                        >
                          {decisionMsg}
                        </Text>
                      );
                    })()}
                </div>
              </div>
            ) : (
              <EmptyState
                icon={<BookOpenRegular />}
                title="No project selected"
                description="Import or create a project in Projects to start recording decisions."
              />
            )}

            {activeProjectId && !decisionsLoaded ? (
              loadingBlock("Loading decisions")
            ) : decisions.length === 0 ? null : (
              <div className={styles.list}>
                <Input
                  aria-label="Search decisions"
                  placeholder="Search decisions by title or rationale…"
                  value={decisionQuery}
                  onChange={(_ev, d) => setDecisionQuery(d.value)}
                  style={{ maxWidth: "420px" }}
                />
                {decisions
                  .filter((dec) =>
                    decisionQuery.trim()
                      ? `${dec.title} ${dec.rationale}`.toLowerCase().includes(decisionQuery.trim().toLowerCase())
                      : true,
                  )
                  .map((dec, index) => (
                    <div key={dec.id} className={`${styles.row} ${styles.mountIn} ${mountStagger[index % 4]}`}>
                      <div style={{ display: "flex", justifyContent: "space-between", gap: "8px", flexWrap: "wrap" }}>
                        <Text weight="semibold" size={300}>
                          {dec.title}
                        </Text>
                        <Caption1 className={`${styles.subtle} ${styles.nums}`}>
                          {new Date(dec.createdAt).toLocaleString()}
                        </Caption1>
                      </div>
                      <Text size={300}>{dec.rationale}</Text>
                      {dec.sourceUrl && (
                        <Caption1>
                          <a
                            href={dec.sourceUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            className={styles.inlineLink}
                            aria-label={`Open source for “${dec.title}” in a new tab`}
                          >
                            Source
                          </a>
                        </Caption1>
                      )}
                      {confirmingDeleteDecisionId === dec.id ? (
                        <div className={styles.bannerRow}>
                          <Text size={300}>Delete this decision? This can’t be undone.</Text>
                          <Button
                            size="small"
                            appearance="primary"
                            className={styles.actionBtn}
                            id={`confirm-delete-decision-${dec.id}`}
                            disabled={deletingDecisionId === dec.id}
                            onClick={() => void handleDeleteDecision(dec.id)}
                          >
                            {deletingDecisionId === dec.id ? "Deleting…" : "Confirm delete"}
                          </Button>
                          <Button
                            size="small"
                            appearance="subtle"
                            className={styles.actionBtn}
                            disabled={deletingDecisionId === dec.id}
                            onClick={() => {
                              setConfirmingDeleteDecisionId(null);
                              // Restore focus to the trigger that opened the confirm.
                              window.setTimeout(() => {
                                document.getElementById(`delete-decision-${dec.id}`)?.focus();
                              }, 0);
                            }}
                          >
                            Cancel
                          </Button>
                        </div>
                      ) : (
                        <div>
                          <Button
                            appearance="subtle"
                            size="small"
                            className={styles.actionBtn}
                            id={`delete-decision-${dec.id}`}
                            icon={<DeleteRegular />}
                            aria-label={`Delete decision ${dec.title}`}
                            onClick={() => setConfirmingDeleteDecisionId(dec.id)}
                          >
                            Delete
                          </Button>
                        </div>
                      )}
                    </div>
                  ))}
                {decisionQuery.trim() &&
                  decisions.filter((dec) =>
                    `${dec.title} ${dec.rationale}`.toLowerCase().includes(decisionQuery.trim().toLowerCase()),
                  ).length === 0 && (
                    <Caption1 className={styles.subtle} role="status">
                      No decisions match “{decisionQuery.trim()}”. Clear the search to see all {decisions.length}.
                    </Caption1>
                  )}
              </div>
            )}
          </>
        )}

        {tab === "sharepoint" && (
          <div style={{ display: "flex", flexDirection: "column", gap: "16px" }}>
            <div className={styles.form}>
              <Text weight="semibold" size={300}>
                Publish Markdown document to SharePoint
              </Text>
              <Caption1 className={styles.subtle}>
                Publishes to this project's SharePoint library. Only publish finalized briefs.
              </Caption1>
              <Input
                className={styles.textInput}
                aria-label="SharePoint file name"
                placeholder="File name (e.g. architecture-brief.md)"
                value={spDocName}
                onChange={(_ev, d) => setSpDocName(d.value)}
              />
              <Textarea
                aria-label="SharePoint document content"
                rows={5}
                placeholder="Markdown content..."
                value={spDocContent}
                onChange={(_ev, d) => setSpDocContent(d.value)}
              />
              <div style={{ display: "flex", gap: "8px", alignItems: "center", flexWrap: "wrap" }}>
                <Button
                  appearance="primary"
                  size="small"
                  className={styles.actionBtn}
                  aria-describedby={!canWriteM365 ? "sp-owner-hint" : undefined}
                  disabled={
                    publishingSp || !canWriteM365 || !activeProjectId || !spDocName.trim() || !spDocContent.trim()
                  }
                  onClick={() => {
                    if (publishingSp) return;
                    setPublishingSp(true);
                    void api
                      .publishSharePointDocument(
                        activeProjectId,
                        [...spFolderStack.map((f) => f.name), spDocName.trim()].join("/"),
                        spDocContent,
                      )
                      .then(() => {
                        setSpMsg("Published to SharePoint.");
                        setSpDocContent("");
                        return api.listProjectSharePointFiles(activeProjectId, spFolderStack.at(-1)?.id);
                      })
                      .then((res) => {
                        if (activeProjectIdRef.current === activeProjectId) {
                          setSpFiles(res.documents);
                          setSpTruncated(res.truncated);
                        }
                      })
                      .catch((e) =>
                        setSpMsg(
                          `We couldn't publish to SharePoint. ${
                            e instanceof Error
                              ? e.message
                              : "SharePoint publish requires delegated Graph token & bound SharePoint Site ID"
                          }`,
                        ),
                      )
                      .finally(() => setPublishingSp(false));
                  }}
                >
                  Publish to SharePoint
                </Button>
                {spMsg &&
                  (() => {
                    const isSpError = spMsg.startsWith("We couldn't");
                    return (
                      <Caption1
                        className={styles.subtle}
                        role={isSpError ? "alert" : "status"}
                        style={isSpError ? { color: tokens.colorPaletteRedForeground1 } : undefined}
                      >
                        {spMsg}
                      </Caption1>
                    );
                  })()}
                {!canWriteM365 && (
                  <Caption1 className={styles.subtle} id="sp-owner-hint">
                    Owner role required for Microsoft 365 writes.
                  </Caption1>
                )}
              </div>
            </div>

            {sharePointError ? null : !spLoaded ? (
              loadingBlock("Loading SharePoint files")
            ) : spFiles.length === 0 ? (
              <EmptyState
                icon={<DocumentRegular />}
                title="No SharePoint files listed"
                description="Bind a SharePoint Site ID in Project Settings and grant delegated Graph permissions to browse project libraries."
              />
            ) : (
              <div className={styles.list}>
                {spFolderStack.length > 0 && (
                  <div style={{ display: "flex", alignItems: "center", gap: "8px", flexWrap: "wrap" }}>
                    <Button
                      appearance="subtle"
                      size="small"
                      className={styles.actionBtn}
                      aria-label={
                        spFolderStack.at(-2)
                          ? `Back to ${spFolderStack.at(-2)?.name}`
                          : "Back to SharePoint root folder"
                      }
                      onClick={() => {
                        const parent = spFolderStack.at(-2);
                        setSpFolderStack((prev) => prev.slice(0, -1));
                        loadSharePoint(parent?.id);
                      }}
                    >
                      Back
                    </Button>
                    <Caption1 className={styles.subtle} style={{ overflowWrap: "anywhere", minWidth: 0 }}>
                      {spFolderStack.map((f) => f.name).join(" / ")}
                    </Caption1>
                  </div>
                )}
                {spTruncated && (
                  <Caption1 className={styles.subtle} role="status">
                    Showing the first 1,000 items. The full folder listing was truncated.
                  </Caption1>
                )}
                {spFiles.map((f) => (
                  <div key={f.id} className={styles.row} aria-busy={spReadingId === f.id ? true : undefined}>
                    {f.isFolder ? (
                      <Button
                        appearance="subtle"
                        size="small"
                        className={styles.fileButton}
                        icon={<FolderRegular />}
                        aria-label={`Open folder ${f.name}`}
                        onClick={() => {
                          setSpFolderStack((prev) => [...prev, { id: f.id, name: f.name }]);
                          loadSharePoint(f.id);
                        }}
                      >
                        <span className={styles.fileButtonContent}>
                          <Text weight="medium" size={300}>
                            {f.name}
                          </Text>
                          <Caption1 className={styles.subtle}>Folder</Caption1>
                        </span>
                      </Button>
                    ) : (
                      <>
                        <Button
                          appearance="subtle"
                          size="small"
                          className={styles.fileButton}
                          aria-label={`Read document ${f.name}`}
                          disabled={spReadingId === f.id}
                          onClick={() => void handleReadSharePointFile(f)}
                        >
                          <span className={styles.fileButtonContent}>
                            <Text weight="medium" size={300}>
                              {f.name}
                            </Text>
                            {f.lastModifiedDateTime && (
                              <Caption1 className={`${styles.subtle} ${styles.nums}`}>
                                Modified {new Date(f.lastModifiedDateTime).toLocaleString()}
                              </Caption1>
                            )}
                          </span>
                        </Button>
                        {spReadingId === f.id && (
                          <div role="status" style={{ display: "flex", gap: "8px", alignItems: "center" }}>
                            <Spinner size="tiny" />
                            <Caption1 className={styles.subtle}>Reading document…</Caption1>
                          </div>
                        )}
                        {f.webUrl && (
                          <Caption1>
                            <a
                              href={f.webUrl}
                              target="_blank"
                              rel="noopener noreferrer"
                              className={styles.inlineLink}
                              aria-label={`Open ${f.name} in SharePoint in a new tab`}
                            >
                              Open in SharePoint
                            </a>
                          </Caption1>
                        )}
                      </>
                    )}
                  </div>
                ))}
              </div>
            )}

            {spReadError && spReadItem && (
              <div role="alert" className={styles.banner}>
                <div className={styles.bannerRow}>
                  <Text size={300} style={{ color: tokens.colorPaletteRedForeground1 }}>
                    {spReadError.headline}
                  </Text>
                  <Button
                    size="small"
                    appearance="secondary"
                    className={styles.actionBtn}
                    disabled={spReadingId === spReadItem.id}
                    onClick={() => void handleReadSharePointFile(spReadItem)}
                  >
                    Retry
                  </Button>
                  <div className={styles.bannerRow}>
                    {activeProjectId && (
                      <Button
                        size="small"
                        appearance="secondary"
                        className={styles.actionBtn}
                        disabled={spVersionsBusy}
                        onClick={() => {
                          setSpVersionsBusy(true);
                          void api
                            .listProjectSharePointItemVersions(activeProjectId, spReadItem.id)
                            .then((r) => setSpVersions(r.versions ?? []))
                            .catch(() => setSpVersions([]))
                            .finally(() => setSpVersionsBusy(false));
                        }}
                      >
                        {spVersionsBusy ? "Loading versions…" : "Version History"}
                      </Button>
                    )}
                    <Button
                      size="small"
                      appearance="subtle"
                      className={styles.actionBtn}
                      onClick={() => {
                        setSpVersions([]);
                        handleCloseSharePointDocument();
                      }}
                    >
                      Close
                    </Button>
                  </div>
                </div>
                {spVersions.length > 0 && (
                  <section className={styles.list} aria-label="Document version history">
                    {spVersions.map((v) => (
                      <Caption1 key={String(v.id ?? "")} className={styles.subtle}>
                        v{String(v.id ?? "")} · {String(v.lastModifiedDateTime ?? "")} ·{" "}
                        {String(v.lastModifiedBy ?? "unknown")} ({String(v.size ?? 0)} B)
                      </Caption1>
                    ))}
                  </section>
                )}
                <details>
                  <summary className={styles.detailsSummary}>Details</summary>
                  <Caption1 className={styles.subtle}>{spReadError.message}</Caption1>
                </details>
              </div>
            )}

            {spReadItem && spReadContent !== null && (
              <section
                ref={panelRef}
                aria-label={`Document content for ${spReadItem.name}`}
                className={styles.docPanel}
              >
                <div className={styles.docHeader}>
                  <div className={styles.docTitle}>
                    <Text size={200} weight="semibold" className={styles.subtle}>
                      Document content (untrusted)
                    </Text>
                    <Text weight="semibold" size={300}>
                      {spReadItem.name}
                    </Text>
                  </div>
                  <div className={styles.bannerRow}>
                    {activeProjectId && (
                      <Button
                        size="small"
                        appearance="secondary"
                        className={styles.actionBtn}
                        disabled={spVersionsBusy}
                        onClick={() => {
                          setSpVersionsBusy(true);
                          void api
                            .listProjectSharePointItemVersions(activeProjectId, spReadItem.id)
                            .then((r) => setSpVersions(r.versions ?? []))
                            .catch(() => setSpVersions([]))
                            .finally(() => setSpVersionsBusy(false));
                        }}
                      >
                        {spVersionsBusy ? "Loading versions…" : "Version History"}
                      </Button>
                    )}
                    <Button
                      size="small"
                      appearance="subtle"
                      className={styles.actionBtn}
                      onClick={() => {
                        setSpVersions([]);
                        handleCloseSharePointDocument();
                      }}
                    >
                      Close
                    </Button>
                  </div>
                </div>
                {spVersions.length > 0 && (
                  <section className={styles.list} aria-label="Document version history">
                    {spVersions.map((v) => (
                      <Caption1 key={String(v.id ?? "")} className={styles.subtle}>
                        v{String(v.id ?? "")} · {String(v.lastModifiedDateTime ?? "")} ·{" "}
                        {String(v.lastModifiedBy ?? "unknown")} ({String(v.size ?? 0)} B)
                      </Caption1>
                    ))}
                  </section>
                )}
                {/* biome-ignore lint/a11y/noNoninteractiveTabindex: scrollable document region must be keyboard-focusable to scroll */}
                <section tabIndex={0} aria-label="Document content" className={styles.docBody}>
                  <pre style={{ margin: 0, font: "inherit" }}>{spReadContent}</pre>
                </section>
              </section>
            )}
          </div>
        )}

        {tab === "outlook" && (
          <div style={{ display: "flex", flexDirection: "column", gap: "16px" }}>
            <div className={styles.form}>
              <Text weight="semibold" size={300}>
                Create Outlook executive briefing draft
              </Text>
              <Caption1 className={styles.subtle}>
                Drafts are saved to Outlook and never auto-sent. Add recipients, review the text, then save.
              </Caption1>
              <Input
                className={styles.textInput}
                aria-label="Email recipients"
                placeholder="Recipients (comma-separated emails)"
                value={draftTo}
                onChange={(_ev, d) => setDraftTo(d.value)}
              />
              <Input
                className={styles.textInput}
                aria-label="Email subject"
                placeholder="Email subject"
                value={draftSubject}
                onChange={(_ev, d) => setDraftSubject(d.value)}
              />
              <Textarea
                aria-label="Briefing summary"
                rows={5}
                placeholder="Briefing summary..."
                value={draftBody}
                onChange={(_ev, d) => setDraftBody(d.value)}
              />
              <div style={{ display: "flex", gap: "8px", alignItems: "center", flexWrap: "wrap" }}>
                <Button
                  appearance="primary"
                  size="small"
                  className={styles.actionBtn}
                  icon={<MailRegular />}
                  aria-describedby={!canWriteM365 ? "outlook-owner-hint" : undefined}
                  disabled={
                    savingOutlookDraft ||
                    !canWriteM365 ||
                    !activeProjectId ||
                    !draftSubject.trim() ||
                    !draftBody.trim() ||
                    !draftTo
                      .split(",")
                      .map((s) => s.trim())
                      .filter(Boolean).length
                  }
                  onClick={() => {
                    if (savingOutlookDraft || !canWriteM365) return;
                    setSavingOutlookDraft(true);
                    setDraftLink(null);
                    void api
                      .createOutlookDraft(
                        activeProjectId,
                        draftSubject.trim(),
                        draftBody.trim(),
                        draftTo
                          .split(",")
                          .map((s) => s.trim())
                          .filter(Boolean),
                      )
                      .then((draft) => {
                        setOutlookMsg("Saved draft to Outlook (never auto-sent).");
                        if (draft.webLink) setDraftLink(draft.webLink);
                        setDraftSubject("");
                        setDraftBody("");
                      })
                      .catch((e) =>
                        setOutlookMsg(
                          `We couldn't save that draft. ${
                            e instanceof Error ? e.message : "Outlook draft requires delegated Mail.ReadWrite token"
                          }`,
                        ),
                      )
                      .finally(() => setSavingOutlookDraft(false));
                  }}
                >
                  Save Outlook draft
                </Button>
                <Button
                  appearance="outline"
                  size="small"
                  className={styles.actionBtn}
                  onClick={async () => {
                    const { projectName, calendarLines, statsLines, decisionLines } = await collectBriefingFacts();
                    const lines: string[] = [
                      `Executive briefing: ${projectName} (${new Date().toLocaleDateString()})`,
                      "",
                      `Upcoming calendar (${calendarEvents.length}):`,
                      ...(calendarLines.length ? calendarLines : ["- (none scheduled)"]),
                      "",
                      `Kanban board status:`,
                      ...statsLines,
                      "",
                      `Recent decisions (${decisions.length} loaded):`,
                      ...(decisionLines.length ? decisionLines : ["- (none recorded yet)"]),
                      "",
                      "Status: prepared from Hermes 365 workspace data (calendar + decision log). Review before sending.",
                    ];
                    setDraftSubject(`Executive briefing: ${projectName}`);
                    setDraftBody(lines.join("\n"));
                    setOutlookMsg(
                      "Briefing draft composed from calendar, Kanban stats, and decision log. Review, add recipients, then Save Outlook draft.",
                    );
                  }}
                >
                  Generate Briefing Draft
                </Button>
                <Button
                  appearance="outline"
                  size="small"
                  className={styles.actionBtn}
                  disabled={!activeProjectId || synthesizing}
                  onClick={() => void handleSynthesizeBriefing()}
                >
                  {synthesizing ? "Synthesizing…" : "Synthesize with AI"}
                </Button>
                {synthesizing && (
                  <Button
                    appearance="subtle"
                    size="small"
                    className={styles.actionBtn}
                    onClick={() => synthesisAbortRef.current?.abort()}
                  >
                    Stop
                  </Button>
                )}
                {outlookMsg &&
                  (() => {
                    const isOutlookError = outlookMsg.startsWith("We couldn't");
                    return (
                      <Caption1
                        className={styles.subtle}
                        role={isOutlookError ? "alert" : "status"}
                        style={isOutlookError ? { color: tokens.colorPaletteRedForeground1 } : undefined}
                      >
                        {outlookMsg}
                      </Caption1>
                    );
                  })()}
                {draftLink && (
                  <Caption1>
                    <a href={draftLink} target="_blank" rel="noopener noreferrer" className={styles.inlineLink}>
                      Open draft in Outlook
                    </a>
                  </Caption1>
                )}
                {!canWriteM365 && (
                  <Caption1 className={styles.subtle} id="outlook-owner-hint">
                    Owner role required for Microsoft 365 writes.
                  </Caption1>
                )}
              </div>
            </div>

            {calendarError ? (
              <div role="alert" className={styles.banner}>
                <div className={styles.bannerRow}>
                  <Text size={300} style={{ color: tokens.colorPaletteRedForeground1 }}>
                    We couldn't load your calendar.
                  </Text>
                  {calendarError.auth && onConnectMicrosoft365 && (
                    <Button
                      size="small"
                      appearance="primary"
                      className={styles.actionBtn}
                      onClick={onConnectMicrosoft365}
                    >
                      Connect Microsoft 365
                    </Button>
                  )}
                  <Button size="small" appearance="secondary" className={styles.actionBtn} onClick={loadCalendar}>
                    Retry
                  </Button>
                </div>
                <details>
                  <summary className={styles.detailsSummary}>Details</summary>
                  <Caption1 className={styles.subtle}>{calendarError.message}</Caption1>
                </details>
              </div>
            ) : !calendarLoaded ? (
              loadingBlock("Loading calendar")
            ) : calendarEvents.length === 0 ? (
              <EmptyState
                icon={<CalendarRegular />}
                title="No upcoming calendar events"
                description="Grant Calendars.Read delegated Graph access to view upcoming meetings for prep."
              />
            ) : (
              <div className={styles.list}>
                {calendarTruncated && (
                  <Caption1 className={styles.subtle} role="status">
                    Showing the first {calendarEvents.length} upcoming events — more are scheduled in the next 30 days.
                  </Caption1>
                )}
                {calendarEvents.map((ev) => (
                  <div key={ev.id} className={styles.row}>
                    <Text weight="medium" size={300}>
                      {ev.webLink ? (
                        <a href={ev.webLink} target="_blank" rel="noopener noreferrer" className={styles.inlineLink}>
                          {ev.subject}
                        </a>
                      ) : (
                        ev.subject
                      )}
                    </Text>
                    {ev.start && (
                      <Caption1 className={`${styles.subtle} ${styles.nums}`}>
                        {new Date(ev.start).toLocaleString()}
                        {ev.end && <> – {new Date(ev.end).toLocaleString()}</>}
                      </Caption1>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
        {tab === "workiq" && (
          <WorkIQAndM365Panel api={api} activeProjectId={activeProjectId} onConnectWorkIQ={onConnectWorkIQ} />
        )}
      </div>
    </div>
  );
}
