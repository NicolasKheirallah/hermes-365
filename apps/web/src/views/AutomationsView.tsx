import {
  Badge,
  Button,
  Caption1,
  Checkbox,
  Input,
  makeStyles,
  Skeleton,
  SkeletonItem,
  Text,
  tokens,
} from "@fluentui/react-components";
import { TimerRegular } from "@fluentui/react-icons";
import { PageHeader } from "@hermes365/ui";
import { useCallback, useEffect, useState } from "react";
import type { Hermes365ApiClient } from "../api/client.js";

const useStyles = makeStyles({
  page: {
    display: "flex",
    flexDirection: "column",
    gap: "20px",
    padding: "24px clamp(16px, 4vw, 32px) 32px",
    maxWidth: "960px",
    "@media (min-width: 1600px)": {
      maxWidth: "none",
    },
    margin: "0 auto",
  },
  row: {
    display: "flex",
    alignItems: "center",
    justifyContent: "space-between",
    padding: "10px 10px",
    borderBottom: `1px solid ${tokens.colorNeutralStroke2}`,
    gap: "12px",
    flexWrap: "wrap",
  },
  createForm: {
    display: "flex",
    flexDirection: "column",
    gap: "10px",
  },
  formRow: {
    display: "flex",
    gap: "8px",
    flexWrap: "wrap",
  },
  editForm: {
    display: "flex",
    flexDirection: "column",
    gap: "8px",
    padding: "8px 10px 14px",
  },
  cronPanel: {
    display: "flex",
    flexDirection: "column",
    gap: "8px",
    padding: "12px",
    border: `1px solid ${tokens.colorNeutralStroke2}`,
    borderRadius: tokens.borderRadiusMedium,
    backgroundColor: tokens.colorNeutralBackground2,
  },
  cronHead: {
    display: "flex",
    alignItems: "center",
    justifyContent: "space-between",
    gap: "8px",
    flexWrap: "wrap",
  },
  cronPre: {
    margin: 0,
    maxHeight: "320px",
    overflow: "auto",
    whiteSpace: "pre-wrap",
    wordBreak: "break-word",
    fontSize: "12px",
    lineHeight: 1.5,
    color: tokens.colorNeutralForeground2,
  },
  actions: {
    "& > button": { flex: "1 1 40%" },
    display: "flex",
    gap: "6px",
    alignItems: "center",
    flexWrap: "wrap",
  },
  actionBtn: {
    minHeight: "44px",
    ":disabled": { color: tokens.colorNeutralForeground3 },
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
  dangerText: {
    color: tokens.colorPaletteRedForeground1,
  },
  subtle: { color: tokens.colorNeutralForeground3 },
  nums: { fontVariantNumeric: "tabular-nums" },
  mono: {
    fontFamily: tokens.fontFamilyMonospace,
    fontSize: "12px",
  },
  filterInput: {
    minWidth: 0,
    maxWidth: "380px",
    width: "100%",
    minHeight: "44px",
    "& input": { minHeight: "44px" },
  },
  textInput: {
    minHeight: "44px",
    "& input": { minHeight: "44px" },
  },
  detailsSummary: {
    minHeight: "44px",
    lineHeight: "44px",
    cursor: "pointer",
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

export interface AutomationsViewProps {
  api: Hermes365ApiClient;
}

export function AutomationsView({ api }: AutomationsViewProps) {
  const styles = useStyles();
  const mountStagger = ["", styles.mountIn40, styles.mountIn80, styles.mountIn120];
  const [jobs, setJobs] = useState<Array<Record<string, unknown>>>([]);
  const [profile, setProfile] = useState("chief-of-staff");
  const [jobName, setJobName] = useState("");
  const [jobSchedule, setJobSchedule] = useState("0 9 * * 1-5");
  const [jobPrompt, setJobPrompt] = useState("");
  const [jobDeliver, setJobDeliver] = useState("");
  const [jobSkillsText, setJobSkillsText] = useState("");
  const [jobRepeat, setJobRepeat] = useState("");
  const [jobPaused, setJobPaused] = useState(false);
  const [includeDisabled, setIncludeDisabled] = useState(false);
  const [editDeliver, setEditDeliver] = useState("");
  const [editSkillsText, setEditSkillsText] = useState("");
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editName, setEditName] = useState("");
  const [editSchedule, setEditSchedule] = useState("");
  const [editPrompt, setEditPrompt] = useState("");
  const [confirmingDeleteId, setConfirmingDeleteId] = useState<string | null>(null);
  // In-flight guard: fields clear only on success, so without this a second
  // click re-posts the identical create/update payload.
  const [mutating, setMutating] = useState(false);
  // Per-job in-flight guard for pause/resume/run so a double-click cannot
  // race the same job (e.g. pause then resume before either lands).
  const [jobActionId, setJobActionId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [filterQuery, setFilterQuery] = useState("");

  const [loadError, setLoadError] = useState<string | null>(null);
  // Cron execution visibility (CLI-bridged stdout): scheduler status, durable
  // run history, failure incidents, doctor. Loaded on mount; Refresh re-runs.
  const [cronStatus, setCronStatus] = useState<string | null>(null);
  const [cronRuns, setCronRuns] = useState<string | null>(null);
  const [cronIncidents, setCronIncidents] = useState<string | null>(null);
  const [cronDoctor, setCronDoctor] = useState<string | null>(null);
  const [cronJobFilter, setCronJobFilter] = useState("");
  const [cronBusy, setCronBusy] = useState(false);

  const loadCron = useCallback(
    async (jobId?: string) => {
      setCronBusy(true);
      const run = async (fn: () => Promise<{ stdout: string }>, set: (s: string) => void) => {
        try {
          set((await fn()).stdout);
        } catch {
          set("Unavailable — cron CLI did not respond.");
        }
      };
      await Promise.all([
        run(() => api.cronStatus(), setCronStatus),
        run(() => api.cronRuns(jobId), setCronRuns),
        run(() => api.cronIncidents(), setCronIncidents),
      ]);
      setCronBusy(false);
    },
    [api],
  );

  useEffect(() => {
    void loadCron();
  }, [loadCron]);

  const loadDoctor = async () => {
    setCronBusy(true);
    try {
      setCronDoctor((await api.cronDoctor()).stdout);
    } catch {
      setCronDoctor("Unavailable — cron CLI did not respond.");
    } finally {
      setCronBusy(false);
    }
  };
  const load = useCallback(() => {
    void api
      .listJobs(undefined, { includeDisabled })
      .then((res) => {
        setProfile(res.profile);
        setJobs(res.jobs);
        setLoadError(null);
      })
      .catch((e) => setLoadError(e instanceof Error ? e.message : "Could not load scheduled jobs."))
      .finally(() => setLoading(false));
  }, [api, includeDisabled]);

  useEffect(() => {
    load();
  }, [load]);

  const showJobFilter = jobs.length > 3;
  const trimmedJobQuery = filterQuery.trim().toLowerCase();
  const isFilteringJobs = showJobFilter && trimmedJobQuery !== "";
  const filteredJobs = jobs
    .map((job, idx) => ({ job, idx }))
    .filter(({ job, idx }) => {
      if (!isFilteringJobs) return true;
      const id = String(job.id ?? job.job_id ?? idx);
      const name = String(job.name ?? job.prompt ?? id);
      return [name, String(job.prompt ?? ""), String(job.schedule ?? job.cron ?? "")]
        .join(" ")
        .toLowerCase()
        .includes(trimmedJobQuery);
    });

  const act = async (jobId: string, action: "pause" | "resume" | "run") => {
    if (jobActionId) return;
    setConfirmingDeleteId(null);
    setJobActionId(jobId);
    try {
      await api.controlJob(jobId, action, profile);
      setLoadError(null);
      load();
    } catch (e) {
      setLoadError(e instanceof Error ? e.message : "Job action failed.");
    } finally {
      setJobActionId(null);
    }
  };

  const startEdit = (job: Record<string, unknown>, id: string) => {
    setConfirmingDeleteId(null);
    setEditingId(id);
    const baseName = String(job.name ?? "");
    const baseSchedule = String(job.schedule ?? job.cron ?? "");
    const basePrompt = String(job.prompt ?? "");
    setEditName(baseName);
    setEditSchedule(baseSchedule);
    setEditPrompt(basePrompt);
    setEditDeliver(typeof job.deliver === "string" ? job.deliver : "");
    setEditSkillsText(
      Array.isArray(job.skills) ? job.skills.map(String).join(", ") : typeof job.skill === "string" ? job.skill : "",
    );
    // Enrich from the single-job read (list payloads may omit the prompt);
    // failures keep the list-data prefill above. Functional updates only
    // replace fields the user hasn't typed into since the edit started.
    void api
      .getJob(id, profile)
      .then((detail) => {
        const nextName = detail.name;
        if (typeof nextName === "string") setEditName((cur) => (cur === baseName ? nextName : cur));
        const nextSchedule =
          typeof detail.schedule === "string" ? detail.schedule : typeof detail.cron === "string" ? detail.cron : "";
        if (nextSchedule) setEditSchedule((cur) => (cur === baseSchedule ? nextSchedule : cur));
        const nextPrompt = detail.prompt;
        if (typeof nextPrompt === "string" && nextPrompt) {
          setEditPrompt((cur) => (cur === basePrompt ? nextPrompt : cur));
        }
        if (typeof detail.deliver === "string" && detail.deliver) {
          setEditDeliver((cur) => (cur ? cur : (detail.deliver as string)));
        }
        const detailSkills = Array.isArray(detail.skills)
          ? (detail.skills as unknown[]).map(String).join(", ")
          : typeof detail.skill === "string"
            ? detail.skill
            : "";
        if (detailSkills) setEditSkillsText((cur) => (cur ? cur : detailSkills));
      })
      .catch((e) =>
        setLoadError(
          e instanceof Error
            ? `Couldn't load the full job details; the edit form shows the list copy. ${e.message}`
            : "Couldn't load the full job details; the edit form shows the list copy.",
        ),
      );
  };

  const saveEdit = async (jobId: string) => {
    if (mutating) return;
    setMutating(true);
    try {
      const editSkills = editSkillsText
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean);
      await api.updateJob(jobId, profile, {
        name: editName.trim(),
        schedule: editSchedule.trim(),
        prompt: editPrompt.trim(),
        deliver: editDeliver.trim() || undefined,
        skills: editSkills.length > 0 ? editSkills : undefined,
      });
      setEditingId(null);
      setLoadError(null);
      load();
    } catch (e) {
      setLoadError(e instanceof Error ? e.message : "Job update failed.");
    } finally {
      setMutating(false);
    }
  };

  const removeJob = async (jobId: string) => {
    if (mutating) return;
    setMutating(true);
    try {
      await api.deleteJob(jobId, profile);
      setConfirmingDeleteId(null);
      if (editingId === jobId) setEditingId(null);
      setLoadError(null);
      load();
    } catch (e) {
      setLoadError(e instanceof Error ? e.message : "Job delete failed.");
    } finally {
      setMutating(false);
    }
  };

  return (
    <div className={styles.page}>
      <PageHeader
        title="Automations & Scheduled Jobs"
        titleAccent="Automations"
        subtitle={`Backed directly by native Hermes /api/jobs for profile ${profile}. Paused jobs stay paused until you resume them.`}
        actions={
          <Button appearance="secondary" size="small" className={styles.actionBtn} onClick={load}>
            Refresh
          </Button>
        }
      />
      {loadError && (
        <div role="alert" className={styles.banner}>
          <div className={styles.bannerRow}>
            <Text size={300} style={{ color: tokens.colorPaletteRedForeground1 }}>
              We couldn't do that just now.
            </Text>
            <Button size="small" className={styles.actionBtn} onClick={load}>
              Retry
            </Button>
          </div>
          <details>
            <summary className={styles.detailsSummary}>Details</summary>
            <Caption1 className={styles.subtle}>{loadError}</Caption1>
          </details>
        </div>
      )}

      <div className={styles.createForm}>
        <div>
          <Text weight="semibold" size={300}>
            New scheduled job
          </Text>
          <div>
            <Caption1 className={styles.subtle}>
              The prompt runs autonomously on the schedule you set. Schedule uses cron format — minute, hour,
              day-of-month, month, day-of-week (for example, “0 9 * * 1-5” runs weekdays at 09:00). Leave a field blank
              and Create stays disabled.
            </Caption1>
          </div>
        </div>
        <div className={styles.formRow}>
          <Input
            className={styles.textInput}
            style={{ flex: "1 1 180px", minWidth: 0 }}
            aria-label="Job name"
            placeholder="Job name (e.g. Daily Brief)"
            value={jobName}
            onChange={(_ev, d) => setJobName(d.value)}
          />
          <Input
            className={styles.textInput}
            style={{ flex: "1 1 150px", minWidth: 0 }}
            aria-label="Cron schedule"
            placeholder={'Schedule e.g. "0 9 * * 1-5"'}
            value={jobSchedule}
            onChange={(_ev, d) => setJobSchedule(d.value)}
          />
          <Input
            className={styles.textInput}
            style={{ flex: "2 1 220px", minWidth: 0 }}
            aria-label="Job prompt"
            placeholder="Prompt for autonomous execution..."
            value={jobPrompt}
            onChange={(_ev, d) => setJobPrompt(d.value)}
          />
          <Button
            appearance="primary"
            size="small"
            className={styles.actionBtn}
            disabled={mutating || !jobName.trim() || !jobSchedule.trim() || !jobPrompt.trim()}
            onClick={() => {
              if (mutating) return;
              const skills = jobSkillsText
                .split(",")
                .map((s) => s.trim())
                .filter(Boolean);
              const repeat = Number(jobRepeat);
              if (jobRepeat.trim() && (!Number.isFinite(repeat) || repeat < 1)) {
                setLoadError("Repeat must be a whole number of at least 1 (or left blank).");
                return;
              }
              setMutating(true);
              void api
                .createJob({
                  profileSlug: profile,
                  name: jobName.trim(),
                  schedule: jobSchedule.trim(),
                  prompt: jobPrompt.trim(),
                  deliver: jobDeliver.trim() || undefined,
                  skills: skills.length > 0 ? skills : undefined,
                  repeat: jobRepeat.trim() && Number.isFinite(repeat) && repeat >= 1 ? Math.trunc(repeat) : undefined,
                  paused: jobPaused || undefined,
                })
                .then(() => {
                  setJobName("");
                  setJobPrompt("");
                  setJobDeliver("");
                  setJobSkillsText("");
                  setJobRepeat("");
                  setJobPaused(false);
                  load();
                })
                .catch((e) => setLoadError(e instanceof Error ? e.message : "Could not create the job."))
                .finally(() => setMutating(false));
            }}
          >
            Create Job
          </Button>
        </div>
        <div className={styles.formRow}>
          <Input
            className={styles.textInput}
            style={{ flex: "1 1 180px", minWidth: 0 }}
            aria-label="Deliver target (optional)"
            placeholder="Deliver target (e.g. local, origin)"
            value={jobDeliver}
            onChange={(_ev, d) => setJobDeliver(d.value)}
          />
          <Input
            className={styles.textInput}
            style={{ flex: "1 1 180px", minWidth: 0 }}
            aria-label="Skills to preload, comma-separated (optional)"
            placeholder="Skills, comma-separated (optional)"
            value={jobSkillsText}
            onChange={(_ev, d) => setJobSkillsText(d.value)}
          />
          <Input
            className={styles.textInput}
            style={{ flex: "0 1 120px", minWidth: 0 }}
            aria-label="Repeat count (optional)"
            placeholder="Repeat (optional)"
            value={jobRepeat}
            onChange={(_ev, d) => setJobRepeat(d.value)}
          />
          <Checkbox label="Create paused" checked={jobPaused} onChange={(_ev, d) => setJobPaused(d.checked === true)} />
          <Checkbox
            label="Show disabled jobs"
            checked={includeDisabled}
            onChange={(_ev, d) => setIncludeDisabled(d.checked === true)}
          />
        </div>
      </div>

      {loading ? (
        <div
          role="status"
          aria-label="Loading scheduled jobs"
          style={{ display: "flex", flexDirection: "column", gap: "8px" }}
        >
          {[0, 1, 2].map((n) => (
            <Skeleton key={`job-skeleton-${n}`} aria-hidden="true">
              <SkeletonItem style={{ height: "48px", width: "100%" }} />
            </Skeleton>
          ))}
          <Caption1 className={styles.subtle}>Loading scheduled jobs…</Caption1>
        </div>
      ) : jobs.length === 0 ? (
        <div
          style={{
            display: "flex",
            flexDirection: "column",
            alignItems: "center",
            gap: "8px",
            padding: "40px 16px",
            textAlign: "center",
          }}
        >
          <TimerRegular style={{ fontSize: "28px", color: tokens.colorNeutralForeground3 }} aria-hidden="true" />
          <Text weight="semibold" size={300}>
            No scheduled jobs yet
          </Text>
          <Caption1 className={styles.subtle} style={{ maxWidth: "420px" }}>
            No scheduled Hermes jobs configured for this profile. Fill in a name, schedule, and prompt above, then
            choose Create Job to schedule the first one.
          </Caption1>
        </div>
      ) : (
        <>
          {showJobFilter && (
            <Input
              className={styles.filterInput}
              aria-label="Filter jobs"
              placeholder="Filter jobs…"
              value={filterQuery}
              onChange={(_ev, data) => setFilterQuery(data.value)}
            />
          )}
          {isFilteringJobs && (
            <Caption1 role="status" className={`${styles.subtle} ${styles.nums}`}>
              {filteredJobs.length} of {jobs.length} jobs shown
            </Caption1>
          )}
          {isFilteringJobs && filteredJobs.length === 0 ? (
            <div style={{ display: "flex", flexDirection: "column", gap: "8px", padding: "12px 10px" }}>
              <Caption1 className={styles.subtle}>No jobs match “{filterQuery.trim()}”.</Caption1>
              <div>
                <Button
                  appearance="secondary"
                  size="small"
                  className={styles.actionBtn}
                  onClick={() => setFilterQuery("")}
                >
                  Clear filter
                </Button>
              </div>
            </div>
          ) : (
            filteredJobs.map(({ job, idx }, rowIndex) => {
              const id = String(job.id ?? job.job_id ?? idx);
              const name = String(job.name ?? job.prompt ?? id);
              const paused = Boolean(job.paused);
              const editing = editingId === id;
              const confirmingDelete = confirmingDeleteId === id;
              return (
                <div key={id}>
                  <div
                    className={`${styles.row} ${styles.mountIn} ${mountStagger[rowIndex % 4]}`}
                    aria-busy={jobActionId === id ? true : undefined}
                  >
                    <div>
                      <div style={{ display: "flex", alignItems: "center", gap: "8px", flexWrap: "wrap" }}>
                        <Text
                          weight="semibold"
                          size={300}
                          title={name}
                          style={{
                            display: "-webkit-box",
                            WebkitLineClamp: 2,
                            WebkitBoxOrient: "vertical",
                            overflow: "hidden",
                            overflowWrap: "anywhere",
                          }}
                        >
                          {name}
                        </Text>
                        <Badge appearance="tint" color={paused ? "warning" : "success"} size="small">
                          {paused ? "Paused" : "Active"}
                        </Badge>
                      </div>
                      <div>
                        <Caption1 className={`${styles.mono} ${styles.subtle}`}>
                          Schedule: {String(job.schedule ?? job.cron ?? "custom")}
                        </Caption1>
                      </div>
                      {confirmingDelete && (
                        <Caption1 className={styles.dangerText} role="status">
                          “{name}” will be deleted permanently and will not run again.
                        </Caption1>
                      )}
                    </div>
                    <div className={styles.actions}>
                      <Button
                        size="small"
                        appearance="outline"
                        className={styles.actionBtn}
                        disabled={jobActionId === id}
                        aria-label={paused ? `Resume job ${name}` : `Pause job ${name}`}
                        onClick={() => void act(id, paused ? "resume" : "pause")}
                      >
                        {paused ? "Resume" : "Pause"}
                      </Button>
                      <Button
                        size="small"
                        appearance="secondary"
                        className={styles.actionBtn}
                        disabled={jobActionId === id}
                        aria-label={`Run Now: ${name}`}
                        onClick={() => void act(id, "run")}
                      >
                        Run Now
                      </Button>
                      <Button
                        size="small"
                        appearance="outline"
                        className={styles.actionBtn}
                        disabled={jobActionId === id}
                        aria-label={`Edit job ${name}`}
                        onClick={() => (editing ? setEditingId(null) : startEdit(job, id))}
                      >
                        {editing ? "Cancel edit" : "Edit"}
                      </Button>
                      <Button
                        size="small"
                        appearance={confirmingDelete ? "primary" : "outline"}
                        color={confirmingDelete ? undefined : "danger"}
                        disabled={jobActionId === id}
                        className={styles.actionBtn}
                        aria-label={confirmingDelete ? `Confirm delete job ${name}` : `Delete job ${name}`}
                        onClick={() => (confirmingDelete ? void removeJob(id) : setConfirmingDeleteId(id))}
                      >
                        {confirmingDelete ? "Confirm delete" : "Delete"}
                      </Button>
                      {confirmingDelete && (
                        <Button
                          size="small"
                          appearance="subtle"
                          className={styles.actionBtn}
                          onClick={() => setConfirmingDeleteId(null)}
                        >
                          Cancel
                        </Button>
                      )}
                    </div>
                  </div>
                  {editing && (
                    <div className={styles.editForm}>
                      <Text weight="semibold" size={300}>
                        Editing {name}
                      </Text>
                      <Caption1 className={styles.subtle}>Changes apply when you choose Save job.</Caption1>
                      <div style={{ display: "flex", gap: "8px", flexWrap: "wrap" }}>
                        <Input
                          className={styles.textInput}
                          style={{ flex: "1 1 160px", minWidth: 0 }}
                          aria-label="Edit job name"
                          placeholder="Job name"
                          value={editName}
                          onChange={(_ev, d) => setEditName(d.value)}
                        />
                        <Input
                          className={styles.textInput}
                          style={{ flex: "1 1 140px", minWidth: 0 }}
                          aria-label="Edit cron schedule"
                          placeholder={'Schedule e.g. "0 9 * * 1-5"'}
                          value={editSchedule}
                          onChange={(_ev, d) => setEditSchedule(d.value)}
                        />
                        <Input
                          className={styles.textInput}
                          style={{ flex: "2 1 220px", minWidth: 0 }}
                          aria-label="Edit job prompt"
                          placeholder="Prompt for autonomous execution..."
                          value={editPrompt}
                          onChange={(_ev, d) => setEditPrompt(d.value)}
                        />
                        <Input
                          className={styles.textInput}
                          style={{ flex: "1 1 160px", minWidth: 0 }}
                          aria-label="Edit deliver target"
                          placeholder="Deliver target (optional)"
                          value={editDeliver}
                          onChange={(_ev, d) => setEditDeliver(d.value)}
                        />
                        <Input
                          className={styles.textInput}
                          style={{ flex: "1 1 160px", minWidth: 0 }}
                          aria-label="Edit skills, comma-separated"
                          placeholder="Skills, comma-separated (optional)"
                          value={editSkillsText}
                          onChange={(_ev, d) => setEditSkillsText(d.value)}
                        />
                        <Button
                          appearance="primary"
                          size="small"
                          className={styles.actionBtn}
                          disabled={mutating || !editName.trim() || !editSchedule.trim() || !editPrompt.trim()}
                          onClick={() => void saveEdit(id)}
                        >
                          Save job
                        </Button>
                      </div>
                    </div>
                  )}
                </div>
              );
            })
          )}
        </>
      )}

      <section aria-label="Cron scheduler visibility" className={styles.cronPanel}>
        <div className={styles.cronHead}>
          <Text weight="semibold" size={300}>
            Scheduler status
          </Text>
          <Button
            size="small"
            appearance="outline"
            className={styles.actionBtn}
            disabled={cronBusy}
            onClick={() => void loadCron(cronJobFilter.trim() || undefined)}
          >
            Refresh
          </Button>
        </div>
        {/* biome-ignore lint/a11y/noNoninteractiveTabindex: scrollable CLI output must be keyboard-focusable to scroll */}
        <section className={styles.cronPre} tabIndex={0} aria-label="Scheduler status output">
          {cronStatus ?? "Loading scheduler status…"}
        </section>
        <div>
          <Button
            size="small"
            appearance="outline"
            className={styles.actionBtn}
            disabled={cronBusy}
            onClick={() => void loadDoctor()}
          >
            Run doctor
          </Button>
        </div>
        {cronDoctor && (
          // biome-ignore lint/a11y/noNoninteractiveTabindex: scrollable CLI output must be keyboard-focusable to scroll
          <section className={styles.cronPre} tabIndex={0} aria-label="Cron doctor output">
            {cronDoctor}
          </section>
        )}
      </section>

      <section aria-label="Cron execution history" className={styles.cronPanel}>
        <div className={styles.cronHead}>
          <Text weight="semibold" size={300}>
            Execution history
          </Text>
          <Input
            className={styles.textInput}
            style={{ flex: "1 1 180px", minWidth: 0 }}
            aria-label="Filter cron history by job id"
            placeholder="Filter by job id (optional)"
            value={cronJobFilter}
            onChange={(_ev, d) => setCronJobFilter(d.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                void loadCron(cronJobFilter.trim() || undefined);
              }
            }}
          />
          <Button
            size="small"
            appearance="outline"
            className={styles.actionBtn}
            disabled={cronBusy}
            onClick={() => void loadCron(cronJobFilter.trim() || undefined)}
          >
            Refresh history
          </Button>
        </div>
        {/* biome-ignore lint/a11y/noNoninteractiveTabindex: scrollable CLI output must be keyboard-focusable to scroll */}
        <section className={styles.cronPre} tabIndex={0} aria-label="Execution history output">
          {cronRuns ?? "Loading execution history…"}
        </section>
      </section>

      <section aria-label="Cron failure incidents" className={styles.cronPanel}>
        <Text weight="semibold" size={300}>
          Failure incidents
        </Text>
        {/* biome-ignore lint/a11y/noNoninteractiveTabindex: scrollable CLI output must be keyboard-focusable to scroll */}
        <section className={styles.cronPre} tabIndex={0} aria-label="Failure incidents output">
          {cronIncidents ?? "Loading incidents…"}
        </section>
      </section>
    </div>
  );
}
