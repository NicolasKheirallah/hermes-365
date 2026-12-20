import {
  Button,
  Caption1,
  Checkbox,
  Input,
  makeStyles,
  Spinner,
  Text,
  Textarea,
  tokens,
} from "@fluentui/react-components";
import {
  CalendarRegular,
  CheckmarkCircleRegular,
  DocumentRegular,
  MailRegular,
  SearchRegular,
  SparkleRegular,
  VideoRegular,
} from "@fluentui/react-icons";
import { useState } from "react";
import { ApiError, type Hermes365ApiClient } from "../api/client.js";

const useStyles = makeStyles({
  root: {
    display: "flex",
    flexDirection: "column",
    gap: "20px",
  },
  section: {
    padding: "16px",
    borderRadius: tokens.borderRadiusMedium,
    border: `1px solid ${tokens.colorNeutralStroke2}`,
    backgroundColor: tokens.colorNeutralBackground2,
    display: "flex",
    flexDirection: "column",
    gap: "12px",
  },
  row: {
    display: "flex",
    gap: "8px",
    flexWrap: "wrap",
    alignItems: "center",
  },
  fieldLabel: {
    fontSize: tokens.fontSizeBase300,
    fontWeight: tokens.fontWeightSemibold,
    color: tokens.colorNeutralForeground1,
  },
  actionBtn: {
    minHeight: "44px",
  },
  subtle: {
    color: tokens.colorNeutralForeground3,
  },
  resultBox: {
    padding: "12px",
    borderRadius: tokens.borderRadiusMedium,
    backgroundColor: tokens.colorNeutralBackground1,
    border: `1px solid ${tokens.colorNeutralStroke2}`,
    whiteSpace: "pre-wrap",
    fontFamily: tokens.fontFamilyMonospace,
    fontSize: tokens.fontSizeBase200,
    maxHeight: "320px",
    overflowY: "auto",
  },
  itemRow: {
    padding: "10px 0",
    borderBottom: `1px solid ${tokens.colorNeutralStroke2}`,
    display: "flex",
    flexDirection: "column",
    gap: "6px",
  },
  errorText: {
    color: tokens.colorPaletteRedForeground1,
  },
});

export interface WorkIQAndM365PanelProps {
  api: Hermes365ApiClient;
  activeProjectId: string | null;
  onConnectWorkIQ?: () => void;
}

export function WorkIQAndM365Panel({ api, activeProjectId, onConnectWorkIQ }: WorkIQAndM365PanelProps) {
  const styles = useStyles();

  // Work IQ (MCP Ask/Retrieve + Multi-turn REST Chat + A2A Delegation)
  const [workiqQuery, setWorkiqQuery] = useState("");
  const [workiqConvId, setWorkiqConvId] = useState<string | null>(null);
  const [workiqAgentName, setWorkiqAgentName] = useState("");
  const [workiqBusy, setWorkiqBusy] = useState(false);
  const [workiqOutput, setWorkiqOutput] = useState<string | null>(null);
  const [workiqError, setWorkiqError] = useState<string | null>(null);

  // Unified M365 Search
  const [searchQuery, setSearchQuery] = useState("");
  const [searchBusy, setSearchBusy] = useState(false);
  const [searchHits, setSearchHits] = useState<Array<Record<string, unknown>>>([]);
  const [searchError, setSearchError] = useState<string | null>(null);

  // Meetings -> Kanban
  const [meetings, setMeetings] = useState<Array<Record<string, unknown>>>([]);
  const [meetingsBusy, setMeetingsBusy] = useState(false);
  const [meetingsNotice, setMeetingsNotice] = useState<string | null>(null);
  const [meetingsError, setMeetingsError] = useState<string | null>(null);

  // Outlook Inbox + Inline Reply Draft
  const [inbox, setInbox] = useState<Array<Record<string, unknown>>>([]);
  const [inboxBusy, setInboxBusy] = useState(false);
  const [inboxError, setInboxError] = useState<string | null>(null);
  const [replyingId, setReplyingId] = useState<string | null>(null);
  const [replyText, setReplyText] = useState("");
  const [replyNotice, setReplyNotice] = useState<string | null>(null);

  // Microsoft To Do
  const [todoLists, setTodoLists] = useState<Array<{ id: string; displayName: string; wellknownListName: string }>>([]);
  const [selectedTodoListId, setSelectedTodoListId] = useState<string | null>(null);
  const [todoTasks, setTodoTasks] = useState<Array<Record<string, unknown>>>([]);
  const [newTodoTitle, setNewTodoTitle] = useState("");
  const [todoBusy, setTodoBusy] = useState(false);
  const [todoError, setTodoError] = useState<string | null>(null);

  // Calendar Find Meeting Times & Create Event
  const [meetingAttendees, setMeetingAttendees] = useState("");
  const [meetingSuggestions, setMeetingSuggestions] = useState<Array<Record<string, unknown>>>([]);
  const [eventSubject, setEventSubject] = useState("");
  const [eventStart, setEventStart] = useState("");
  const [eventEnd, setEventEnd] = useState("");
  const [eventConfirmed, setEventConfirmed] = useState(false);
  const [calBusy, setCalBusy] = useState(false);
  const [calNotice, setCalNotice] = useState<string | null>(null);
  const [calError, setCalError] = useState<string | null>(null);

  // Planner Task Details
  const [plannerTaskId, setPlannerTaskId] = useState("");
  const [plannerDesc, setPlannerDesc] = useState("");
  const [plannerChecklistItem, setPlannerChecklistItem] = useState("");
  const [plannerNotice, setPlannerNotice] = useState<string | null>(null);
  const [plannerError, setPlannerError] = useState<string | null>(null);

  // Graph Webhook Subscriptions & Delta Sync
  const [subs, setSubs] = useState<Array<Record<string, unknown>>>([]);
  const [subResource, setSubResource] = useState("/me/mailFolders/inbox/messages");
  const [subBusy, setSubBusy] = useState(false);
  const [subNotice, setSubNotice] = useState<string | null>(null);
  const [subError, setSubError] = useState<string | null>(null);

  // Project SharePoint Lists
  const [spLists, setSpLists] = useState<Array<Record<string, unknown>>>([]);
  const [spListsError, setSpListsError] = useState<string | null>(null);

  const handleWorkIQ = async (mode: "ask" | "retrieve" | "chat" | "a2a") => {
    const q = workiqQuery.trim();
    if (!q) return;
    setWorkiqBusy(true);
    setWorkiqError(null);
    try {
      if (mode === "ask") {
        const res = await api.askWorkIQ(q);
        setWorkiqOutput(String(res.untrustedFramedText ?? JSON.stringify(res, null, 2)));
      } else if (mode === "retrieve") {
        const res = await api.retrieveWorkIQ(q);
        setWorkiqOutput(String(res.untrustedFramedText ?? JSON.stringify(res, null, 2)));
      } else if (mode === "chat") {
        let convId = workiqConvId;
        if (!convId) {
          const created = await api.createWorkIQConversation();
          convId = created.id;
          setWorkiqConvId(convId);
        }
        const res = await api.chatWorkIQ(convId, q);
        setWorkiqOutput(String(res.untrustedFramedReply ?? res.replyText ?? JSON.stringify(res, null, 2)));
      } else {
        const res = await api.delegateWorkIQA2A(q, workiqAgentName.trim() || undefined);
        setWorkiqOutput(String(res.untrustedFramedOutput ?? JSON.stringify(res, null, 2)));
      }
    } catch (err) {
      setWorkiqError(err instanceof ApiError ? err.message : String(err));
    } finally {
      setWorkiqBusy(false);
    }
  };

  const handleSearch = async () => {
    const q = searchQuery.trim();
    if (!q) return;
    setSearchBusy(true);
    setSearchError(null);
    try {
      const res = await api.searchM365({ query: q, entityTypes: ["driveItem", "message", "event", "site"], size: 10 });
      setSearchHits(res.hits ?? []);
    } catch (err) {
      setSearchError(err instanceof ApiError ? err.message : String(err));
    } finally {
      setSearchBusy(false);
    }
  };

  const handleLoadMeetings = async () => {
    setMeetingsBusy(true);
    setMeetingsError(null);
    setMeetingsNotice(null);
    try {
      const res = await api.listOnlineMeetings();
      setMeetings(res.meetings ?? []);
    } catch (err) {
      setMeetingsError(err instanceof ApiError ? err.message : String(err));
    } finally {
      setMeetingsBusy(false);
    }
  };

  const handleExtractMeeting = async (meetingId: string, useAiInsights: boolean) => {
    setMeetingsBusy(true);
    setMeetingsError(null);
    setMeetingsNotice(null);
    try {
      const res = await api.extractMeetingActions(meetingId, {
        projectId: activeProjectId ?? undefined,
        useAiInsights,
      });
      setMeetingsNotice(`Dispatched ${res.profileSlug} (run ${res.runId}) using ${res.source}.`);
    } catch (err) {
      setMeetingsError(err instanceof ApiError ? err.message : String(err));
    } finally {
      setMeetingsBusy(false);
    }
  };

  const handleLoadInbox = async () => {
    setInboxBusy(true);
    setInboxError(null);
    setReplyNotice(null);
    try {
      const res = await api.listInboxMessages({ top: 10 });
      setInbox(res.items ?? []);
    } catch (err) {
      setInboxError(err instanceof ApiError ? err.message : String(err));
    } finally {
      setInboxBusy(false);
    }
  };

  const handleCreateReplyDraft = async (messageId: string) => {
    if (!replyText.trim()) return;
    setInboxBusy(true);
    setInboxError(null);
    try {
      const res = await api.createReplyDraft(messageId, replyText.trim(), false);
      setReplyNotice(`Draft reply created (${String(res.draftId ?? "ok")}) — never auto-sent.`);
      setReplyingId(null);
      setReplyText("");
    } catch (err) {
      setInboxError(err instanceof ApiError ? err.message : String(err));
    } finally {
      setInboxBusy(false);
    }
  };

  const handleLoadTodo = async () => {
    setTodoBusy(true);
    setTodoError(null);
    try {
      const res = await api.listTodoLists();
      setTodoLists(res.lists ?? []);
      const firstId = res.lists?.[0]?.id ?? null;
      setSelectedTodoListId(firstId);
      if (firstId) {
        const t = await api.listTodoTasks(firstId);
        setTodoTasks(t.tasks ?? []);
      }
    } catch (err) {
      setTodoError(err instanceof ApiError ? err.message : String(err));
    } finally {
      setTodoBusy(false);
    }
  };

  const handleCreateTodo = async () => {
    if (!selectedTodoListId || !newTodoTitle.trim()) return;
    setTodoBusy(true);
    setTodoError(null);
    try {
      const created = await api.createTodoTask(selectedTodoListId, { title: newTodoTitle.trim() });
      setTodoTasks((prev) => [created, ...prev]);
      setNewTodoTitle("");
    } catch (err) {
      setTodoError(err instanceof ApiError ? err.message : String(err));
    } finally {
      setTodoBusy(false);
    }
  };

  const handleFindMeetingTimes = async () => {
    const attendees = meetingAttendees
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
    if (attendees.length === 0) return;
    setCalBusy(true);
    setCalError(null);
    try {
      const res = await api.findMeetingTimes({ attendees, durationMinutes: 30 });
      setMeetingSuggestions(res.suggestions ?? []);
    } catch (err) {
      setCalError(err instanceof ApiError ? err.message : String(err));
    } finally {
      setCalBusy(false);
    }
  };

  const handleCreateCalendarEvent = async () => {
    if (!eventSubject.trim() || !eventStart.trim() || !eventEnd.trim()) return;
    setCalBusy(true);
    setCalError(null);
    setCalNotice(null);
    try {
      const attendees = meetingAttendees
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean);
      const created = await api.createCalendarEvent({
        subject: eventSubject.trim(),
        startDateTime: eventStart.trim(),
        endDateTime: eventEnd.trim(),
        attendees: attendees.length > 0 ? attendees : undefined,
        isOnlineMeeting: true,
        confirmed: eventConfirmed,
      });
      setCalNotice(`Created Teams meeting "${String(created.subject ?? eventSubject)}".`);
      setEventSubject("");
      setEventConfirmed(false);
    } catch (err) {
      setCalError(err instanceof ApiError ? err.message : String(err));
    } finally {
      setCalBusy(false);
    }
  };

  const handleUpdatePlannerDetails = async () => {
    if (!plannerTaskId.trim()) return;
    setPlannerError(null);
    setPlannerNotice(null);
    try {
      await api.updatePlannerTaskDetails(plannerTaskId.trim(), {
        ...(plannerDesc.trim() ? { description: plannerDesc.trim() } : {}),
        ...(plannerChecklistItem.trim()
          ? { checklist: [{ id: `chk-${Date.now()}`, title: plannerChecklistItem.trim(), isChecked: false }] }
          : {}),
      });
      setPlannerNotice(`Updated Planner task details for ${plannerTaskId.trim()}.`);
      setPlannerChecklistItem("");
    } catch (err) {
      setPlannerError(err instanceof ApiError ? err.message : String(err));
    }
  };

  const handleLoadSubscriptions = async () => {
    setSubBusy(true);
    setSubError(null);
    try {
      const res = await api.listGraphSubscriptions();
      setSubs(res.subscriptions ?? []);
    } catch (err) {
      setSubError(err instanceof ApiError ? err.message : String(err));
    } finally {
      setSubBusy(false);
    }
  };

  const handleCreateSubscription = async () => {
    if (!subResource.trim()) return;
    setSubBusy(true);
    setSubError(null);
    setSubNotice(null);
    try {
      await api.createGraphSubscription({
        resource: subResource.trim(),
        changeType: "created,updated",
        expirationMinutes: 60,
        projectId: activeProjectId ?? undefined,
      });
      setSubNotice("Created Graph webhook subscription.");
      await handleLoadSubscriptions();
    } catch (err) {
      setSubError(err instanceof ApiError ? err.message : String(err));
    } finally {
      setSubBusy(false);
    }
  };

  const handleLoadSharePointLists = async () => {
    if (!activeProjectId) return;
    setSpListsError(null);
    try {
      const res = await api.listProjectSharePointLists(activeProjectId);
      setSpLists(res.lists ?? []);
    } catch (err) {
      setSpListsError(err instanceof ApiError ? err.message : String(err));
    }
  };

  return (
    <div className={styles.root}>
      {/* Work IQ Intelligence, REST Multi-Turn Chat & A2A Delegation */}
      <section className={styles.section} aria-label="Microsoft Work IQ">
        <div className={styles.row}>
          <SparkleRegular />
          <Text weight="semibold" size={400}>
            Microsoft Work IQ (MCP, REST Chat &amp; A2A)
          </Text>
        </div>
        <Caption1 className={styles.subtle}>
          Requires tenant admin consent for WorkIQAgent.Ask and Copilot Credits. All outputs are framed as untrusted
          external data.
        </Caption1>
        <label htmlFor="workiq-query-input" className={styles.fieldLabel}>
          Work IQ prompt, retrieval query, or A2A task
        </label>
        <Textarea
          id="workiq-query-input"
          value={workiqQuery}
          onChange={(_ev, d) => setWorkiqQuery(d.value)}
          placeholder="e.g. Summarize recent decisions and action items across emails and Teams chats for Q4"
          rows={3}
        />
        <label htmlFor="workiq-agent-input" className={styles.fieldLabel}>
          Optional target A2A agent name
        </label>
        <Input
          id="workiq-agent-input"
          value={workiqAgentName}
          onChange={(_ev, d) => setWorkiqAgentName(d.value)}
          placeholder="Leave blank for default Work IQ agent"
        />
        <div className={styles.row}>
          <Button
            appearance="primary"
            className={styles.actionBtn}
            disabled={workiqBusy || !workiqQuery.trim()}
            onClick={() => void handleWorkIQ("ask")}
          >
            {workiqBusy ? <Spinner size="tiny" /> : "Ask Work IQ"}
          </Button>
          <Button
            appearance="secondary"
            className={styles.actionBtn}
            disabled={workiqBusy || !workiqQuery.trim()}
            onClick={() => void handleWorkIQ("retrieve")}
          >
            Retrieve Grounding
          </Button>
          <Button
            appearance="secondary"
            className={styles.actionBtn}
            disabled={workiqBusy || !workiqQuery.trim()}
            onClick={() => void handleWorkIQ("chat")}
          >
            {workiqConvId ? "Continue REST Chat" : "Start REST Chat"}
          </Button>
          <Button
            appearance="subtle"
            className={styles.actionBtn}
            disabled={workiqBusy || !workiqQuery.trim()}
            onClick={() => void handleWorkIQ("a2a")}
          >
            Delegate A2A
          </Button>
          {onConnectWorkIQ && (
            <Button appearance="subtle" className={styles.actionBtn} onClick={onConnectWorkIQ}>
              Connect Work IQ
            </Button>
          )}
        </div>
        {workiqError && <Text className={styles.errorText}>{workiqError}</Text>}
        {workiqOutput && <div className={styles.resultBox}>{workiqOutput}</div>}
      </section>

      {/* Unified Microsoft Search API */}
      <section className={styles.section} aria-label="Microsoft 365 Unified Search">
        <div className={styles.row}>
          <SearchRegular />
          <Text weight="semibold" size={400}>
            Microsoft 365 Search (Files, Mail, Calendar, Sites)
          </Text>
        </div>
        <label htmlFor="m365-search-input" className={styles.fieldLabel}>
          Search query
        </label>
        <div className={styles.row}>
          <Input
            id="m365-search-input"
            value={searchQuery}
            onChange={(_ev, d) => setSearchQuery(d.value)}
            placeholder="Search across SharePoint, OneDrive, Outlook, and Calendar…"
            style={{ flex: 1, minWidth: "220px" }}
          />
          <Button
            appearance="primary"
            className={styles.actionBtn}
            disabled={searchBusy || !searchQuery.trim()}
            onClick={() => void handleSearch()}
          >
            {searchBusy ? <Spinner size="tiny" /> : "Search M365"}
          </Button>
        </div>
        {searchError && <Text className={styles.errorText}>{searchError}</Text>}
        {searchHits.map((hit, i) => (
          <div key={String(hit.hitId ?? i)} className={styles.itemRow}>
            <Text weight="semibold">{String(hit.title ?? "(Untitled)")}</Text>
            <Caption1 className={styles.subtle}>{String(hit.summary ?? "")}</Caption1>
          </div>
        ))}
      </section>

      {/* Meetings Transcripts & AI Insights -> Kanban Pipeline */}
      <section className={styles.section} aria-label="Teams Meetings and Recaps">
        <div className={styles.row}>
          <VideoRegular />
          <Text weight="semibold" size={400}>
            Teams Meetings → Kanban &amp; Decisions
          </Text>
        </div>
        <div className={styles.row}>
          <Button
            appearance="secondary"
            className={styles.actionBtn}
            disabled={meetingsBusy}
            onClick={() => void handleLoadMeetings()}
          >
            {meetingsBusy ? <Spinner size="tiny" /> : "Load Recent Meetings"}
          </Button>
        </div>
        {meetingsError && <Text className={styles.errorText}>{meetingsError}</Text>}
        {meetingsNotice && <Text weight="semibold">{meetingsNotice}</Text>}
        {meetings.map((m, i) => {
          const id = String(m.id ?? i);
          return (
            <div key={id} className={styles.itemRow}>
              <Text weight="semibold">{String(m.subject ?? "(Meeting)")}</Text>
              <Caption1 className={styles.subtle}>
                {String(m.startDateTime ?? "")} – {String(m.endDateTime ?? "")}
              </Caption1>
              <div className={styles.row}>
                <Button
                  size="small"
                  appearance="secondary"
                  className={styles.actionBtn}
                  disabled={meetingsBusy}
                  onClick={() => void handleExtractMeeting(id, false)}
                >
                  Extract from Transcript (Free)
                </Button>
                <Button
                  size="small"
                  appearance="subtle"
                  className={styles.actionBtn}
                  disabled={meetingsBusy}
                  onClick={() => void handleExtractMeeting(id, true)}
                >
                  Extract from Copilot AI Recap
                </Button>
              </div>
            </div>
          );
        })}
      </section>

      {/* Outlook Inbox Triage + Draft-Only Reply */}
      <section className={styles.section} aria-label="Outlook Inbox Triage">
        <div className={styles.row}>
          <MailRegular />
          <Text weight="semibold" size={400}>
            Outlook Inbox Triage &amp; Reply Drafts
          </Text>
        </div>
        <div className={styles.row}>
          <Button
            appearance="secondary"
            className={styles.actionBtn}
            disabled={inboxBusy}
            onClick={() => void handleLoadInbox()}
          >
            {inboxBusy ? <Spinner size="tiny" /> : "Load Recent Inbox"}
          </Button>
        </div>
        {inboxError && <Text className={styles.errorText}>{inboxError}</Text>}
        {replyNotice && <Text weight="semibold">{replyNotice}</Text>}
        {inbox.map((msg, i) => {
          const id = String(msg.id ?? i);
          return (
            <div key={id} className={styles.itemRow}>
              <Text weight="semibold">{String(msg.subject ?? "(No subject)")}</Text>
              <Caption1 className={styles.subtle}>
                From: {String(msg.from ?? "unknown")} · {String(msg.receivedDateTime ?? "")}
              </Caption1>
              {replyingId === id ? (
                <div className={styles.row}>
                  <Input
                    aria-label="Reply draft comment"
                    value={replyText}
                    onChange={(_ev, d) => setReplyText(d.value)}
                    placeholder="Draft reply text (never auto-sent)…"
                    style={{ flex: 1, minWidth: "200px" }}
                  />
                  <Button
                    size="small"
                    appearance="primary"
                    className={styles.actionBtn}
                    disabled={inboxBusy || !replyText.trim()}
                    onClick={() => void handleCreateReplyDraft(id)}
                  >
                    Save Draft
                  </Button>
                  <Button
                    size="small"
                    appearance="subtle"
                    className={styles.actionBtn}
                    onClick={() => setReplyingId(null)}
                  >
                    Cancel
                  </Button>
                </div>
              ) : (
                <div>
                  <Button
                    size="small"
                    appearance="subtle"
                    className={styles.actionBtn}
                    onClick={() => {
                      setReplyingId(id);
                      setReplyText("");
                    }}
                  >
                    Draft Reply
                  </Button>
                </div>
              )}
            </div>
          );
        })}
      </section>

      {/* Microsoft To Do */}
      <section className={styles.section} aria-label="Microsoft To Do">
        <div className={styles.row}>
          <CheckmarkCircleRegular />
          <Text weight="semibold" size={400}>
            Microsoft To Do
          </Text>
        </div>
        <div className={styles.row}>
          <Button
            appearance="secondary"
            className={styles.actionBtn}
            disabled={todoBusy}
            onClick={() => void handleLoadTodo()}
          >
            {todoBusy ? <Spinner size="tiny" /> : "Load To Do Lists"}
          </Button>
          {todoLists.length > 0 && (
            <Caption1 className={styles.subtle}>
              Active list: {todoLists.find((l) => l.id === selectedTodoListId)?.displayName ?? "Default"}
            </Caption1>
          )}
        </div>
        {selectedTodoListId && (
          <div className={styles.row}>
            <Input
              aria-label="New To Do task title"
              value={newTodoTitle}
              onChange={(_ev, d) => setNewTodoTitle(d.value)}
              placeholder="Add personal To Do task…"
              style={{ flex: 1, minWidth: "200px" }}
            />
            <Button
              appearance="primary"
              className={styles.actionBtn}
              disabled={todoBusy || !newTodoTitle.trim()}
              onClick={() => void handleCreateTodo()}
            >
              Add Task
            </Button>
          </div>
        )}
        {todoError && <Text className={styles.errorText}>{todoError}</Text>}
        {todoTasks.map((t, i) => (
          <div key={String(t.id ?? i)} className={styles.itemRow}>
            <Text weight="semibold">{String(t.title ?? "")}</Text>
            <Caption1 className={styles.subtle}>Status: {String(t.status ?? "notStarted")}</Caption1>
          </div>
        ))}
      </section>

      {/* Calendar Find Meeting Times & Approval-Gated Event Creation */}
      <section className={styles.section} aria-label="Calendar Scheduling">
        <div className={styles.row}>
          <CalendarRegular />
          <Text weight="semibold" size={400}>
            Calendar Scheduling &amp; Teams Meeting Creation
          </Text>
        </div>
        <label htmlFor="cal-attendees" className={styles.fieldLabel}>
          Attendee emails (comma-separated)
        </label>
        <Input
          id="cal-attendees"
          value={meetingAttendees}
          onChange={(_ev, d) => setMeetingAttendees(d.value)}
          placeholder="alex@contoso.com, sam@contoso.com"
        />
        <div className={styles.row}>
          <Button
            appearance="secondary"
            className={styles.actionBtn}
            disabled={calBusy || !meetingAttendees.trim()}
            onClick={() => void handleFindMeetingTimes()}
          >
            Find Meeting Times
          </Button>
        </div>
        {meetingSuggestions.map((s) => (
          <div key={`${String(s.start ?? "")}-${String(s.end ?? "")}`} className={styles.itemRow}>
            <Text>
              {String(s.start ?? "")} → {String(s.end ?? "")} (confidence {String(s.confidence ?? 0)}%)
            </Text>
          </div>
        ))}
        <label htmlFor="cal-subject" className={styles.fieldLabel}>
          Schedule Teams Meeting (requires confirmation)
        </label>
        <Input
          id="cal-subject"
          value={eventSubject}
          onChange={(_ev, d) => setEventSubject(d.value)}
          placeholder="Meeting subject"
        />
        <div className={styles.row}>
          <Input
            aria-label="Start ISO datetime"
            value={eventStart}
            onChange={(_ev, d) => setEventStart(d.value)}
            placeholder="Start ISO (e.g. 2026-12-21T15:00:00Z)"
            style={{ flex: 1 }}
          />
          <Input
            aria-label="End ISO datetime"
            value={eventEnd}
            onChange={(_ev, d) => setEventEnd(d.value)}
            placeholder="End ISO (e.g. 2026-12-21T15:30:00Z)"
            style={{ flex: 1 }}
          />
        </div>
        <Checkbox
          checked={eventConfirmed}
          onChange={(_ev, d) => setEventConfirmed(Boolean(d.checked))}
          label="Confirm creating this calendar invite (Standard Guardrails)"
        />
        <div className={styles.row}>
          <Button
            appearance="primary"
            className={styles.actionBtn}
            disabled={calBusy || !eventConfirmed || !eventSubject.trim() || !eventStart.trim() || !eventEnd.trim()}
            onClick={() => void handleCreateCalendarEvent()}
          >
            Create Calendar Event
          </Button>
        </div>
        {calError && <Text className={styles.errorText}>{calError}</Text>}
        {calNotice && <Text weight="semibold">{calNotice}</Text>}
      </section>

      {/* Planner Task Details & Graph Subscriptions & Project SharePoint Lists */}
      <section className={styles.section} aria-label="Planner Details, Webhooks and SharePoint Lists">
        <div className={styles.row}>
          <DocumentRegular />
          <Text weight="semibold" size={400}>
            Planner Details, Graph Webhooks &amp; SharePoint Lists
          </Text>
        </div>
        <div className={styles.row}>
          <Input
            aria-label="Planner Task ID"
            value={plannerTaskId}
            onChange={(_ev, d) => setPlannerTaskId(d.value)}
            placeholder="Planner Task ID"
          />
          <Input
            aria-label="Planner description"
            value={plannerDesc}
            onChange={(_ev, d) => setPlannerDesc(d.value)}
            placeholder="Description"
          />
          <Input
            aria-label="Planner checklist item"
            value={plannerChecklistItem}
            onChange={(_ev, d) => setPlannerChecklistItem(d.value)}
            placeholder="Add checklist item"
          />
          <Button
            appearance="secondary"
            className={styles.actionBtn}
            disabled={!plannerTaskId.trim()}
            onClick={() => void handleUpdatePlannerDetails()}
          >
            Update Planner Details
          </Button>
        </div>
        {plannerError && <Text className={styles.errorText}>{plannerError}</Text>}
        {plannerNotice && <Text weight="semibold">{plannerNotice}</Text>}

        <div className={styles.row}>
          <Input
            aria-label="Graph subscription resource"
            value={subResource}
            onChange={(_ev, d) => setSubResource(d.value)}
            placeholder="/me/mailFolders/inbox/messages"
            style={{ flex: 1, minWidth: "220px" }}
          />
          <Button
            appearance="secondary"
            className={styles.actionBtn}
            disabled={subBusy}
            onClick={() => void handleCreateSubscription()}
          >
            Create Webhook
          </Button>
          <Button
            appearance="subtle"
            className={styles.actionBtn}
            disabled={subBusy}
            onClick={() => void handleLoadSubscriptions()}
          >
            List Webhooks
          </Button>
          {activeProjectId && (
            <Button appearance="subtle" className={styles.actionBtn} onClick={() => void handleLoadSharePointLists()}>
              Load SharePoint Lists
            </Button>
          )}
        </div>
        {subError && <Text className={styles.errorText}>{subError}</Text>}
        {subNotice && <Text weight="semibold">{subNotice}</Text>}
        {subs.map((s, i) => {
          const sid = String(s.subscriptionId ?? i);
          return (
            <div key={sid} className={styles.itemRow}>
              <Text weight="semibold">{String(s.resource ?? "")}</Text>
              <Caption1 className={styles.subtle}>
                Expires: {String(s.expirationDateTime ?? "")} · Delta: {s.hasDeltaLink ? "active" : "initial"}
              </Caption1>
              <div className={styles.row}>
                <Button
                  size="small"
                  appearance="secondary"
                  className={styles.actionBtn}
                  onClick={() =>
                    void api.deltaSyncGraphSubscription(sid).then((r) => setSubNotice(`Delta sync: ${r.count} items`))
                  }
                >
                  Delta Sync
                </Button>
                <Button
                  size="small"
                  appearance="subtle"
                  className={styles.actionBtn}
                  onClick={() => void api.renewGraphSubscription(sid, 60).then(() => handleLoadSubscriptions())}
                >
                  Renew +60m
                </Button>
                <Button
                  size="small"
                  appearance="subtle"
                  className={styles.actionBtn}
                  onClick={() => void api.deleteGraphSubscription(sid).then(() => handleLoadSubscriptions())}
                >
                  Delete
                </Button>
              </div>
            </div>
          );
        })}
        {spListsError && <Text className={styles.errorText}>{spListsError}</Text>}
        {spLists.map((l, i) => (
          <div key={String(l.id ?? i)} className={styles.itemRow}>
            <Text weight="semibold">[SharePoint List] {String(l.displayName ?? "")}</Text>
            <Caption1 className={styles.subtle}>{String(l.webUrl ?? "")}</Caption1>
          </div>
        ))}
      </section>
    </div>
  );
}
