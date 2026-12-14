import { useEffect, useState } from "react";
import {
  Badge,
  Button,
  Caption1,
  Input,
  makeStyles,
  Subtitle1,
  Text,
  tokens,
} from "@fluentui/react-components";
import type { Hermes365ApiClient } from "../api/client.js";

const useStyles = makeStyles({
  page: {
    display: "flex",
    flexDirection: "column",
    gap: "20px",
    padding: "24px 32px 32px",
    maxWidth: "960px",
    margin: "0 auto",
  },
  row: {
    display: "flex",
    alignItems: "center",
    justifyContent: "space-between",
    padding: "12px 10px",
    borderBottom: `1px solid ${tokens.colorNeutralStroke2}`,
    gap: "12px",
  },
  subtle: { color: tokens.colorNeutralForeground3 },
});

export interface AutomationsViewProps {
  api: Hermes365ApiClient;
}

export function AutomationsView({ api }: AutomationsViewProps) {
  const styles = useStyles();
  const [jobs, setJobs] = useState<Array<Record<string, unknown>>>([]);
  const [profile, setProfile] = useState("chief-of-staff");
  const [jobName, setJobName] = useState("");
  const [jobSchedule, setJobSchedule] = useState("0 9 * * 1-5");
  const [jobPrompt, setJobPrompt] = useState("");

  const load = () => {
    void api
      .listJobs()
      .then((res) => {
        setProfile(res.profile);
        setJobs(res.jobs);
      })
      .catch(() => setJobs([]));
  };

  useEffect(() => {
    load();
  }, []);

  const act = async (jobId: string, action: "pause" | "resume" | "run") => {
    await api.controlJob(jobId, action, profile);
    load();
  };

  return (
    <div className={styles.page}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
        <div>
          <Subtitle1 as="h1">Automations & Scheduled Jobs</Subtitle1>
          <div>
            <Caption1 className={styles.subtle}>
              Backed directly by native Hermes `/api/jobs` for profile `{profile}`.
            </Caption1>
          </div>
        </div>
        <Button appearance="secondary" size="small" onClick={load}>
          Refresh
        </Button>
      </div>

      <div style={{ display: "flex", gap: "8px", flexWrap: "wrap" }}>
        <Input
          placeholder="Job name (e.g. Daily Brief)"
          value={jobName}
          onChange={(_ev, d) => setJobName(d.value)}
        />
        <Input
          placeholder="Cron (0 9 * * 1-5)"
          value={jobSchedule}
          onChange={(_ev, d) => setJobSchedule(d.value)}
        />
        <Input
          style={{ flex: 1, minWidth: "220px" }}
          placeholder="Prompt for autonomous execution..."
          value={jobPrompt}
          onChange={(_ev, d) => setJobPrompt(d.value)}
        />
        <Button
          appearance="primary"
          size="small"
          disabled={!jobName.trim() || !jobSchedule.trim() || !jobPrompt.trim()}
          onClick={() => {
            void api
              .createJob({
                profileSlug: profile,
                name: jobName.trim(),
                schedule: jobSchedule.trim(),
                prompt: jobPrompt.trim(),
              })
              .then(() => {
                setJobName("");
                setJobPrompt("");
                load();
              })
              .catch(() => undefined);
          }}
        >
          Create Job
        </Button>
      </div>

      {jobs.length === 0 ? (
        <Caption1 className={styles.subtle}>
          No scheduled Hermes jobs configured for this profile.
        </Caption1>
      ) : (
        jobs.map((job, idx) => {
          const id = String(job.id ?? job.job_id ?? idx);
          const name = String(job.name ?? job.prompt ?? id);
          const paused = Boolean(job.paused);
          return (
            <div key={id} className={styles.row}>
              <div>
                <Text weight="semibold" size={300}>
                  {name}
                </Text>
                <div>
                  <Caption1 className={styles.subtle}>
                    Schedule: {String(job.schedule ?? job.cron ?? "custom")}
                  </Caption1>
                </div>
              </div>
              <div style={{ display: "flex", gap: "6px", alignItems: "center" }}>
                <Badge appearance="tint" color={paused ? "warning" : "success"} size="small">
                  {paused ? "Paused" : "Active"}
                </Badge>
                <Button size="small" appearance="subtle" onClick={() => void act(id, paused ? "resume" : "pause")}>
                  {paused ? "Resume" : "Pause"}
                </Button>
                <Button size="small" appearance="secondary" onClick={() => void act(id, "run")}>
                  Run Now
                </Button>
              </div>
            </div>
          );
        })
      )}
    </div>
  );
}
