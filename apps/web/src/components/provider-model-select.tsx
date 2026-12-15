import { useId } from "react";
import { Caption1, Dropdown, Option, makeStyles, tokens } from "@fluentui/react-components";

const useStyles = makeStyles({
  field: {
    display: "flex",
    flexDirection: "column",
    gap: "6px",
  },
  fieldLabel: {
    display: "block",
    color: tokens.colorNeutralForeground2,
    fontWeight: tokens.fontWeightSemibold,
    marginBottom: "2px",
  },
  dropdown: {
    width: "100%",
    minHeight: "44px",
    // House 44px floor for dropdown options (Fluent default renders 32px).
    "& [role='option']": { minHeight: "44px" },
  },
});

export interface ModelProviderOption {
  slug: string;
  name: string;
  is_current?: boolean;
  authenticated?: boolean;
  models: string[];
}

export interface ProviderModelSelectProps {
  providers: ModelProviderOption[];
  /** Selected provider slug ("" when none). */
  provider: string;
  /** Selected model id ("" when none). */
  model: string;
  onProviderChange: (providerSlug: string, firstModel: string) => void;
  onModelChange: (model: string) => void;
  disabled?: boolean;
  providerLabel?: string;
  modelLabel?: string;
}

/**
 * Cascading provider → model selection. Models are always chosen from the
 * selected provider's registered list — never free text. A current model
 * that Hermes does not list for the provider is still offered as a
 * "(current)" option so an existing selection is never silently lost.
 */
export function ProviderModelSelect({
  providers,
  provider,
  model,
  onProviderChange,
  onModelChange,
  disabled,
  providerLabel = "Provider",
  modelLabel = "Model",
}: ProviderModelSelectProps) {
  const styles = useStyles();
  const uid = useId().replace(/[^a-zA-Z0-9_-]/g, "");
  const providerSelectId = `h365-provider-${uid}`;
  const providerLabelId = `h365-provider-label-${uid}`;
  const modelSelectId = `h365-model-${uid}`;
  const modelLabelId = `h365-model-label-${uid}`;
  const active = providers.find((p) => p.slug === provider) ?? providers[0];
  const modelOptions = (() => {
    const models = active?.models ?? [];
    if (model && !models.includes(model)) return [`${model} (current)`, ...models];
    return models;
  })();
  const modelValue = (value: string) => (value.endsWith(" (current)") ? value.slice(0, -" (current)".length) : value);

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "10px" }}>
      <div className={styles.field}>
        <Caption1 id={providerLabelId} className={styles.fieldLabel}>
          {providerLabel}
        </Caption1>
        <Dropdown
          id={providerSelectId}
          aria-labelledby={providerLabelId}
          className={styles.dropdown}
          disabled={disabled || providers.length === 0}
          placeholder={providers.length === 0 ? "No providers available" : "Select a provider"}
          value={active?.name ?? ""}
          selectedOptions={active ? [active.slug] : []}
          onOptionSelect={(_ev, data) => {
            const slug = String(data.optionValue ?? "");
            const next = providers.find((p) => p.slug === slug);
            onProviderChange(slug, next?.models[0] ?? "");
          }}
        >
          {providers.map((p) => {
            const suffix = `${p.is_current ? " (current)" : ""}${p.authenticated === false ? " (not authenticated)" : ""}`;
            return (
              <Option key={p.slug} value={p.slug} text={`${p.name}${suffix}`}>
                {p.name}
                {suffix}
              </Option>
            );
          })}
        </Dropdown>
      </div>
      <div className={styles.field}>
        <Caption1 id={modelLabelId} className={styles.fieldLabel}>
          {modelLabel}
        </Caption1>
        <Dropdown
          id={modelSelectId}
          aria-labelledby={modelLabelId}
          className={styles.dropdown}
          disabled={disabled || !active || modelOptions.length === 0}
          placeholder={active && modelOptions.length === 0 ? "No models for this provider" : "Select a model"}
          value={model}
          selectedOptions={model ? [model] : []}
          onOptionSelect={(_ev, data) => onModelChange(String(data.optionValue ?? ""))}
        >
          {modelOptions.map((m) => {
            const raw = modelValue(m);
            return (
              <Option key={raw} value={raw} text={m}>
                {m}
              </Option>
            );
          })}
        </Dropdown>
      </div>
    </div>
  );
}
