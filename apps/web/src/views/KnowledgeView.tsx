import { useEffect, useState } from "react";
import {
  Button,
  Caption1,
  Input,
  makeStyles,
  Tab,
  TabList,
  Text,
  Textarea,
  tokens,
} from "@fluentui/react-components";
import { BookOpenRegular, CalendarRegular, DocumentRegular, MailRegular } from "@fluentui/react-icons";
import type { ProjectContext } from "@hermes365/contracts";
import { EmptyState, PageHeader } from "@hermes365/ui";
import type { Hermes365ApiClient } from "../api/client.js";

const useStyles = makeStyles({
  page: {
    display: "flex",
    flexDirection: "column",
    gap: "20px",
    padding: "24px 32px 32px",
    maxWidth: "1020px",
    margin: "0 auto",
  },
  tabsWrap: {
    borderBottom: `1px solid ${tokens.colorNeutralStroke2}`,
  },
  list: {
    display: "flex",
    flexDirection: "column",
  },
  row: {
    padding: "12px 10px",
    borderBottom: `1px solid ${tokens.colorNeutralStroke2}`,
    display: "flex",
    flexDirection: "column",
    gap: "4px",
  },
  form: {
    display: "flex",
    flexDirection: "column",
    gap: "10px",
    padding: "16px",
    borderRadius: tokens.borderRadiusLarge,
    backgroundColor: tokens.colorNeutralBackground2,
  },
  subtle: { color: tokens.colorNeutralForeground3 },
});

export interface KnowledgeViewProps {
  projects: ProjectContext[];
  api: Hermes365ApiClient;
}

export function KnowledgeView({ projects, api }: KnowledgeViewProps) {
  const styles = useStyles();
  const [tab, setTab] = useState<"decisions" | "sharepoint" | "outlook">("decisions");
  const [projectId, setProjectId] = useState<string>(projects[0]?.id ?? "");
  const [decisions, setDecisions] = useState<
    Array<{ id: string; title: string; rationale: string; sourceUrl: string | null; createdAt: string }>
  >([]);
  const [title, setTitle] = useState("");
  const [rationale, setRationale] = useState("");

  // SharePoint state
  const [spFiles, setSpFiles] = useState<Array<{ id: string; name: string; webUrl?: string; lastModifiedDateTime?: string }>>([]);
  const [spDocName, setSpDocName] = useState("executive-brief.md");
  const [spDocContent, setSpDocContent] = useState("");
  const [spMsg, setSpMsg] = useState<string | null>(null);

  // Outlook & Calendar state
  const [calendarEvents, setCalendarEvents] = useState<Array<{ id: string; subject: string; start?: { dateTime: string }; webLink?: string }>>([]);
  const [draftTo, setDraftTo] = useState("");
  const [draftSubject, setDraftSubject] = useState("");
  const [draftBody, setDraftBody] = useState("");
  const [outlookMsg, setOutlookMsg] = useState<string | null>(null);

  const activeProjectId = projectId || projects[0]?.id || "";

  const loadDecisions = () => {
    if (!activeProjectId) return;
    void api.listDecisions(activeProjectId).then(setDecisions).catch(() => setDecisions([]));
  };

  useEffect(() => {
    loadDecisions();
    if (activeProjectId) {
      void api.listProjectSharePointFiles(activeProjectId).then(setSpFiles).catch(() => setSpFiles([]));
    }
    void api.listUpcomingCalendar().then(setCalendarEvents).catch(() => setCalendarEvents([]));
  }, [activeProjectId]);

  const handleAddDecision = async () => {
    if (!activeProjectId || !title.trim() || !rationale.trim()) return;
    await api.recordDecision(activeProjectId, {
      title: title.trim(),
      rationale: rationale.trim(),
    });
    setTitle("");
    setRationale("");
    loadDecisions();
  };

  return (
    <div className={styles.page}>
      <PageHeader
        title="Knowledge & Microsoft 365"
        subtitle="Project decision logs, SharePoint document publishing, and Outlook executive briefings."
      />

      {projects.length > 0 && (
        <div style={{ display: "flex", gap: "6px", flexWrap: "wrap" }}>
          {projects.map((p) => (
            <Button
              key={p.id}
              size="small"
              appearance={activeProjectId === p.id ? "primary" : "subtle"}
              onClick={() => setProjectId(p.id)}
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
          onTabSelect={(_ev, d) => setTab(d.value as "decisions" | "sharepoint" | "outlook")}
          aria-label="Knowledge tabs"
        >
          <Tab value="decisions" icon={<BookOpenRegular />}>
            Decision Log ({decisions.length})
          </Tab>
          <Tab value="sharepoint" icon={<DocumentRegular />}>
            SharePoint ({spFiles.length})
          </Tab>
          <Tab value="outlook" icon={<CalendarRegular />}>
            Calendar & Outlook ({calendarEvents.length})
          </Tab>
        </TabList>
      </div>

      {tab === "decisions" && (
        <>
          {activeProjectId ? (
            <div className={styles.form}>
              <Text weight="semibold" size={300}>
                Record a project decision
              </Text>
              <Input
                placeholder="Decision title (e.g. Use Tailscale Funnel for ingress)"
                value={title}
                onChange={(_ev, d) => setTitle(d.value)}
              />
              <Textarea
                placeholder="Rationale, trade-offs, and provenance..."
                value={rationale}
                onChange={(_ev, d) => setRationale(d.value)}
              />
              <div>
                <Button
                  appearance="primary"
                  size="small"
                  disabled={!title.trim() || !rationale.trim()}
                  onClick={() => void handleAddDecision()}
                >
                  Save decision
                </Button>
              </div>
            </div>
          ) : (
            <EmptyState
              icon={<BookOpenRegular />}
              title="No project selected"
              description="Import or create a project in Projects to start recording decisions."
            />
          )}

          {decisions.length > 0 && (
            <div className={styles.list}>
              {decisions.map((dec) => (
                <div key={dec.id} className={styles.row}>
                  <div style={{ display: "flex", justifyContent: "space-between", gap: "8px" }}>
                    <Text weight="semibold" size={300}>
                      {dec.title}
                    </Text>
                    <Caption1 className={styles.subtle}>
                      {new Date(dec.createdAt).toLocaleString()}
                    </Caption1>
                  </div>
                  <Text size={300}>{dec.rationale}</Text>
                </div>
              ))}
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
            <Input
              placeholder="File name (e.g. architecture-brief.md)"
              value={spDocName}
              onChange={(_ev, d) => setSpDocName(d.value)}
            />
            <Textarea
              rows={5}
              placeholder="Markdown content..."
              value={spDocContent}
              onChange={(_ev, d) => setSpDocContent(d.value)}
            />
            <div style={{ display: "flex", gap: "8px", alignItems: "center" }}>
              <Button
                appearance="primary"
                size="small"
                disabled={!activeProjectId || !spDocName.trim() || !spDocContent.trim()}
                onClick={() =>
                  void api
                    .publishSharePointDocument(activeProjectId, spDocName.trim(), spDocContent)
                    .then(() => {
                      setSpMsg("Published to SharePoint.");
                      setSpDocContent("");
                      return api.listProjectSharePointFiles(activeProjectId);
                    })
                    .then(setSpFiles)
                    .catch((e) => setSpMsg(e instanceof Error ? e.message : "SharePoint publish requires delegated Graph token & bound SharePoint Site ID"))
                }
              >
                Publish to SharePoint
              </Button>
              {spMsg && <Caption1 className={styles.subtle}>{spMsg}</Caption1>}
            </div>
          </div>

          {spFiles.length === 0 ? (
            <EmptyState
              icon={<DocumentRegular />}
              title="No SharePoint files listed"
              description="Bind a SharePoint Site ID in Project Settings and grant delegated Graph permissions to browse project libraries."
            />
          ) : (
            <div className={styles.list}>
              {spFiles.map((f) => (
                <div key={f.id} className={styles.row}>
                  <Text weight="medium" size={300}>
                    {f.webUrl ? (
                      <a href={f.webUrl} target="_blank" rel="noopener noreferrer" style={{ color: tokens.colorBrandForegroundLink }}>
                        {f.name}
                      </a>
                    ) : (
                      f.name
                    )}
                  </Text>
                  {f.lastModifiedDateTime && (
                    <Caption1 className={styles.subtle}>
                      Modified {new Date(f.lastModifiedDateTime).toLocaleString()}
                    </Caption1>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {tab === "outlook" && (
        <div style={{ display: "flex", flexDirection: "column", gap: "16px" }}>
          <div className={styles.form}>
            <Text weight="semibold" size={300}>
              Create Outlook executive briefing draft
            </Text>
            <Input
              placeholder="Recipients (comma-separated emails)"
              value={draftTo}
              onChange={(_ev, d) => setDraftTo(d.value)}
            />
            <Input
              placeholder="Email subject"
              value={draftSubject}
              onChange={(_ev, d) => setDraftSubject(d.value)}
            />
            <Textarea
              rows={5}
              placeholder="Briefing summary..."
              value={draftBody}
              onChange={(_ev, d) => setDraftBody(d.value)}
            />
            <div style={{ display: "flex", gap: "8px", alignItems: "center" }}>
              <Button
                appearance="primary"
                size="small"
                icon={<MailRegular />}
                disabled={!activeProjectId || !draftSubject.trim() || !draftBody.trim()}
                onClick={() =>
                  void api
                    .createOutlookDraft(
                      activeProjectId,
                      draftSubject.trim(),
                      draftBody.trim(),
                      draftTo
                        .split(",")
                        .map((s) => s.trim())
                        .filter(Boolean)
                    )
                    .then(() => {
                      setOutlookMsg("Saved draft to Outlook (never auto-sent).");
                      setDraftSubject("");
                      setDraftBody("");
                    })
                    .catch((e) => setOutlookMsg(e instanceof Error ? e.message : "Outlook draft requires delegated Mail.ReadWrite token"))
                }
              >
                Save Outlook draft
              </Button>
              {outlookMsg && <Caption1 className={styles.subtle}>{outlookMsg}</Caption1>}
            </div>
          </div>

          {calendarEvents.length === 0 ? (
            <EmptyState
              icon={<CalendarRegular />}
              title="No upcoming calendar events"
              description="Grant Calendars.Read delegated Graph access to view upcoming meetings for prep."
            />
          ) : (
            <div className={styles.list}>
              {calendarEvents.map((ev) => (
                <div key={ev.id} className={styles.row}>
                  <Text weight="medium" size={300}>{ev.subject}</Text>
                  {ev.start?.dateTime && (
                    <Caption1 className={styles.subtle}>
                      {new Date(ev.start.dateTime).toLocaleString()}
                    </Caption1>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
