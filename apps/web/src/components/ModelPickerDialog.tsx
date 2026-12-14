import { useEffect, useMemo, useState } from "react";
import {
  Badge,
  Button,
  Caption1,
  Dialog,
  DialogActions,
  DialogBody,
  DialogContent,
  DialogSurface,
  DialogTitle,
  Input,
  makeStyles,
  Spinner,
  Text,
  tokens,
} from "@fluentui/react-components";
import { CheckmarkRegular, SearchRegular } from "@fluentui/react-icons";
import type { AgentProfile } from "@hermes365/contracts";
import type { Hermes365ApiClient } from "../api/client.js";

const useStyles = makeStyles({
  surface: {
    maxWidth: "560px",
    width: "92vw",
  },
  field: {
    display: "flex",
    flexDirection: "column",
    gap: "6px",
    marginBottom: "14px",
  },
  providerGrid: {
    display: "flex",
    flexWrap: "wrap",
    gap: "6px",
  },
  modelList: {
    maxHeight: "220px",
    overflowY: "auto",
    border: `1px solid ${tokens.colorNeutralStroke2}`,
    borderRadius: tokens.borderRadiusMedium,
    padding: "4px",
    display: "flex",
    flexDirection: "column",
    gap: "2px",
    backgroundColor: tokens.colorNeutralBackground2,
  },
  modelItem: {
    display: "flex",
    alignItems: "center",
    justifyContent: "space-between",
    width: "100%",
    padding: "7px 10px",
    borderRadius: tokens.borderRadiusSmall,
    border: "none",
    backgroundColor: "transparent",
    color: tokens.colorNeutralForeground1,
    cursor: "pointer",
    textAlign: "left",
    fontFamily: "SF Mono, Cascadia Code, ui-monospace, monospace",
    fontSize: "12px",
    ":hover": {
      backgroundColor: tokens.colorNeutralBackground1Hover,
    },
  },
  modelItemSelected: {
    backgroundColor: tokens.colorBrandBackground2,
    fontWeight: 600,
  },
  subtle: {
    color: tokens.colorNeutralForeground3,
  },
  err: {
    color: tokens.colorPaletteRedForeground1,
  },
});

export interface ModelPickerDialogProps {
  agent: AgentProfile | null;
  api: Hermes365ApiClient;
  onClose: () => void;
  onSaved: () => void;
}

export function ModelPickerDialog({ agent, api, onClose, onSaved }: ModelPickerDialogProps) {
  const styles = useStyles();
  const [providers, setProviders] = useState<
    Array<{ slug: string; name: string; is_current?: boolean; models: string[] }>
  >([]);
  const [loading, setLoading] = useState(false);
  const [selectedProvider, setSelectedProvider] = useState<string>("");
  const [selectedModel, setSelectedModel] = useState<string>("");
  const [modelFilter, setModelFilter] = useState<string>("");
  const [customModel, setCustomModel] = useState<string>("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!agent) return;
    setError(null);
    setModelFilter("");
    setCustomModel("");
    setLoading(true);
    void api
      .getModelOptions(agent.slug)
      .then((res) => {
        setProviders(res.providers);
        const bySlug = res.providers.find((p) => p.slug === agent.provider);
        const byModel = agent.model
          ? res.providers.find((p) => p.models.includes(agent.model!))
          : undefined;
        const fallback = res.providers.find((p) => p.is_current) ?? res.providers[0];
        const initialProv = bySlug ?? byModel ?? fallback;
        if (initialProv) {
          setSelectedProvider(initialProv.slug);
          if (agent.model && initialProv.models.includes(agent.model)) {
            setSelectedModel(agent.model);
          } else {
            setSelectedModel(initialProv.models[0] ?? agent.model ?? "");
          }
        } else {
          setSelectedProvider(agent.provider ?? "");
          setSelectedModel(agent.model ?? "");
        }
      })
      .catch((err) => {
        setProviders([]);
        setError(err instanceof Error ? err.message : "Failed to load registered models");
      })
      .finally(() => setLoading(false));
  }, [agent, api]);

  const activeProvider = useMemo(
    () => providers.find((p) => p.slug === selectedProvider) ?? providers[0],
    [providers, selectedProvider]
  );

  const visibleModels = useMemo(() => {
    const all = activeProvider?.models ?? [];
    const q = modelFilter.trim().toLowerCase();
    return q ? all.filter((m) => m.toLowerCase().includes(q)) : all;
  }, [activeProvider, modelFilter]);

  const effectiveModel = customModel.trim() || selectedModel;

  const handleSave = async () => {
    if (!agent || !effectiveModel) return;
    setSaving(true);
    setError(null);
    try {
      await api.setAgentModel(agent.slug, {
        model: effectiveModel,
        provider: selectedProvider || undefined,
      });
      onSaved();
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to update model");
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open={Boolean(agent)} onOpenChange={(_ev, d) => !d.open && onClose()}>
      <DialogSurface className={styles.surface}>
        <DialogBody>
          <DialogTitle>Change Model — {agent?.displayName}</DialogTitle>
          <DialogContent>
            <Caption1 className={styles.subtle} style={{ display: "block", marginBottom: "12px" }}>
              Registered &amp; authenticated Hermes providers ({providers.length}) · Selected:{" "}
              <strong>{effectiveModel || "none"}</strong>
            </Caption1>

            {loading ? (
              <div style={{ display: "flex", alignItems: "center", gap: "8px", padding: "16px 0" }}>
                <Spinner size="tiny" />
                <Caption1>Loading registered providers &amp; models...</Caption1>
              </div>
            ) : (
              <>
                {providers.length > 0 && (
                  <div className={styles.field}>
                    <Text weight="semibold" size={200}>
                      Registered Provider
                    </Text>
                    <div className={styles.providerGrid} role="radiogroup" aria-label="Registered providers">
                      {providers.map((p) => {
                        const isSelected = p.slug === (activeProvider?.slug ?? selectedProvider);
                        return (
                          <Button
                            key={p.slug}
                            size="small"
                            appearance={isSelected ? "primary" : "outline"}
                            onClick={() => {
                              setSelectedProvider(p.slug);
                              setModelFilter("");
                              setCustomModel("");
                              setSelectedModel(p.models[0] ?? "");
                            }}
                          >
                            {p.name}{" "}
                            <Badge appearance="tint" size="small" style={{ marginLeft: "6px" }}>
                              {p.models.length}
                            </Badge>
                          </Button>
                        );
                      })}
                    </div>
                  </div>
                )}

                {activeProvider && activeProvider.models.length > 0 && (
                  <div className={styles.field}>
                    <Text weight="semibold" size={200}>
                      Model ({visibleModels.length} of {activeProvider.models.length})
                    </Text>
                    <Input
                      contentBefore={<SearchRegular />}
                      placeholder="Filter models (e.g. claude, gpt, deepseek, gemini)..."
                      value={modelFilter}
                      onChange={(_ev, d) => setModelFilter(d.value)}
                    />
                    <div className={styles.modelList} role="listbox" aria-label="Available models">
                      {visibleModels.length === 0 ? (
                        <Caption1 className={styles.subtle} style={{ padding: "8px" }}>
                          No models match "{modelFilter}".
                        </Caption1>
                      ) : (
                        visibleModels.map((m) => {
                          const isSelected = !customModel.trim() && selectedModel === m;
                          return (
                            <button
                              key={m}
                              type="button"
                              role="option"
                              aria-selected={isSelected}
                              className={`${styles.modelItem} ${isSelected ? styles.modelItemSelected : ""}`}
                              onClick={() => {
                                setCustomModel("");
                                setSelectedModel(m);
                              }}
                            >
                              <span>{m}</span>
                              {isSelected && <CheckmarkRegular />}
                            </button>
                          );
                        })
                      )}
                    </div>
                  </div>
                )}

                <div className={styles.field}>
                  <Text weight="semibold" size={200}>
                    Or Custom Model ID
                  </Text>
                  <Input
                    placeholder="Optional override model ID"
                    value={customModel}
                    onChange={(_ev, d) => setCustomModel(d.value)}
                  />
                </div>
              </>
            )}

            {error && (
              <Text size={200} className={styles.err}>
                {error}
              </Text>
            )}
          </DialogContent>
          <DialogActions>
            <Button appearance="secondary" onClick={onClose}>
              Cancel
            </Button>
            <Button
              appearance="primary"
              disabled={saving || loading || !effectiveModel}
              onClick={() => void handleSave()}
            >
              {saving ? "Saving..." : "Save Model"}
            </Button>
          </DialogActions>
        </DialogBody>
      </DialogSurface>
    </Dialog>
  );
}
