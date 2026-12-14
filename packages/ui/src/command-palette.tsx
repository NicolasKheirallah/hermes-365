import { useEffect, useMemo, useRef, useState } from "react";
import {
  Caption1,
  Dialog,
  DialogBody,
  DialogSurface,
  Input,
  makeStyles,
  Text,
  tokens,
} from "@fluentui/react-components";
import { SearchRegular } from "@fluentui/react-icons";

export interface CommandItem {
  id: string;
  label: string;
  subtitle?: string;
  group: string;
  keywords?: string[];
  onSelect: () => void;
}

const useStyles = makeStyles({
  surface: {
    padding: "0",
    maxWidth: "560px",
    width: "92vw",
    overflow: "hidden",
    border: `1px solid ${tokens.colorNeutralStroke2}`,
  },
  body: {
    display: "flex",
    flexDirection: "column",
    gap: "0",
  },
  inputWrap: {
    padding: "12px 14px",
    borderBottom: `1px solid ${tokens.colorNeutralStroke2}`,
  },
  input: {
    width: "100%",
  },
  list: {
    maxHeight: "360px",
    overflowY: "auto",
    padding: "6px",
  },
  item: {
    display: "flex",
    alignItems: "center",
    justifyContent: "space-between",
    width: "100%",
    padding: "8px 10px",
    borderRadius: tokens.borderRadiusMedium,
    border: "none",
    backgroundColor: "transparent",
    textAlign: "left",
    cursor: "pointer",
    color: tokens.colorNeutralForeground1,
    ":hover": {
      backgroundColor: tokens.colorNeutralBackground1Hover,
    },
  },
  itemActive: {
    backgroundColor: tokens.colorNeutralBackground1Selected,
  },
  itemLeft: {
    display: "flex",
    flexDirection: "column",
    gap: "2px",
    minWidth: 0,
  },
  subtle: {
    color: tokens.colorNeutralForeground3,
  },
  empty: {
    padding: "24px 12px",
    textAlign: "center",
    color: tokens.colorNeutralForeground3,
  },
});

export function filterCommandItems(items: CommandItem[], query: string): CommandItem[] {
  const q = query.trim().toLowerCase();
  if (!q) return items.slice(0, 40);
  return items
    .filter((item) => {
      const hay = [item.label, item.subtitle ?? "", item.group, ...(item.keywords ?? [])]
        .join(" ")
        .toLowerCase();
      return hay.includes(q);
    })
    .slice(0, 40);
}

export interface CommandPaletteProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  items: CommandItem[];
}

export function CommandPalette({ open, onOpenChange, items }: CommandPaletteProps) {
  const styles = useStyles();
  const [query, setQuery] = useState("");
  const [selectedIndex, setSelectedIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);

  const filtered = useMemo(() => filterCommandItems(items, query), [items, query]);

  useEffect(() => {
    if (open) {
      setQuery("");
      setSelectedIndex(0);
      setTimeout(() => inputRef.current?.focus(), 0);
    }
  }, [open]);

  useEffect(() => {
    setSelectedIndex(0);
  }, [query]);

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setSelectedIndex((idx) => (filtered.length === 0 ? 0 : (idx + 1) % filtered.length));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setSelectedIndex((idx) =>
        filtered.length === 0 ? 0 : (idx - 1 + filtered.length) % filtered.length
      );
    } else if (e.key === "Enter" && filtered[selectedIndex]) {
      e.preventDefault();
      filtered[selectedIndex].onSelect();
      onOpenChange(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={(_ev, data) => onOpenChange(data.open)}>
      <DialogSurface className={styles.surface} onKeyDown={handleKeyDown}>
        <DialogBody className={styles.body}>
          <div className={styles.inputWrap}>
            <Input
              ref={inputRef}
              className={styles.input}
              appearance="underline"
              contentBefore={<SearchRegular />}
              placeholder="Jump to agent, view, or action..."
              aria-label="Command palette search"
              value={query}
              onChange={(_ev, data) => setQuery(data.value)}
            />
          </div>
          <div className={styles.list} role="listbox" aria-label="Command results">
            {filtered.length === 0 ? (
              <div className={styles.empty}>
                <Text size={200}>No matching agents or actions.</Text>
              </div>
            ) : (
              filtered.map((item, idx) => (
                <button
                  key={item.id}
                  type="button"
                  role="option"
                  aria-selected={idx === selectedIndex}
                  className={`${styles.item} ${idx === selectedIndex ? styles.itemActive : ""}`}
                  onClick={() => {
                    item.onSelect();
                    onOpenChange(false);
                  }}
                >
                  <div className={styles.itemLeft}>
                    <Text weight="medium" size={300}>
                      {item.label}
                    </Text>
                    {item.subtitle && (
                      <Caption1 className={styles.subtle}>{item.subtitle}</Caption1>
                    )}
                  </div>
                  <Caption1 className={styles.subtle}>{item.group}</Caption1>
                </button>
              ))
            )}
          </div>
        </DialogBody>
      </DialogSurface>
    </Dialog>
  );
}
