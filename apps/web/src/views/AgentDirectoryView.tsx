import { useMemo, useState } from "react";
import {
  Badge,
  Button,
  Caption1,
  Input,
  makeStyles,
  Subtitle2,
  Tab,
  TabList,
  tokens,
} from "@fluentui/react-components";
import { ChatRegular, PeopleTeamRegular, SearchRegular, SettingsRegular } from "@fluentui/react-icons";
import type { AgentProfile } from "@hermes365/contracts";
import { AgentIdentityChip, EmptyState, PageHeader } from "@hermes365/ui";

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
  },
  tabsWrap: {
    overflowX: "auto",
    maxWidth: "100%",
    borderBottom: `1px solid ${tokens.colorNeutralStroke2}`,
  },
  search: {
    minWidth: "260px",
    maxWidth: "380px",
    width: "100%",
  },
  group: {
    display: "flex",
    flexDirection: "column",
    gap: "6px",
  },
  list: {
    display: "flex",
    flexDirection: "column",
  },
  row: {
    display: "grid",
    gridTemplateColumns: "minmax(220px, 1.2fr) minmax(0, 1.5fr) auto",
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
  metaCol: {
    display: "flex",
    flexDirection: "column",
    gap: "4px",
    minWidth: 0,
  },
  skillRow: {
    display: "flex",
    gap: "4px",
    flexWrap: "wrap",
    alignItems: "center",
  },
  actions: {
    display: "flex",
    gap: "6px",
    alignItems: "center",
    justifyContent: "flex-end",
  },
  subtle: {
    color: tokens.colorNeutralForeground3,
  },
});

export interface AgentDirectoryViewProps {
  agents: AgentProfile[];
  onOpenAgent: (slug: string) => void;
  onChangeModel: (agent: AgentProfile) => void;
  onSetChiefOfStaff: (slug: string) => void;
}

export function AgentDirectoryView({
  agents,
  onOpenAgent,
  onChangeModel,
  onSetChiefOfStaff,
}: AgentDirectoryViewProps) {
  const styles = useStyles();
  const [query, setQuery] = useState("");
  const [selectedSection, setSelectedSection] = useState<string>("All");

  const sections = useMemo(() => {
    const set = new Set<string>();
    for (const a of agents) {
      set.add(a.sectionName || "General Specialists");
    }
    return ["All", ...Array.from(set).sort()];
  }, [agents]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return agents.filter((a) => {
      const sec = a.sectionName || "General Specialists";
      if (selectedSection !== "All" && sec !== selectedSection) return false;
      if (!q) return true;
      return [a.displayName, a.slug, a.description, sec, a.model ?? "", ...a.skills]
        .join(" ")
        .toLowerCase()
        .includes(q);
    });
  }, [agents, query, selectedSection]);

  const grouped = useMemo(() => {
    const map = new Map<string, AgentProfile[]>();
    for (const a of filtered) {
      const sec = a.sectionName || "General Specialists";
      const list = map.get(sec) ?? [];
      list.push(a);
      map.set(sec, list);
    }
    return Array.from(map.entries());
  }, [filtered]);

  return (
    <div className={styles.page}>
      <PageHeader
        title={`Agents (${filtered.length})`}
        subtitle="Discovered read-only from your local Hermes profiles."
        actions={
          <Input
            className={styles.search}
            contentBefore={<SearchRegular />}
            placeholder="Filter by name, skill, or model..."
            aria-label="Filter agents"
            value={query}
            onChange={(_ev, data) => setQuery(data.value)}
          />
        }
      />

      <div className={styles.tabsWrap}>
        <TabList
          size="small"
          selectedValue={selectedSection}
          onTabSelect={(_ev, data) => setSelectedSection(String(data.value))}
          aria-label="Agent teams"
        >
          {sections.map((sec) => (
            <Tab key={sec} value={sec}>
              {sec}
            </Tab>
          ))}
        </TabList>
      </div>

      {grouped.length === 0 ? (
        <EmptyState
          icon={<PeopleTeamRegular />}
          title="No matching agents"
          description="Try clearing your search or switching to All teams."
          action={
            <Button
              appearance="secondary"
              size="small"
              onClick={() => {
                setQuery("");
                setSelectedSection("All");
              }}
            >
              Reset filters
            </Button>
          }
        />
      ) : (
        grouped.map(([sectionName, list]) => (
          <section key={sectionName} className={styles.group}>
            <Subtitle2 as="h2">
              {sectionName} ({list.length})
            </Subtitle2>
            <div className={styles.list}>
              {list.map((agent) => (
                <div key={agent.slug} className={styles.row}>
                  <AgentIdentityChip agent={agent} />
                  <div className={styles.metaCol}>
                    <Caption1 className={styles.subtle} truncate wrap={false}>
                      {agent.description || `Hermes profile · ${agent.slug}`}
                    </Caption1>
                    {agent.skills.length > 0 && (
                      <div className={styles.skillRow}>
                        {agent.skills.slice(0, 3).map((skill) => (
                          <Badge key={skill} appearance="tint" size="small">
                            /{skill}
                          </Badge>
                        ))}
                        {agent.skills.length > 3 && (
                          <Caption1 className={styles.subtle}>+{agent.skills.length - 3}</Caption1>
                        )}
                      </div>
                    )}
                  </div>
                  <div className={styles.actions}>
                    {!agent.isChiefOfStaff && (
                      <Button
                        size="small"
                        appearance="subtle"
                        onClick={() => onSetChiefOfStaff(agent.slug)}
                      >
                        Set Chief
                      </Button>
                    )}
                    <Button
                      size="small"
                      appearance="subtle"
                      icon={<SettingsRegular />}
                      onClick={() => onChangeModel(agent)}
                    >
                      Model
                    </Button>
                    <Button
                      size="small"
                      appearance="secondary"
                      icon={<ChatRegular />}
                      onClick={() => onOpenAgent(agent.slug)}
                    >
                      Chat
                    </Button>
                  </div>
                </div>
              ))}
            </div>
          </section>
        ))
      )}
    </div>
  );
}
