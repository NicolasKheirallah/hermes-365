import { useEffect, useState } from "react";
import * as teamsJs from "@microsoft/teams-js";
import {
  Button,
  Caption1,
  makeStyles,
  Subtitle1,
  Text,
  tokens,
} from "@fluentui/react-components";
import type { ProjectContext } from "@hermes365/contracts";
import type { Hermes365ApiClient } from "../api/client.js";

const useStyles = makeStyles({
  page: {
    display: "flex",
    flexDirection: "column",
    gap: "16px",
    padding: "24px",
    maxWidth: "620px",
  },
  option: {
    padding: "12px 14px",
    borderRadius: tokens.borderRadiusMedium,
    border: `1px solid ${tokens.colorNeutralStroke2}`,
    backgroundColor: tokens.colorNeutralBackground1,
    textAlign: "left",
    cursor: "pointer",
  },
  selected: {
    border: `1px solid ${tokens.colorBrandStroke1}`,
    backgroundColor: tokens.colorNeutralBackground1Selected,
  },
  subtle: {
    color: tokens.colorNeutralForeground3,
  },
});

export interface ChannelConfigViewProps {
  projects: ProjectContext[];
  channelId: string | null;
  teamId: string | null;
  api: Hermes365ApiClient;
  onSaved: () => void;
}

export function ChannelConfigView({
  projects,
  channelId,
  teamId,
  api,
  onSaved,
}: ChannelConfigViewProps) {
  const styles = useStyles();
  const [selectedId, setSelectedId] = useState<string>(projects[0]?.id ?? "");

  useEffect(() => {
    const selected = projects.find((p) => p.id === selectedId);
    try {
      teamsJs.pages.config.setValidityState(Boolean(selected));
      teamsJs.pages.config.registerOnSaveHandler(async (saveEvent) => {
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
      });
    } catch {
      // Running outside Teams channel tab config dialog
    }
  }, [api, channelId, onSaved, projects, selectedId, teamId]);

  return (
    <div className={styles.page}>
      <Subtitle1 as="h1">Bind Teams Channel to Hermes Project</Subtitle1>
      <Caption1 className={styles.subtle}>
        Select the Hermes 365 project this Teams channel should route to. Channel isolation prevents cross-project context leakage.
      </Caption1>

      {projects.map((p) => (
        <button
          key={p.id}
          type="button"
          className={`${styles.option} ${selectedId === p.id ? styles.selected : ""}`}
          onClick={() => setSelectedId(p.id)}
        >
          <Text weight="semibold" size={300}>
            {p.name}
          </Text>
          <div>
            <Caption1 className={styles.subtle}>
              Slug: {p.slug} · Board: {p.hermesKanbanBoard ?? "default"}
            </Caption1>
          </div>
        </button>
      ))}

      {!channelId && (
        <Button appearance="primary" disabled={!selectedId} onClick={onSaved}>
          Preview Binding Locally
        </Button>
      )}
    </div>
  );
}
