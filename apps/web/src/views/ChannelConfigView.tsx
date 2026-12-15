import { useEffect, useState } from "react";
import * as teamsJs from "@microsoft/teams-js";
import { Button, Caption1, makeStyles, Text, tokens } from "@fluentui/react-components";
import type { ProjectContext } from "@hermes365/contracts";
import { PageHeader } from "@hermes365/ui";
import type { Hermes365ApiClient } from "../api/client.js";

const useStyles = makeStyles({
  page: {
    display: "flex",
    flexDirection: "column",
    gap: "16px",
    padding: "24px clamp(16px, 4vw, 32px)",
    maxWidth: "620px",
    "@media (min-width: 1600px)": {
      maxWidth: "none",
    },
  },
  option: {
    display: "block",
    padding: "10px 14px",
    minHeight: "44px",
    borderRadius: tokens.borderRadiusMedium,
    border: `1px solid ${tokens.colorNeutralStroke2}`,
    backgroundColor: tokens.colorNeutralBackground1,
    textAlign: "left",
    cursor: "pointer",
    transitionProperty: "opacity, background-color",
    transitionDuration: "150ms",
    transitionTimingFunction: "cubic-bezier(0.2, 0, 0, 1)",
    "@media (prefers-reduced-motion: reduce)": { transitionDuration: "0ms" },
    ":hover": {
      boxShadow: `inset 2px 0 0 0 ${tokens.colorBrandStroke1}`,
    },
    ":focus-within": {
      outlineStyle: "solid",
      outlineWidth: "2px",
      outlineColor: tokens.colorStrokeFocus2,
      outlineOffset: "-2px",
    },
  },
  group: {
    border: "none",
    margin: 0,
    padding: 0,
    display: "flex",
    flexDirection: "column",
    gap: "8px",
  },
  visuallyHidden: {
    position: "absolute",
    width: "1px",
    height: "1px",
    margin: "-1px",
    padding: 0,
    overflow: "hidden",
    clipPath: "inset(50%)",
    whiteSpace: "nowrap",
    border: 0,
  },
  selected: {
    border: `1px solid ${tokens.colorBrandStroke1}`,
    // No Selected fill: in HC that token is cyan under white text (fails
    // contrast). Brand border + visible "Selected" label carry the state.
    backgroundColor: tokens.colorNeutralBackground1,
  },
  nameRow: {
    display: "flex",
    alignItems: "center",
    gap: "8px",
    flexWrap: "wrap",
    minWidth: 0,
  },
  breakAnywhere: {
    overflowWrap: "anywhere",
  },
  selectedLabel: {
    color: tokens.colorBrandForeground1,
    fontWeight: 600,
  },
  subtle: {
    color: tokens.colorNeutralForeground3,
  },
  nums: {
    fontVariantNumeric: "tabular-nums",
  },
  actionBtn: {
    minHeight: "44px",
  },
});

export interface ChannelConfigViewProps {
  projects: ProjectContext[];
  channelId: string | null;
  teamId: string | null;
  api: Hermes365ApiClient;
  onSaved: () => void;
}

export function ChannelConfigView({ projects, channelId, teamId, api, onSaved }: ChannelConfigViewProps) {
  const styles = useStyles();
  const [selectedId, setSelectedId] = useState<string>(projects[0]?.id ?? "");
  // Projects arrive asynchronously after mount: default-select the first
  // project once loaded (initial useState above runs before the fetch).
  useEffect(() => {
    const first = projects[0];
    if (!selectedId && first) setSelectedId(first.id);
  }, [projects, selectedId]);
  const [savedMsg, setSavedMsg] = useState<string | null>(null);

  useEffect(() => {
    const selected = projects.find((p) => p.id === selectedId);
    try {
      teamsJs.pages.config.setValidityState(Boolean(selected));
      teamsJs.pages.config.registerOnSaveHandler(async (saveEvent) => {
        // The whole handler body belongs inside the guard: an awaited
        // upsert/setConfig rejection without notifyFailure leaves the
        // Teams save dialog spinning forever with no error shown.
        try {
          if (!selected) {
            saveEvent.notifyFailure("Select a project first.");
            return;
          }
          if (channelId) {
            await api.upsertProject({
              ...selected,
              teamsChannelId: channelId,
              teamsTeamId: teamId,
            });
          }
          await teamsJs.pages.config.setConfig({
            entityId: `hermes365-project-${selected.slug}`,
            contentUrl: `${window.location.origin}/app/?project=${encodeURIComponent(selected.slug)}`,
            websiteUrl: `${window.location.origin}/app/?project=${encodeURIComponent(selected.slug)}`,
            suggestedDisplayName: `${selected.name} — Hermes 365`,
          });
          onSaved();
          saveEvent.notifySuccess();
        } catch (err) {
          saveEvent.notifyFailure(
            err instanceof Error ? err.message : "Could not save the Hermes 365 channel binding.",
          );
        }
      });
    } catch {
      // Running outside Teams channel tab config dialog
    }
  }, [api, channelId, onSaved, projects, selectedId, teamId]);

  return (
    <div className={styles.page}>
      <PageHeader
        eyebrow="Teams channel setup"
        title="Bind Teams Channel to Hermes Project"
        titleAccent="Hermes Project"
        subtitle="Select the Hermes 365 project this Teams channel should route to. Channel isolation prevents cross-project context leakage."
      />

      {projects.length === 0 && (
        <Text role="status" size={300}>
          No projects are available yet. Import or create a project in the Hermes 365 Projects tab, then reopen this
          channel configuration.
        </Text>
      )}

      {projects.length > 0 && (
        <fieldset className={styles.group}>
          <legend className={styles.visuallyHidden}>Hermes project</legend>
          {projects.map((p) => {
            const selected = selectedId === p.id;
            return (
              <label key={p.id} className={`${styles.option} ${selected ? styles.selected : ""}`}>
                <input
                  type="radio"
                  name="hermes365-project"
                  value={p.id}
                  checked={selected}
                  onChange={() => setSelectedId(p.id)}
                  className={styles.visuallyHidden}
                />
                <span className={styles.nameRow}>
                  <Text weight="semibold" size={300} className={styles.breakAnywhere}>
                    {p.name}
                  </Text>
                  {selected && <Caption1 className={styles.selectedLabel}>Selected</Caption1>}
                </span>
                <span style={{ display: "block" }}>
                  <Caption1 className={`${styles.subtle} ${styles.nums} ${styles.breakAnywhere}`}>
                    Slug: {p.slug} · Board: {p.hermesKanbanBoard ?? "unbound"}
                  </Caption1>
                </span>
              </label>
            );
          })}
        </fieldset>
      )}

      {channelId && projects.length > 0 && (
        <Caption1 className={styles.subtle}>
          When ready, choose Save in the Teams dialog to bind this channel to the selected project.
        </Caption1>
      )}

      {!channelId && (
        <div style={{ display: "flex", flexDirection: "column", gap: "8px" }}>
          <Caption1 className={styles.subtle}>
            Preview only. In Teams, binding is saved with the dialog’s Save button.
          </Caption1>
          <div style={{ display: "flex", gap: "8px", alignItems: "center", flexWrap: "wrap" }}>
            <Button
              appearance="primary"
              className={styles.actionBtn}
              disabled={!selectedId}
              onClick={() => {
                onSaved();
                setSavedMsg(
                  "Binding preview applied for this session. In Teams, use Save to persist it to the channel tab.",
                );
              }}
            >
              Preview Binding Locally
            </Button>
            {savedMsg && (
              <Text size={300} role="status">
                {savedMsg}
              </Text>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
