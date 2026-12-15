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
import { Fragment, type RefObject, useEffect, useMemo, useRef, useState } from "react";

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
    maxHeight: "min(420px, 52dvh)",
    overflowY: "auto",
    padding: "6px",
  },
  groupHeading: {
    padding: "8px 10px 4px",
    color: tokens.colorNeutralForeground3,
    fontWeight: tokens.fontWeightSemibold,
    letterSpacing: "0.08em",
    textTransform: "uppercase",
    fontSize: "11px",
  },
  item: {
    display: "flex",
    alignItems: "center",
    justifyContent: "space-between",
    gap: "12px",
    width: "100%",
    minHeight: "40px",
    padding: "8px 10px",
    borderRadius: tokens.borderRadiusMedium,
    border: "none",
    backgroundColor: "transparent",
    textAlign: "left",
    cursor: "pointer",
    color: tokens.colorNeutralForeground1,
    fontFamily: tokens.fontFamilyBase,
    ":hover": {
      boxShadow: `inset 2px 0 0 0 ${tokens.colorBrandStroke1}`,
    },
    ":focus-visible": {
      outlineStyle: "solid",
      outlineWidth: "2px",
      outlineColor: tokens.colorStrokeFocus2,
      outlineOffset: "-2px",
    },
  },
  // Deliberately NOT colorNeutralBackground1Selected: in the Teams
  // high-contrast theme that token is cyan (#1aebff), so white
  // Foreground1 text on it fails WCAG AA badly. Background2 + a brand
  // inset bar reads as "selected" in light, dark, and HC alike.
  itemActive: {
    backgroundColor: tokens.colorNeutralBackground2,
    boxShadow: `inset 3px 0 0 0 ${tokens.colorBrandStroke1}, inset 0 0 0 1px ${tokens.colorNeutralStroke2}`,
  },
  itemLeft: {
    display: "flex",
    flexDirection: "column",
    gap: "2px",
    minWidth: 0,
    flex: 1,
  },
  subtle: {
    color: tokens.colorNeutralForeground2,
  },
  truncate: {
    overflow: "hidden",
    textOverflow: "ellipsis",
    whiteSpace: "nowrap",
    minWidth: 0,
    maxWidth: "100%",
  },
  groupTag: {
    color: tokens.colorNeutralForeground3,
    flexShrink: 0,
    fontVariantNumeric: "tabular-nums",
    overflow: "hidden",
    textOverflow: "ellipsis",
    whiteSpace: "nowrap",
    maxWidth: "38%",
    textAlign: "right",
  },
  empty: {
    padding: "32px 16px 24px",
    textAlign: "center",
    color: tokens.colorNeutralForeground3,
    display: "flex",
    flexDirection: "column",
    gap: "6px",
    alignItems: "center",
  },
  footer: {
    display: "flex",
    alignItems: "center",
    gap: "16px",
    padding: "8px 14px",
    borderTop: `1px solid ${tokens.colorNeutralStroke2}`,
    color: tokens.colorNeutralForeground2,
  },
  kbd: {
    fontFamily: tokens.fontFamilyMonospace,
    fontSize: "11px",
    padding: "1px 5px",
    borderRadius: tokens.borderRadiusSmall,
    border: `1px solid ${tokens.colorNeutralStroke2}`,
    backgroundColor: tokens.colorNeutralBackground2,
    color: tokens.colorNeutralForeground2,
  },
});

function isSubsequence(needle: string, haystack: string): boolean {
  let i = 0;
  for (const ch of haystack) {
    if (ch === needle[i]) i += 1;
    if (i >= needle.length) return true;
  }
  return needle.length === 0;
}

/**
 * Fuzzy palette filter: exact substring beats keyword substring beats
 * subsequence (e.g. "cos" matches "Chief of Staff"). Stable within a rank.
 */
export function filterCommandItems(items: CommandItem[], query: string): CommandItem[] {
  const q = query.trim().toLowerCase();
  if (!q) return items.slice(0, 40);
  const terms = q.split(/\s+/).filter(Boolean);
  const scored: Array<{ item: CommandItem; score: number; index: number }> = [];
  items.forEach((item, index) => {
    const label = item.label.toLowerCase();
    const hay = [item.label, item.subtitle ?? "", item.group, ...(item.keywords ?? [])].join(" ").toLowerCase();
    const initials = label
      .split(/[^a-z0-9]+/)
      .filter(Boolean)
      .map((w) => w[0])
      .join("");
    let score = -1;
    if (terms.every((t) => label.includes(t))) score = 0;
    else if (terms.every((t) => isSubsequence(t, initials))) score = 1;
    else if (terms.every((t) => hay.includes(t))) score = 2;
    else if (terms.every((t) => isSubsequence(t, label) || isSubsequence(t, hay))) score = 3;
    if (score >= 0) scored.push({ item, score, index });
  });
  return scored
    .sort((a, b) => a.score - b.score || a.index - b.index)
    .slice(0, 40)
    .map((entry) => entry.item);
}

export interface CommandPaletteProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  items: CommandItem[];
  recents?: CommandItem[];
  onItemExecuted?: (id: string) => void;
  /**
   * Element that opened the palette (set by the owner before opening).
   * Takes precedence over internal focus tracking, needed because the
   * palette may mount lazily on first open, after which internal tracking
   * never observed the invoker.
   */
  invokerRef?: RefObject<Element | null>;
}

export function CommandPalette({
  open,
  onOpenChange,
  items,
  recents,
  onItemExecuted,
  invokerRef: externalInvokerRef,
}: CommandPaletteProps) {
  const styles = useStyles();
  const [query, setQuery] = useState("");
  const [selectedIndex, setSelectedIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const keyboardNavRef = useRef(false);
  const invokerRef = useRef<Element | null>(null);
  // Set when the palette closes by selecting an item (Enter/click). The
  // shell moves focus to the destination view on selection, so neither
  // restore path may refocus the invoker. This must also override the
  // owner-supplied external ref, which the owner only ever sets before
  // opening and never clears on selection.
  const suppressRestoreRef = useRef(false);

  // Recents show only for an empty query; any typed query hides them
  // entirely and the list behaves exactly as the plain filtered list.
  const visibleRecents = useMemo<CommandItem[]>(() => {
    if (query.trim() !== "") return [];
    return recents && recents.length > 0 ? recents : [];
  }, [query, recents]);
  const showRecents = visibleRecents.length > 0;

  const filtered = useMemo(() => {
    const base = filterCommandItems(items, query);
    if (visibleRecents.length === 0) return base;
    const recentIdSet = new Set(visibleRecents.map((item) => item.id));
    return base.filter((item) => !recentIdSet.has(item.id));
  }, [items, query, visibleRecents]);

  // Flat keyboard order: recents first, then the normal filtered list.
  // selectedIndex / aria-activedescendant / Enter / mouseEnter all index
  // this combined array so the Recent group is not a keyboard dead end.
  const flatItems = useMemo(
    () => (showRecents ? [...visibleRecents, ...filtered] : filtered),
    [showRecents, visibleRecents, filtered],
  );

  useEffect(() => {
    if (open) {
      suppressRestoreRef.current = false;
      setQuery("");
      setSelectedIndex(0);
      setTimeout(() => inputRef.current?.focus(), 0);
    }
  }, [open]);

  // The flat list can shrink under a stale selectedIndex (items replaced
  // while open); clamp so aria-activedescendant never points at a
  // non-rendered option and Enter stays live.
  useEffect(() => {
    if (selectedIndex >= flatItems.length) {
      setSelectedIndex(Math.max(0, flatItems.length - 1));
    }
  }, [flatItems.length, selectedIndex]);

  // Remember the last focused element while closed so Escape/backdrop close
  // can return focus there instead of dropping it on <body> (measured
  // defect). Capturing on open is too late: Fluent's focus trap (child
  // effect) moves focus into the dialog before this component's effect runs.
  useEffect(() => {
    if (open) return;
    const onFocusIn = (e: FocusEvent) => {
      if (e.target instanceof HTMLElement) invokerRef.current = e.target;
    };
    document.addEventListener("focusin", onFocusIn);
    return () => document.removeEventListener("focusin", onFocusIn);
  }, [open]);

  const markSelectionClose = () => {
    suppressRestoreRef.current = true;
    invokerRef.current = null;
    if (externalInvokerRef) externalInvokerRef.current = null;
  };

  const restoreInvokerFocus = () => {
    if (suppressRestoreRef.current) return;
    // Deliberately does not clear invokerRef: the open→closed effect below
    // re-applies focus after Fluent teardown and clears it there. Selection
    // paths (Enter/click) clear it themselves before closing.
    const invoker = externalInvokerRef?.current ?? invokerRef.current;
    if (invoker instanceof HTMLElement && invoker.isConnected) {
      window.setTimeout(() => invoker.focus(), 0);
    }
  };

  // Fluent's dialog teardown can move focus to <body> after our close-time
  // restore runs. Re-apply on the open→closed commit (post-unmount) via rAF.
  const prevOpenRef = useRef(open);
  useEffect(() => {
    const wasOpen = prevOpenRef.current;
    prevOpenRef.current = open;
    if (wasOpen && !open) {
      const suppressed = suppressRestoreRef.current;
      suppressRestoreRef.current = false;
      const invoker = suppressed ? null : (externalInvokerRef?.current ?? invokerRef.current);
      invokerRef.current = null;
      if (invoker instanceof HTMLElement && invoker.isConnected) {
        requestAnimationFrame(() => invoker.focus());
      }
    }
  }, [open, externalInvokerRef]);

  useEffect(() => {
    if (!open) return;
    // Only keyboard navigation scrolls. Mouse hover moving the active item
    // must never fight the pointer by scrolling the list under the cursor.
    if (!keyboardNavRef.current) return;
    keyboardNavRef.current = false;
    const active = flatItems[selectedIndex];
    if (active) {
      // Prior call omitted `behavior` (auto/instant, never smooth); keep
      // instant arrow-step scrolling rather than introducing smooth motion,
      // and name the reduced-motion case explicitly as "auto".
      const reducedMotion = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
      document.getElementById(`palette-option-${active.id}`)?.scrollIntoView?.({
        block: "nearest",
        behavior: reducedMotion ? "auto" : "instant",
      });
    }
  }, [open, selectedIndex, flatItems]);

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === "Escape") {
      // Explicit close + focus restore; do not rely solely on Fluent's
      // dialog Escape handling. Idempotent with onOpenChange(false).
      e.preventDefault();
      restoreInvokerFocus();
      onOpenChange(false);
    } else if (e.key === "Home") {
      e.preventDefault();
      keyboardNavRef.current = true;
      setSelectedIndex(0);
    } else if (e.key === "End") {
      e.preventDefault();
      keyboardNavRef.current = true;
      setSelectedIndex(Math.max(0, flatItems.length - 1));
    } else if (e.key === "ArrowDown") {
      e.preventDefault();
      keyboardNavRef.current = true;
      setSelectedIndex((idx) => (flatItems.length === 0 ? 0 : (idx + 1) % flatItems.length));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      keyboardNavRef.current = true;
      setSelectedIndex((idx) => (flatItems.length === 0 ? 0 : (idx - 1 + flatItems.length) % flatItems.length));
    } else if (e.key === "PageDown") {
      e.preventDefault();
      keyboardNavRef.current = true;
      setSelectedIndex((idx) => Math.min(Math.max(0, flatItems.length - 1), idx + 10));
    } else if (e.key === "PageUp") {
      e.preventDefault();
      keyboardNavRef.current = true;
      setSelectedIndex((idx) => Math.max(0, idx - 10));
    } else if (e.key === "Enter" && flatItems[selectedIndex]) {
      e.preventDefault();
      onItemExecuted?.(flatItems[selectedIndex].id);
      flatItems[selectedIndex].onSelect();
      // Selection navigates; the shell moves focus to <main>. Do not restore
      // focus to the invoker here, since that would fight the view-change focus.
      markSelectionClose();
      onOpenChange(false);
    }
  };

  const showGroupHeadings = filtered.length > 2;
  let lastGroup = "";

  const renderOption = (item: CommandItem, combinedIndex: number) => (
    <button
      key={item.id}
      type="button"
      role="option"
      id={`palette-option-${item.id}`}
      tabIndex={-1}
      aria-selected={combinedIndex === selectedIndex}
      className={`${styles.item} ${combinedIndex === selectedIndex ? styles.itemActive : ""}`}
      onMouseEnter={() => setSelectedIndex(combinedIndex)}
      onClick={() => {
        onItemExecuted?.(item.id);
        item.onSelect();
        markSelectionClose();
        onOpenChange(false);
      }}
    >
      <div className={styles.itemLeft}>
        <Text weight="medium" size={300} className={styles.truncate} title={item.label}>
          {item.label}
        </Text>
        {item.subtitle && (
          <Caption1 className={`${styles.subtle} ${styles.truncate}`} title={item.subtitle}>
            {item.subtitle}
          </Caption1>
        )}
      </div>
      <Caption1 className={styles.groupTag} title={item.group}>
        {item.group}
      </Caption1>
    </button>
  );

  return (
    <Dialog
      open={open}
      onOpenChange={(_ev, data) => {
        if (!data.open) restoreInvokerFocus();
        onOpenChange(data.open);
      }}
    >
      <DialogSurface className={styles.surface} aria-label="Command palette" onKeyDown={handleKeyDown}>
        <DialogBody className={styles.body}>
          {/* Own wrapper div: Fluent Dialog slot cloning drops custom
              classes on Surface/Body (measured round 12), plain divs keep them. */}
          <div className="h365-palette-surface">
            <div className={styles.inputWrap}>
              <Input
                ref={inputRef}
                className={styles.input}
                appearance="underline"
                contentBefore={<SearchRegular />}
                placeholder="Jump to agent, view, or action"
                aria-label="Command palette search"
                role="combobox"
                aria-expanded={flatItems.length > 0}
                aria-controls="hermes365-palette-listbox"
                aria-activedescendant={
                  flatItems[selectedIndex] ? `palette-option-${flatItems[selectedIndex]?.id}` : undefined
                }
                value={query}
                onChange={(_ev, data) => {
                  setQuery(data.value);
                  setSelectedIndex(0);
                }}
              />
            </div>
            <div className={styles.list} role="listbox" id="hermes365-palette-listbox" aria-label="Command results">
              {flatItems.length === 0 ? (
                <div className={styles.empty}>
                  <Text size={300} weight="semibold" style={{ color: tokens.colorNeutralForeground1 }}>
                    Nothing matches{query.trim() ? ` “${query.trim()}”` : ""}
                  </Text>
                  <Caption1 className={styles.subtle}>Try an agent name, a skill, or a view.</Caption1>
                </div>
              ) : (
                <>
                  {showRecents && (
                    <>
                      {/* biome-ignore lint/a11y/useSemanticElements: a listbox group cannot be a <fieldset>; div role=group is the ARIA widget pattern here */}
                      <div className={styles.groupHeading} role="group" aria-label="Recent">
                        Recent
                      </div>
                      {visibleRecents.map((item, idx) => renderOption(item, idx))}
                    </>
                  )}
                  {filtered.map((item, idx) => {
                    const combinedIndex = visibleRecents.length + idx;
                    const heading = showGroupHeadings && item.group !== lastGroup ? item.group : null;
                    lastGroup = item.group;
                    return (
                      <Fragment key={item.id}>
                        {heading && (
                          // biome-ignore lint/a11y/useSemanticElements: a listbox group cannot be a <fieldset>; div role=group is the ARIA widget pattern here
                          <div className={styles.groupHeading} role="group" aria-label={heading}>
                            {heading}
                          </div>
                        )}
                        {renderOption(item, combinedIndex)}
                      </Fragment>
                    );
                  })}
                </>
              )}
            </div>
            <div className={styles.footer} aria-hidden="true">
              <Caption1>
                <span className={styles.kbd}>↑↓</span> navigate
              </Caption1>
              <Caption1>
                <span className={styles.kbd}>↵</span> open
              </Caption1>
              <Caption1>
                <span className={styles.kbd}>esc</span> close
              </Caption1>
            </div>
          </div>
        </DialogBody>
      </DialogSurface>
    </Dialog>
  );
}
