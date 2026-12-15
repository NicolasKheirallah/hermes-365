import { useCallback, useEffect, useState } from "react";
import {
  Button,
  Caption1,
  Dialog,
  DialogActions,
  DialogBody,
  DialogContent,
  DialogSurface,
  DialogTitle,
  Spinner,
  Text,
  makeStyles,
  tokens,
} from "@fluentui/react-components";
import type { AgentProfile } from "@hermes365/contracts";
import type { Hermes365ApiClient } from "../api/client.js";
import { ProviderModelSelect, type ModelProviderOption } from "./provider-model-select.js";

const useStyles = makeStyles({
  surface: {
    maxWidth: "560px",
    width: "92vw",
  },
  subtle: {
    color: tokens.colorNeutralForeground3,
  },
  err: {
    color: tokens.colorPaletteRedForeground1,
  },
  errorBox: {
    padding: "10px 12px",
    borderRadius: tokens.borderRadiusMedium,
    backgroundColor: tokens.colorPaletteRedBackground1,
    border: `1px solid ${tokens.colorPaletteRedBorder1}`,
    display: "flex",
    flexDirection: "column",
    gap: "6px",
    alignItems: "flex-start",
  },
  actionBtn: {
    minHeight: "36px",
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
  const [providers, setProviders] = useState<ModelProviderOption[]>([]);
  const [loading, setLoading] = useState(false);
  const [selectedProvider, setSelectedProvider] = useState<string>("");
  const [selectedModel, setSelectedModel] = useState<string>("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);

  const loadModels = useCallback(async () => {
    if (!agent) return;
    setError(null);
    setLoadFailed(false);
    setLoading(true);
    try {
      const res = await api.getModelOptions(agent.slug);
      setLoadFailed(false);
      setProviders(res.providers);
      const bySlug = res.providers.find((p) => p.slug === agent.provider);
      const agentModel = agent.model;
      const byModel = agentModel ? res.providers.find((p) => p.models.includes(agentModel)) : undefined;
      const fallback = res.providers.find((p) => p.is_current) ?? res.providers[0];
      const initialProv = bySlug ?? byModel ?? fallback;
      if (initialProv) {
        setSelectedProvider(initialProv.slug);
        // Preserve the agent's current model even when the provider catalog
        // no longer lists it — ProviderModelSelect then offers it as a
        // "(current)" option, so opening the picker never silently changes
        // the selection (and a no-op Save stays a no-op).
        setSelectedModel(agent.model ?? initialProv.models[0] ?? "");
      } else {
        setSelectedProvider(agent.provider ?? "");
        setSelectedModel(agent.model ?? "");
      }
    } catch (err) {
      setLoadFailed(true);
      setProviders([]);
      setError(err instanceof Error ? err.message : "Failed to load registered models");
    } finally {
      setLoading(false);
    }
  }, [agent, api]);

  useEffect(() => {
    void loadModels();
  }, [loadModels]);

  const handleSave = async () => {
    if (!agent || !selectedModel) return;
    setSaving(true);
    setError(null);
    try {
      await api.setAgentModel(agent.slug, {
        model: selectedModel,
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
          <DialogTitle>Change Model: {agent?.displayName}</DialogTitle>
          <DialogContent>
            <Caption1 className={styles.subtle} style={{ display: "block", marginBottom: "12px" }}>
              Registered &amp; authenticated Hermes providers ({providers.length}) · Selected:{" "}
              <strong>{selectedModel || "none"}</strong>
            </Caption1>

            {loading ? (
              <div role="status" style={{ display: "flex", alignItems: "center", gap: "8px", padding: "16px 0" }}>
                <Spinner size="tiny" label="Loading registered providers and models" />
                <Caption1>Loading registered providers &amp; models...</Caption1>
              </div>
            ) : providers.length === 0 ? (
              <Caption1 className={styles.subtle} style={{ display: "block", marginBottom: "14px" }}>
                No registered providers found. Hermes providers need to be authenticated before their models can be
                listed. Connect or authenticate a provider in Hermes, then reopen this picker.
              </Caption1>
            ) : (
              <ProviderModelSelect
                providers={providers}
                provider={selectedProvider}
                model={selectedModel}
                onProviderChange={(slug, firstModel) => {
                  setSelectedProvider(slug);
                  setSelectedModel(firstModel);
                }}
                onModelChange={setSelectedModel}
                providerLabel="Registered Provider"
                modelLabel="Model"
              />
            )}

            {error && (
              <div role="alert" className={styles.errorBox}>
                <Text size={200} weight="semibold" className={styles.err}>
                  {loadFailed ? "We couldn't load the registered models." : "We couldn't save that model."}
                </Text>
                <Caption1 className={styles.err}>{error}</Caption1>
                {loadFailed && (
                  <Button
                    size="small"
                    appearance="secondary"
                    className={styles.actionBtn}
                    onClick={() => void loadModels()}
                  >
                    Try again
                  </Button>
                )}
              </div>
            )}
          </DialogContent>
          <DialogActions>
            <Button appearance="secondary" className={styles.actionBtn} onClick={onClose}>
              Cancel
            </Button>
            <Button
              appearance="primary"
              className={styles.actionBtn}
              disabled={saving || loading || !selectedModel}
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
