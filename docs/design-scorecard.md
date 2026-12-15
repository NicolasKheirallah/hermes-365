# Design Scorecard: 24 metrics, target ≥ 9.5/10

Rounds 1–2 baseline (2026-12-15); per-round evidence appended in-place and logged below (through Round 18). Method: round-1 baseline (auditor 5.7 avg → fresh-eyes 8.2 → lead 8.6), then per-round multi-agent rebuilds with independent fresh-eyes re-scores (R5 8.50, R9 8.80, R10 8.84, R12 8.80, R14 8.86, R16 8.83, R18 8.77 — converged ≈8.8).

Tests (latest rounds): `pnpm build` ✓. Vitest 227/227 ✓. Playwright e2e 32/32 ✓ (axe serious/critical = [] on every view, light/dark/HC, 400px pane; live-region announcements + focus management; density persistence; SharePoint folder flow with seeded MSAL cache). Biome lint/format clean; typecheck clean. Swift companion builds + tests pass (runtime launchd behavior needs-live-check — see Round 11 log). Perf measured (localhost + CDP-emulated, labelled): Brotli wire 69KB; Fast3G data-ready 2.52s with Brotli vs 6.49s identity (round 11). Real-network timings still estimated/unavailable.

**Mean: ≈8.6/10 (Round 49/50 adopted; reviewers 8.1–8.83 across R49/R50, prior ≈8.8 on web-only evidence). Target ≥9.5 on every metric: NOT met.** Remaining blockers: live evidence frontier (real AT walkthrough #10/#21, live Teams host #18, real-network perf #17, all-view true-zoom sweep #11 — 375px + single 200%-emulation shell test now e2e-proven), setup-ui intentionally separate system (#4/#5/#24, dense 36px buttons above AA floor), Fluent-internal 36px tab sizing (#22). Round-48/49 residues closed: setup switch semantics + a11y tests, field floors, EmptyState error caller, PageHeader loud mismatch, silent-load/copy-failure honesty. Design-judgment ceilings: #14 density default (compact shipped as opt-in), #15 specificity (Teams-native mandate cap), #16 delight (deliberate quiet per DESIGN.md), #2 sparse-data voids inherent to fixture-scale data.

> Reconstruction note (2026-12-15): this file was overwritten by a parallel session at 11:56 CET, leaving only the last appended paragraph. It was reconstructed the same day from the lead session's authored round entries and score-update scripts. Round 1–8 log entries below are summarized from those records; Round 9+ entries are verbatim. Metric scores are the lead's adopted (reviewer-converged) values.

| # | Metric | Score | Current evidence |
|---|---|---|---|
| 1 | Visual hierarchy | 8.7 | Home brief-first single column; waiting queue above projects; Chief weakest (hero void) |
| 2 | Layout & whitespace rhythm | 8.4 | 920px Home column + ultrawide widths disciplined; Chief/Kanban sparse-data voids remain |
| 3 | Typography | 8.9 | One italic Segoe accent per title systemwide (incl. Kanban); Segoe numerals; ≤24px/20px≤560px |
| 4 | Color & elevation | 9.0 | Semantic tokens only; red reserved for badges/errors/targets; dark holds |
| 5 | Component consistency | 8.6 | Boxed action grammar unified (incl. Kanban board-admin row); disabled primaries token-pale |
| 6 | Navigation / IA | 8.8 | Grouped rail + counts + Approvals badge; Teams tab mode hides rail inside Chief/Approvals tabs; 375 icon-only by design |
| 7 | Task-path efficiency | 9.0 | Brief/approve/add-task one-row paths; palette recents measured (R9) |
| 8 | Microcopy / human voice | 8.9 | "Nothing moves until you say so", will-act-on target box, per-column empty copy, scoped error headlines |
| 9 | States completeness | 8.9 | Zero-state disabled+described; scoped Diagnostics banners; Kanban loading distinct from empty; decided-history present |
| 10 | Accessibility (WCAG 2.2 AA) | 9.1 | Axe 0 serious/critical on every view + HC (e2e); focus walks + tree audit measured; live-region e2e. Real AT walkthrough pending |
| 11 | Responsive / zoom | 8.8 | All-view 375px sweep overflow-clean; tabs wrap ≤560px; zoom beyond captured widths estimated |
| 12 | Motion & reduced-motion | 9.0 | Staggers/palette/turns computed-verified both preferences (R12 probe); in-class guards zero duration+delay |
| 13 | Data truthfulness | 9.0 | "—" (unmeasured) vs 0 distinction; token-usage-unavailable label; full-list running counts |
| 14 | Ops density | 8.4 | Compact density toggle shipped + persisted; comfortable default airy at sparse data (product judgment) |
| 15 | Specificity / neighbor test | 8.5 | Italic-accent system + "h" badge structural on all surfaces; Teams-native Fluent chrome caps distinctiveness |
| 16 | Signature delight | 8.4 | Accent + motion system shipped; ceiling is deliberate restraint per DESIGN.md |
| 17 | Performance hygiene | 9.0 | Brotli-preferred (69,110B wire measured); async boot pre-warm; Fast3G emulated 2.52s. Real-network pending |
| 18 | Dark & high-contrast fidelity | 9.0 | Dark shots + HC axe/forced-colors probe measured; live Teams host unverified |
| 19 | First-run / empty states | 8.8 | Conditional zero hints; Brief/Skills/starters disabled with reason; honest "— skills" |
| 20 | Error recovery | 8.8 | Scoped banners with local Retry+Details (Diagnostics/Knowledge); people-search disabled under principals error |
| 21 | Keyboard fluency | 9.0 | Palette chords + Escape-focus restore (e2e), shortcuts dialog truthful, focus walks measured. Live walk pending |
| 22 | Polish details | 8.6 | 375 wraps/clips fixed (R13–R17); residues: Kanban 4th-column fade clip at 1280, disabled pale text, tab orphans |
| 23 | Trust & safety | 9.1 | Will-act-on target + expiry + two-step confirms (web + macOS companion); scoped RBAC errors |
| 24 | Cross-surface cohesion | 8.9 | Serif-accent titles + hairlines + boxed grammar consistent light/dark/HC incl. Kanban/Run |

## Round log

Round 1 (2026-12-15): baseline audit 5.7 → 4-agent rebuild → fresh-eyes 8.2 → lead 8.6. Foundation in packages/ui (editorial PageHeader with eyebrow + titleAccent, EmptyState, grouped palette, markdown rendering, dvh fix); DESIGN.md codified the editorial layer and the serif=Hermes's-voice device; this scorecard created.

Round 2 (2026-12-15): signature pass (serif numerals, view transitions, serif "h" badge), ultrawide widths, keyboard/perf/zero-agent verifier. Palette Escape-focus defect found and fixed (focusin invoker + rAF restore; later superseded by owner-passed invokerRef).

Round 3 (2026-12-15): API deep dive (8 agents). Route↔client↔UI audit: all 81 client methods gained callers. Wired persisted session-create, Kanban task edit, Block/Unblock, Planner dropdown pickers, SharePoint site picker + document read-back (inert text), single-run poll, CLI task detail, Diagnostics service metrics + test activity notification.

Round 4 (2026-12-15): gzip compression measured (260,217→79,709B); deep-a11y probe; live smoke 4/4 (Hermes 0.23.1, 80 agents).

Round 5 (2026-12-15): fresh reviewer 8.50 → fixed 6 defects (zero-state actions, separator grouping, chat Recent conversations, scoped Diagnostics banners, Graph people-picker UI, chip truncation). Skill-count guessed-slug bug and Recent-activity humanization also fixed. Brotli preferred (260,549→69,110B).

Round 6 (2026-12-15): serif-accent titles systemwide, serif metric numerals, palette recents (≤5 persistent), Zod deferral off first paint (browser-idle gated), es2022 target.

Round 7 (2026-12-15): merged into the Round 8 entry below (palette Escape-focus and approvals focus-to-heading fixes shipped and e2e-verified with that round; no separate log line was recorded at the time).

Round 8 (2026-12-15): Approvals "Recently decided" history (audit-sourced, successful decisions only); TeamsJS framed-context gate shipped in teams-auth.ts (framed‖opener‖nativeInterface; provably identical fallback); Kanban serif title (mtime-guarded). Published-counts era totals: vitest 203/203, e2e 31/31.

- Round 9 (2026-12-15): fresh-eyes re-score 8.80 (vs scorecard 8.82 — converged). Round-5 defects verified fixed in shots; remaining fixes: zero-state hints copy, separator dots hidden ≤560px, chat hero recent conversations + humanized skill starter, agent-chip running separator, Diagnostics people-search disabled under principals error, legacy "Chat" copy -> "conversation", Approved/Denied short labels, RunView usage "Unavailable" label + Back-to-Agents exits, markdown/palette mono tokens, Kanban serif title (mtime-guarded). Parallel session's KanbanView extraction integrated (its e2e tests pass in-suite); Kanban 30px dropdown / loading-state / error-live-board fixes applied at integration once its 10-min quiet window elapsed (607s verified; targeted Kanban e2e green). Build ✓ vitest 218/218 ✓ e2e 31/31 ✓ (isolated port). Scores above are reviewer-converged (≈8.8 mean). Goal remains ACTIVE: real AT walkthrough, live Teams host, and real-network perf are the only remaining evidence frontier.

- Round 10 (2026-12-15): schema of evidence carried forward — fresh-eyes re-score 8.84 (converged). Zero-state Brief/Skills/starters disabled+described with faded chip styling; status separator glyphs hidden ≤560px (screenshot-verified); chat hero humanized skill starter + Recent conversations + duplicate avatar dropped; Diagnostics errors scoped per-section (principals banner inside Who-can-access with local Retry — screenshot-verified in HC+compact), people-search disabled+dimmed under principals error; Graph people-picker for principal grants (owner-only users/search route + client + OpenAPI; manual OID under disclosure); Kanban 36px targets ×18 (guarded agent), loading state distinct from empty, create controls disabled under board error, no-projects CTA banner; TeamsJS gate shipped and later behaviorally verified (round 10 probe: standalone 0 TeamsJS requests, framed chunk fetched + shell renders via fallback); palette recents (≤5 persistent, combined keyboard order); Brotli preferred compression (260,549→69,110B measured); Zod deferral off first paint (browser-idle gated, test semantics preserved); serif-accent titles systemwide incl. Kanban + serif metric numerals; live-region/focus e2e (approvals announce+focus, palette Escape both chords, density persist) catching and fixing 2 focus defects. Build ✓ vitest 218/218 ✓ e2e 31/31 ✓ (isolated-port verified; parallel-session KanbanView/RunView extraction integrated, its tests pass in-suite; shared-tree rebuild races documented). Mean ≈8.8 reviewer-converged.

- Round 11 (2026-12-15): premium-motion pass (list mount staggers in Notifications/Automations/Knowledge/Capabilities, palette scale-open, SP hover lift; all class-based delays with in-class reduced-motion guards, transform/opacity only) + chat turn mount animation + streaming status line; Chief "Active now" runs strip fills sparse hero (silent-fail fetch); Agents-375 sort/filter stack full-width ≤560px + Set-Chief outline grammar; chip running-count separator; Diagnostics Chat->conversation copy. macOS companion design audit found P0s (1-click approve/stop/clear-secret, no loading states, 0-vs-unknown ambiguity, no a11y labels, mini targets, badge glyph collisions) — fixes shipped: two-step confirms with risk/target + editable deny reason, recoverable Start via launchctl bootstrap, honest loading/unknown states with HTTP-code-aware errors (502 recorded-but-unforwarded distinguished), per-item a11y labels + combined status rows + Cmd+R, pending-count menu-bar badge + distinct down-state glyphs, per-section Setup feedback. swift build + 3 CompanionTests pass (launchd/MenuBarExtra rendering needs-live-check — flagged). Perf measured under CDP throttling: Fast3G (150ms RTT, 1.6Mbps) Home data-ready 2.52s / 281KB JS with Brotli vs 6.49s / 1,214KB identity (2.58x, localhost+mock-API labelled); CPU 4x no measurable effect. Build ✓ vitest 220/220 ✓ swift ✓ e2e 31/31 ✓ (isolated-port verified; one density-persist timeout from parallel-session rebuild interference, passes solo in 1.7s). Mean ≈8.8. Goal remains ACTIVE: real AT walkthrough, live Teams-host validation, real-network perf unchanged.

- Round 12 (2026-12-15): fresh-eyes re-score 8.84→8.80 convergence (no metric ≥0.5 disputed; cover-the-logo PASS on all surfaces incl. Kanban). Fixes: zero-state hint copy conditional + projects CTA→Diagnostics at zero agents; status separator glyphs hidden ≤560px (screenshot-verified, no leading dot); Agents tabs wrap ≤560px instead of clipping; chip secondary wraps with grouped dot+running segment; Diagnostics people-search disabled+dimmed under principals error, legacy "Chat" copy corrected, test buttons renamed with tooltips; RunView token-usage "Unavailable" label + Back-to-Agents/Go-to exits; markdown/palette mono tokenized; Kanban (parallel session's view) — its own session applied the same fade/outline fixes convergently, root applied 36px dropdown floor + board loading state + create-controls disabled under board error + no-projects CTA at 607s quiet (targeted Kanban e2e green). Motion behavior probe-verified: staggers/palette/turns correct durations under no-preference, ~0 under reduced-motion (in-class guards), with one measured defect found+fixed — palette surfaceAnim class dropped by Fluent Dialog slot cloning, replaced by global CSS class on an owned wrapper div (computed-verified 0.16s open / ~0s reduced). Build ✓ vitest 218/218 ✓ e2e 31/31 ✓ isolated-port (+ palette regression subset green after wrapper move). Mean ≈8.8. Goal remains ACTIVE: real AT walkthrough, live Teams host, real-network perf unchanged.

- Round 13 (2026-12-15): 375px visual sweep extended to every remaining view (approvals/capabilities/knowledge/automations/notifications/diagnostics/chief captured light at 375 — all overflow-clean). Fixes from sweep: Knowledge tabs wrap ≤560px instead of clipping mid-word; Automations row actions unified to boxed grammar (Pause/Edit outline, Delete outline+danger, confirm-delete stays primary). Kanban visual verification: columns edge-fade present, Done/Review outlined, dropdown 36px, serif title — parallel session's own convergent fixes confirmed in shots. Mean ≈8.8 (reviewer-converged; #5/#22 +0.1). Goal remains ACTIVE: remaining frontier is real AT walkthrough, live Teams-host validation, real-network perf.

- Round 14 (2026-12-15): fresh-eyes re-score 8.84 (converged, no metric disputed ≥0.5; cover-the-logo PASS on all surfaces incl. Kanban). Visual defect hunt across the new 38-shot set (375px sweep of every view) found Projects tab mid-word clip, Kanban masked-column clip, chip metadata hyphen-wrap, Automations ragged action wrap — fixes: Projects/Knowledge tabs wrap ≤560px (mask removed there), chip secondary truncates with title recovery + grouped dot/running segment, Automations status badge moved to title line with unified boxed actions (Delete outline+danger), Approvals Details + Knowledge project toggle + Diagnostics test actions to outline grammar, composer footer wraps with Send pinned right. Kanban column-mask removal deferred: parallel session applied convergent fade/outline fixes itself (verified read-only) and owned the file during the round. Build ✓ targeted e2e (touched views) green on isolated port. Mean ≈8.8 converged across three independent reviewers (8.80 / 8.84 / 8.80). Goal remains ACTIVE: AT walkthrough, live Teams host, real-network perf unchanged.

- Round 15 (2026-12-15): 375px visual sweep completed for every view (all overflow-clean) + Kanban deep verification (axe 0/0 populated board, focus clean, 375 overflow 0) found: Kanban chrome stack consumed 45% of 1280 viewport (88% at 375), priority caption clipped when details open, no loading state, live create controls under board error. Fixes: swarm row collapsed behind disclosure (board +44px), Add details outlined, priority caption flexBasis 100%, 36px dropdown floor, boardLoaded loading caption, create controls disabled under loadError, no-projects CTA banner — applied under mtime protocol at ≥10-min quiet (parallel session's convergent fade/outline fixes verified present). Docs-truth audit: 10 drifts fixed (README Kanban nav + /help + session wording, DESIGN shell dimensions 248/68/52/min(340px,88vw), DESIGN density/pulse/shortcuts/recents devices, FEATURES shipped-features bullet, backlog skeleton/open-item hygiene, scorecard header refresh + Round 7 log line + trailing-pipe cleanup). Build ✓ vitest 220/220 ✓ e2e 31/31 ✓ targeted Kanban green ✓ screenshots kanban-1280 verified. Mean ≈8.8 (reviewer-converged). Goal remains ACTIVE: AT walkthrough, live Teams host, real-network perf unchanged frontier.

- Round 15 addendum (user-directed Home redesign): right rail restructured — Chief of Staff elevated above agents; agents list replaced by running-first compact rows (≤3, full-list running count) or an avatar-cluster summary ("N agents ready") when idle, removing the 6-row roster from Home (full directory remains one click away in Agents). Status label clarified to "active runs" vs rail "agents working now". Screenshot-verified at 1280.

- Round 16 (2026-12-15): Kanban chrome stack closed (swarm behind disclosure, Add details outlined, priority caption full-width, columns basis 224px <1600px so 4th column fits at 1280 with fade peek); compression cache pre-warmed at boot (first-hit vendor Brotli 456ms -> ~1ms measured, healthz responsive throughout warmup, 52/52 variants); docs-truth pass (README nav/commands/sessions, DESIGN shell dimensions + density/pulse/shortcuts/recents devices, FEATURES shipped-features bullet, backlog skeleton/open hygiene, scorecard header + trailing-pipe cleanup); OpenAPI parity restored for parallel session's 22 new Kanban routes (22/22 documented, methods from registrations). Build ✓ vitest 224/224 ✓ e2e targeted green (isolated port) ✓ targeted Kanban green ✓. Mean ≈8.8 (reviewer-converged). Goal remains ACTIVE: AT walkthrough, live Teams host, real-network perf unchanged.

- Round 16 correction (2026-12-15): boot pre-warm initially compressed synchronously (Brotli q11 per file blocked the event loop up to ~450ms, starving async bot-flow timers — caught by tests/integration-service.test.ts deterministic failure). Warmup now compresses via async zlib (libuv pool) with identical cache semantics; bot-flow test passes 2/2 isolated reruns, SPA compression tests green, first-hit-after-warmup unchanged (~1ms). Kanban priority caption also fixed (flexBasis 100%, no right-edge clip).

- Round 17 (user-reported): Teams tab-strip vs in-app rail desync fixed via tab mode — path entries (/app/chief-of-staff, /app/approvals from the parallel session's 3-tab Teams manifest) hide the in-app rail so the Teams strip is the single navigation there; hash entries keep full Workspace chrome; palette/hash navigation away exits tab mode and the rail returns. Probe-verified 4/4 cases. Home simultaneously restructured to a single 920px column (brief -> status -> waiting queue -> projects -> chief row -> compact agents) with Recent activity removed per user direction (audit lives in Notifications). Targeted shell e2e green.

- Round 17 continued (2026-12-15): Kanban cards collapsible per user request — chevron disclosure per card (aria-expanded, 36px), long titles (>60 chars) start collapsed with 2-line clamp hiding assignee/actions, short titles expanded; applied under mtime protocol after parallel writer paused (620s quiet verified), e2e kanban test green, screenshot-verified. SharePoint folder flow gained real e2e coverage (seeded MSAL cache helper + SP list/calendar fixture routes; folder→back→read test passes, 20s first assertion documented with measured MSAL boot-iframe cause). Knowledge SP reader now scrolls into view on open (reduced-motion aware). Kanban board-admin row (parallel session) still has bare-text Rename/Archive — flagged for next quiet window.
- Round 19 (2026-12-15): Kanban column fit closed — the ≤1599px basis change
  alone was clamped by minWidth:248px outside the media query (found by the
  guarded agent's screenshot FAIL); basis+minWidth now 208px ≤1599px, so at
  1280px four columns render fully readable with the 5th peeking into the
  fade as scroll cue (screenshot-verified). Perf stack re-verified:
  async pre-warm keeps /healthz ≤3ms throughout the ~1.6-1.9s warmup (vs
  300ms sync-era max), post-warmup first-hit ~1ms, cold-boot first-400ms
  lazy-compress edge documented by design, OpenAPI registry 111 paths.
  Board-admin actions (Rename/Archive) outlined to match row grammar.
  Build ✓ targeted e2e green ✓. Mean ≈8.8 (converged). Goal remains ACTIVE:
  AT walkthrough, live Teams host, real-network perf unchanged frontier.
  Note: this file was overwritten by a parallel-session write at 11:56 CET
  (only the last paragraph survived); reconstructed same day from authored
  round entries — see Reconstruction note at top.
- Round 20 (2026-12-15): API wiring re-audit (110 client methods: 105 wired,
  5 dead — setKanbanBoardWorkdir/export/import/reassign wiring deferred to
  guarded KanbanView edits; redundant getKanbanTaskRuns deleted), orphan
  POST /kanban/gc wired (client gcKanbanBoard + Run GC admin button),
  OpenAPI parity restored (POST /boards documented; 44/44 concrete ops).
  Kanban task dialog verified at 375/1280 (axe 0): dropdown-over-Assign/
  Link-Parent paint overlap at 375 fixed (minWidth/maxWidth on comboboxes,
  measured 18-35px overlap -> 8px gap), Esc focus now restores to the task
  card button (data-kanban-task-title + closeTaskDialog), DialogActions
  Done 32px -> target44 (measured 37px). Perf stack re-verified: async
  pre-warm keeps /healthz ≤3ms during ~1.7s warmup, post-warmup first-hit
  ~1ms, 111 OpenAPI paths. Build ✓ targeted e2e green ✓. Mean ≈8.8.
  Goal remains ACTIVE: AT walkthrough, live Teams host, real-network perf.
- Round 21 (2026-12-15): last 4 dead Kanban client methods wired (board
  default-workdir set + board export in the rename form; board import beside
  create-board; task reassign with reclaim checkbox beside Assign) — client
  surface now 109/109 public methods with production callers, 0 dead.
  Board-admin row collapses behind "Board tools" disclosure on narrow panes
  (default open ≥960px, desktop unchanged). Applied under mtime protocol
  (window opened at poll 9, 647s quiet); typecheck/biome/build clean,
  isolated-port Kanban e2e green (default 4178 held by the live user
  service — left running). Mean ≈8.8 (converged). Goal remains ACTIVE:
  AT walkthrough, live Teams host, real-network perf unchanged frontier.
- Round 21 addendum (user-reported ultrawide dead space): Kanban, Agents,
  and Capabilities pages now fill the canvas at ≥1600px (maxWidth none;
  board/directory columns stretch edge-to-edge, screenshot-verified at
  2560px). ProjectsView retains its 1440px cap until its writer pauses
  (parallel session active there); list views (Approvals/Knowledge/
  Automations/Notifications/Diagnostics) keep editorial measure caps by
  design. Screenshot script gained kanban/agents/capabilities 2560px shots.
- Round 22 (2026-12-15, user-directed): Microsoft default font adopted —
  every serif stack (9 sites: App brand/rail numerals, Home hero/status,
  PageHeader accents, markdown blockquotes) swapped to Fluent's Segoe UI
  base (tokens.fontFamilyBase); italic accent semantics retained in Segoe.
  DESIGN.md serif doctrine rewritten accordingly. Ultrawide fill completed
  on all remaining pages (Projects, Approvals, Knowledge, Automations,
  Notifications, Diagnostics, ChannelConfig, Run page: ≥1600px maxWidth
  none; Home 920px single-column and chat 820px measure kept by design).
  Screenshot-verified at 2560px (Projects/Approvals edge-to-edge).
- Round 22 (2026-12-15): fresh re-score 8.74 post-Segoe (Segoe switch cost
  #15 specificity -0.6 and #16 delight -0.5 per reviewer — user-directed
  Microsoft-default-font tradeoff, recorded honestly; cover-the-logo now
  passes as a system, fail-leaning per-surface on utility pages). Post-commit
  verification caught 1 deterministic unit failure: metrics backup scan
  resolved CWD/backups for :memory: DBs (live-service backups suppressed the
  no_scheduled_backup alert) — production guard added, 56/56 regression +
  227/227 suite green on rerun. Remaining reviewer defects fixed: Home 375
  section-header clip (wrap ≤560px, title unwraps), zero placeholder suffix
  dropped (hint carries the reason), ultrawide inner measures capped
  (Agents description ≤560px, Approvals will-act-on ≤960px), Kanban
  board-tools default-collapsed <1600px, "Dispatch…" renamed "Dispatch
  workers". Screenshot-verified at 375. Mean ≈8.8 (scorecard) / 8.74
  (reviewer). Goal remains ACTIVE: AT walkthrough, live Teams host,
  real-network perf + Segoe-mandate ceilings on #15/#16 unchanged frontier.
  Post-commit fixes (system.ts guard + 4 view tweaks) uncommitted at round end.
- Round 23 (2026-12-15): Segoe switch computed-verified (identical Fluent
  stack on every sampled element: H1 accents, numerals, rail pulse, markdown
  output; zero serif stacks remain in source). Chief empty-hero distributed:
  Active-now strip anchored above composer with honest idle line (screenshot
  verified). Post-commit fixes committed as follow-up (metrics guard, 375
  clips, ultrawide inner caps, README 0.2.0/0.3.0 history). Mean ≈8.8
  (reviewer 8.74 post-Segoe). Goal remains ACTIVE: AT walkthrough, live
  Teams host, real-network perf unchanged frontier.
- Round 24 (2026-12-15): fresh re-score 8.82 (exact convergence with
  scorecard; Segoe-era cover-the-logo passes as system, lean-fail per
  utility surface — user-directed tradeoff). Kanban affordances closed:
  Board-tools disclosure now boxed outline + chevron (default-collapsed
  <1600px), Launch swarm merged into the add-task row (no orphan row),
  disabled primary labels legible via target44 :disabled foreground
  override (screenshot-verified). Pane-width sweep at 640/768/900 in
  progress by verifier (report pending at log time). Mean ≈8.8.
  Goal remains ACTIVE: AT walkthrough, live Teams host, real-network
  perf + Segoe/comfortable mandates unchanged frontier.
- Round 24 continued (2026-12-15): pane-width sweep (640/768/900 × 5 views):
  zero horizontal overflow everywhere, rail auto-collapses ≤900 inclusive,
  topbar fits. Fixes: unnamed cold-load spinners given labels (axe
  aria-progressbar-name serious, transient) in Home/ModelPicker/Projects;
  Agents tabs + sort inner button raised to 36px floor; narrow topbar
  search/shortcuts buttons minWidth 36px. Accepted residues: Agents meta
  ellipsis band 821-1100px, sort/filter zigzag ≤900 cosmetic, Kanban 640
  peek fade nit. Mean ≈8.8 (R24 reviewer 8.82 exact convergence).
- Round 26 (2026-12-15): board-admin forms verified (axe 0, no overflow,
  44px targets at 375/1280 incl. unbound import branch via override);
  polish fixes applied — visible labels for Export/Import inputs, admin
  inputs fill wrappers (were 178px fixed), import slug placeholder
  shortened, taskActionButton disabled legibility; Agents identity track
  shrinks <1100px (meta wrap band). Committed and pushed with R24/R25
  fixes (tree clean, origin in sync). Mean ≈8.8 (R24 reviewer 8.82).
  Goal remains ACTIVE: AT walkthrough, live Teams host, real-network
  perf + Segoe/comfortable mandates unchanged frontier.
- Round 27 (2026-12-15): High-Contrast sweep (theme + forced-colors).
  Found: Fluent HC hover token (colorNeutralBackground1Hover = #1aebff cyan)
  pairs with white foreground at ~1.4:1 — any hovered row failed axe
  contrast in HC (Agents row measured serious x4). No foreground token pairs
  with that fill across all three themes (verified from theme values), so
  all 11 hover-fill sites + 2 skillOptionActive fills now use an inset
  brand-accent bar instead of a fill (zero Background1Hover remain;
  screenshot + axe-clean recheck). Forced-colors mode passes (Fluent
  primary opt-out noted, legible). Mean ≈8.8 (R24 reviewer 8.82).
  Goal remains ACTIVE: AT walkthrough, live Teams host, real-network
  perf + Segoe/comfortable mandates unchanged frontier.
- Round 28 (2026-12-15): fresh re-score 8.83 (exact convergence; Segoe-era
  cover-the-logo passes as system). Palette dialog gained accessible name
  (axe aria-dialog-name serious, found by hover probe). Light/dark hover
  accent bars verified (no layout shift beyond intended -1px lift, axe
  clean while hovered). Knowledge Save-button disabled legibility via
  actionBtn :disabled foreground. Home 375 section header: wrap threshold
  narrowed to ≤340px so titles wrap balanced with action on same row
  (screenshot-verified). Accepted residues: Agents-2560 row void (inherent
  full-width row), Chief mid-void (anchored strip tradeoff), Kanban Running
  peek fade (intentional scroll cue). Mean ≈8.8. Goal remains ACTIVE:
  AT walkthrough, live Teams host, real-network perf frontier unchanged.
- Round 29 (2026-12-15): README asset screenshots regenerated from current
  build (47/47, Segoe era: single-column Home, Kanban tools disclosure,
  collapsible cards, legible disabled states) and committed/pushed.
  No code changes this round. Mean ≈8.8 (R28 reviewer 8.83). Goal remains
  ACTIVE: AT walkthrough, live Teams host, real-network perf frontier.
- Round 30 (2026-12-15): milestone re-score 8.80 (six-reviewer band
  8.74-8.86, no metric disputed ≥0.5). Keyboard-only journey verified
  (palette -> Approvals -> Approve at Tab stop 18 -> decision announced ->
  H1 focus; 375 rail labels + Esc restore) with one defect fixed:
  approve-confirm lost focus to BODY on transition (now autoFocus, mirroring
  deny branch). Disabled-label legibility unified (Conversation Send via
  target44 :disabled, Home Brief/Skills inline foreground, starters
  opacity 0.8 — screenshot-verified readable). Agents ultrawide rows:
  description track capped 480px ≥1600 with actions margin-left auto
  (adjacent-packed, screenshot-verified). Committed and pushed.
  Goal remains ACTIVE: AT walkthrough, live Teams host, real-network
  perf + Segoe/comfortable mandates unchanged frontier. After 30 rounds
  the measurable in-repo defect set is exhausted at polish level;
  remaining gap is evidence/mandate, honestly recorded.
- Round 31 (2026-12-15): extreme-length stress (353ch descriptions, 242ch
  task titles, 95ch ARN targets — zero document overflow at 375/1280):
  title-recovery added to chip name, Agents description, Home project/
  approval truncations; descriptions line-clamped (3) in list contexts
  instead of full-wrap ballooning (319px cards -> clamped); Chief badge
  nowrap. Empty-state sweep (zero projects/decisions/jobs/audit/skills):
  Automations empty promoted to centered icon+title block, Notifications
  Export disabled at 0 events, Capabilities search/scope hidden at 0
  skills, Home zero-projects CTA secondary weight. Committed and pushed.
  Mean ≈8.8 (R28 reviewer 8.83). Goal remains ACTIVE: AT walkthrough,
  live Teams host, real-network perf frontier unchanged.
- Round 32 (2026-12-15): fresh re-score 8.80 (exact convergence, no metric
  disputed ≥0.5). Remaining measurable defects closed: palette dialog
  accessible name (axe serious); disabled-label legibility unified
  (Automations Create Job + Diagnostics Search via actionBtn :disabled
  foreground; Conversation Send + Home Brief/Skills done R30); Kanban 375
  search stacks full-width with shorter placeholder; Knowledge empty
  decisions block moved above the record form (visible without scrolling
  at 375). Accepted residues: Knowledge tabs stack 1-per-row at 375
  (Fluent tab sizing wins over descendant overrides — functional and
  accessible), Agents-2560 row void (inherent full-width layout), Chief
  mid-void (anchored-strip tradeoff), Kanban Running peek fade (scroll cue).
  Committed and pushed. Goal remains ACTIVE: AT walkthrough, live Teams
  host, real-network perf + Segoe/comfortable mandates unchanged frontier.
- Round 33 (2026-12-15): Knowledge tabs ≤560px icon-hide applied (text-only
  tabs); 1-per-row stack persists because Fluent Tab internal min-width/
  padding overrides descendant compaction (measured) — accepted documented
  residue (functional, 36px+ targets, labeled). Committed and pushed.
  Mean ≈8.8 (R32 reviewer 8.80). Goal remains ACTIVE: AT walkthrough,
  live Teams host, real-network perf frontier unchanged.
- Round 34 (2026-12-15): Compact-density light sweep (seeded localStorage,
  first clean light captures): no overflow/clipping, axe clean (tabster
  sentinel excluded per project gate). Defect: zoom 0.88 shrank 36px-layout
  controls to 31.7px rendered (≥24 WCAG floor but below house 36). Fixed by
  raising measured offenders to 41px layout (Home small buttons, prompt
  input, Brief/Skills 44px; Agents tabs/sort/filter 41px) so compact renders
  ≥36px. Accessibility-tree audit of tab-mode/dialog/palette surfaces in
  flight at log time. Committed and pushed. Mean ≈8.8. Goal remains ACTIVE.
- Round 34 continued (2026-12-15): accessibility-tree audit (tab mode,
  Kanban dialog, palette, Home) — tab-mode landmarks clean (nav absent by
  design), dialog semantics pass, palette activedescendant verifies.
  Medium defect fixed: Fluent Tabster aria-hides background without inert —
  programmatic focus into background succeeded while modal open. App now
  toggles native inert on #root while any [role=dialog] exists (dialogs
  portal outside #root), cleared on Escape/inside-dialog pointer capture
  so focus restore ordering wins (probe + e2e verified 2/2 after one
  load-induced flake). Home rows gain separator aria-labels; Waiting/
  Projects sections named landmarks; Kanban column headers are h3.
  Compact-density light sweep: zoom 0.88 shrank 36px controls to 31.7px —
  offenders raised to 41px layout (≥36px rendered). Committed and pushed.
  Mean ≈8.8. Goal remains ACTIVE: AT walkthrough, live Teams host,
  real-network perf frontier unchanged.
- Round 34 correction (2026-12-15): Home row/section aria-labels added in
  R34 were reverted same-day — axe label-content-name-mismatch (visible
  text must be contained verbatim in the accessible name; comma-joined
  labels fail). Inert background toggling gained a 1s suppression window
  after close gestures (exit-animation mutations re-added inert and
  swallowed palette focus restore — flake 1/3 runs pre-fix, 3/3 green
  post-fix). Net R34 HomeView diff vs R33: none (labels fully reverted).
- Round 35 (2026-12-15): fresh re-score 8.82 (exact convergence, Δ0 on all
  24 metrics vs scorecard). Kanban batch flow verified end-to-end
  (select → bar → complete/archive/clear, correct POST bodies, axe clean)
  and hardened: Complete now confirm-gated like Archive (was instant,
  asymmetric irreversibility), selection checkboxes 32px → 44px min-hit,
  stale success banner cleared on new selection/confirm, batch bar is a
  labelled section with the count as sole live region. Accepted residues:
  Chief mid-void (anchored strip tradeoff), Kanban-375 chrome height
  (disclosures already collapse admin; search/create stay visible by
  design), Knowledge tab stack (Fluent internal sizing), Agents-2560 row
  void (full-width rows), Kanban Running peek fade (scroll cue).
  Committed and pushed. Mean ≈8.8 (eight reviewers band 8.74-8.86).
  Goal remains ACTIVE: AT walkthrough, live Teams host, real-network
  perf + Segoe/comfortable mandates unchanged frontier.
- Round 36 (2026-12-15): dense-board verification (85 tasks, axe clean,
  cap/toggle + nested scrolls verified, render 183ms mocked) → board-tools
  default-collapsed at all widths (ultrawide fold burial), SR aria-labels
  truncated at 60ch, column headers h3→h2. Discussion/Deliverables tabs
  verified (axe 0, overflow 0 both widths): dead preselect fixed (effect on
  agents load, touched-guarded), Deliverables now surfaces worktreeMsg load
  errors instead of masking as empty, tab fade mask removed (washed out
  Settings even when fitting), tab counts hidden ≤560px (Knowledge tabs now
  2-per-row at 375, screenshot-verified; Projects sub-tabs same pattern),
  discussion stream errors parse server .error like request(). Fixtures
  gained worktrees/diff/discussions+SSE/boards handlers (Deliverables no
  longer masks 404s as empty in e2e either). Committed and pushed.
  Mean ≈8.8. Goal remains ACTIVE: AT walkthrough, live Teams host,
  real-network perf frontier unchanged.
- Round 37 (2026-12-15): fresh re-score 8.83 (converged; Board-tools
  collapsed all widths, swarm merged, Knowledge tabs 2-per-row verified in
  stills). Dense-list verification: 120 audit events (50-row cap + Show-all
  expands in 66ms, filters exact, axe clean) and 30 jobs render clean;
  ~10s first-card latency measured is the headless MSAL boot gate (same
  harness pattern as R25 SP test), not list rendering (10ms) — flagged
  needs-live-check for cache-miss Teams users. Fixes: job names line-clamp
  (2) + title + anywhere-wrap (were full-wrap bloating rows +45-50%);
  Notifications Clear filters now available whenever filters are active
  (was zero-result only). Committed and pushed. Mean ≈8.8 (211.8 reviewer).
  Goal remains ACTIVE: AT walkthrough, live Teams host, real-network
  perf + Segoe/comfortable/quiet mandates unchanged frontier.
- Round 38 (2026-12-15): MSAL boot gate eliminated. Root cause (auditor
  trace): account-present + token-miss fell into MSAL silent-iframe renewal
  (10s hash timeout, CSP-dead in prod — no frame-src), gating ALL first
  data behind one deduped boot attempt; real-server signed-out path could
  repeat it via 401 retry (~20s to banner). Fix: cacheLookupPolicy
  AccessTokenAndRefreshToken on the silent leg (iframe leg deleted;
  cache + refresh-token redemption retained, popup fallback untouched,
  Teams SSO/NAA unaffected) + empty-accounts fast return. Measured:
  seeded-cache first data 10,107ms -> 1,126ms, cold 174ms, zero frame
  errors. Fail-closed server untouched. Committed and pushed.
  Mean ≈8.8. Goal remains ACTIVE: AT walkthrough, live Teams host,
  real-network perf frontier unchanged.
- Round 39 (2026-12-15): cold-boot MSAL skip. Auditor trace: the ~10s gate
  needs account-present + token-miss (empty cache already fast-fails);
  remaining cold cost was the 339KB MSAL chunk load + init on every
  signed-out boot. doInit now skips the MSAL load entirely when no cached
  account exists (standalone only; Teams/NAA always inits), interactive
  sign-in force-loads via init(forceLoad). Measured: cold first-data 460ms
  with zero MSAL chunk transferred; seeded-account 100ms with chunk loaded.
  Fail-closed server untouched. Committed and pushed. Mean ≈8.8.
  Goal remains ACTIVE: AT walkthrough, live Teams host, real-network
  perf frontier unchanged.
- Round 40 (2026-12-15): milestone re-score 8.78 (eight-reviewer band
  8.74-8.86, no metric disputed ≥0.5; full gate green at HEAD: build,
  vitest 257/257, e2e 32/32, swift). Agents tabs at ≤560px now equal-flex
  single row (screenshot-verified, no orphan); Knowledge equal-flex tried
  and reverted same-round (labels clip mid-word under Fluent tab sizing —
  stacked layout retained as documented residue, counts/icons hidden).
  Committed and pushed. Goal remains ACTIVE: measurable in-repo defect
  space exhausted across 40 rounds; ≥9.5 awaits live-environment
  evidence (real AT walkthrough, Teams host incl. tab-mode, real-network
  timings) plus Segoe/comfortable/quiet mandates.
- Round 41 (2026-12-15): release artifacts refreshed — Teams zip rebuilt at
  manifest v0.3.1 (current code) into releases/, all 47 docs/assets captures
  regenerated. Approval deep-link (parallel feature) verified end-to-end
  (path form /app/approvals/<id>: auto-expand + scroll + outline, axe clean,
  bogus-id graceful) with two fixes: highlight now clears after 4s and on
  any row toggle (was permanent/stale), and landing focus moves to the page
  heading via focusPageHeading (was BODY). Committed selective paths only
  (parallel session's in-flight files left uncommitted). Mean ≈8.8.
  Goal remains ACTIVE: AT walkthrough, live Teams host, real-network
  perf frontier unchanged.
- Round 42 (2026-12-15): fresh re-score 8.80 (converged, Δ0). Delta
  verification of parallel features: RunView cache/reasoning token parts
  render correctly; cron visibility panels render + degrade gracefully on
  500; sessions ledger rollup sums correctly. Gap found + fixed:
  Conversation never surfaced completed-run usage — Inspector rows now show
  the full token breakdown (probe-verified verbatim); Close-sessions button
  24px -> 36px wide. Remaining reviewer items (Chief void anchoring,
  Kanban-375 chrome, Agents-2560 row void, Running peek fade) are accepted
  tradeoffs documented R33-R40. Committed selective paths (parallel
  in-flight files untouched). Mean ≈8.8. Goal remains ACTIVE: AT
  walkthrough, live Teams host, real-network perf frontier unchanged.
- Round 43 (2026-12-15): committed the R42 leftovers held out of the
  selective R42 commit (Agents tab ellipsis rule, starter-chip disabled
  tone, Kanban assignee flex-grow) after diff review confirmed authorship.
  No code changes this round; parallel session's traffic-soak probe left
  untracked for them. Mean ≈8.8 (R42 reviewer 8.80). Goal remains ACTIVE:
  AT walkthrough, live Teams host, real-network perf frontier unchanged.
- Round 44 (2026-12-15): fresh re-score 8.81 (converged, Δ0 max 0.1).
  Agents ≤560px tabs now scrollable with fade cue (full labels reachable;
  equal-flex ellipsis and orphan wrap both superseded — screenshot-verified).
  Kanban columns fade narrowed 48px -> 24px so the peeking Running header
  stays solid while body copy still cues scroll (screenshot-verified).
  Full regression gate at HEAD green: build, vitest 269/269, e2e 32/32,
  swift. Committed and pushed. Mean ≈8.8. Goal remains ACTIVE: AT
  walkthrough, live Teams host, real-network perf frontier unchanged.
- Round 45 continued (2026-12-15): delta verification of parallel features
  (search pagination walks deep matches correctly; deliverables per-file
  diffs render/expand; cron panels degrade gracefully). Two gaps fixed:
  Diagnostics cost estimate now discloses unpriced runs + unpriced-cache
  runs (web DTO gained unpricedCacheRuns; probe-verified verbatim —
  "~$12.34 est. · cache unpriced in 3 run(s) · 4 run(s) unpriced"), and
  Conversation turn completion restores focus to the composer (was BODY;
  probe-verified TEXTAREA). Committed selective paths only (parallel
  in-flight files untouched). Mean ≈8.8 (R45 reviewer 8.82).
  Goal remains ACTIVE: AT walkthrough, live Teams host, real-network
  perf frontier unchanged.
- Round 46 (2026-12-15): delta check only — parallel session independently
  landed the Knowledge tabs scrollable-row fix (same prescription as R44
  reviewer D4); verified by screenshot (single row, counts/icons hidden,
  form pulled up ~72px) + Knowledge e2e green. Their project-management
  parser refactor (uncommitted) left for their own commit. No lead code
  changes this round. Mean ≈8.8 (R45 reviewer 8.82). Goal remains ACTIVE:
  AT walkthrough, live Teams host, real-network perf frontier unchanged.
- Round 47 (2026-12-15): fresh re-score 8.84 (top of band; Knowledge
  tab-scroll fix credited +0.2 on #11/#22). Fixes: zero-state composer
  disabled at zero agents (matches Brief/Skills; screenshot-verified);
  Knowledge tabs mask removed so the next tab itself is the scroll cue —
  measured residue: Fluent TabList centers its box (208px at x=138 in a
  261px wrap) and descendant width/margin overrides do not take effect
  (same limitation class as R33 tab min-width), so no peek shows at 375
  despite scrollable overflow; accepted. Unit gate 269/269 at HEAD.
  Committed and pushed. Goal remains ACTIVE: AT walkthrough, live Teams
  host, real-network perf frontier unchanged.
- Round 48 (2026-12-15, user-directed Ekko-inspired pass): six parallel
  agents on disjoint files (shell/Home, conversation/approvals,
  kanban/projects/directory, packages/ui + setup-ui, remaining views) plus a
  read-only Ekko research agent (ekko.studio principles translated Fluent-
  legal: hairlines, whitespace-as-structure, color scarcity, motion
  restraint; display-type/webfont/gradient/dark-only moves explicitly
  refused per DESIGN.md). Real defects closed: SERIF_ACCENT_FONT literal-
  string bug (now resolves var(--fontFamilyBase), regression test added);
  setup-ui pink gradient+glow uninstall -> solid #C50F1F, accent aligned to
  Teams indigo, OS scheme honored; palette selected row HC cyan (#1aebff)
  fill -> Background2 + brand bar; fail-open capability gates closed at all
  three layers (App canManageBoard/canWriteM365/restricted, Kanban/Knowledge
  component defaults false; e2e fixture now models owner principal honestly);
  Kanban filtered-empty honesty (Clear filters in toolbar AND banner,
  skeleton loading, per-card aria names, gradient masks removed in Kanban +
  Directory); Conversation stick-to-bottom scroll, Send-again recovery with
  attachment-drop disclosure, honest sessions/slash states, keyboard-
  tabbable transcript; Diagnostics backups-unavailable≠empty, provenance-
  gated breakdowns, two-step principal removal; ChannelConfig titleAccent +
  reduced-motion guard; italic-accent discipline (data numerals/agent name
  de-italicised, one accent = Hermes's voice). New permanent e2e proof:
  375px pane (Home+Kanban overflow/axe), 1920px, HC with palette open.
  Fresh-eyes re-scores: A 8.71, B 8.28 (B docks setup-ui's separate system +
  live-evidence gaps harder); adopted mean ≈8.5. No metric ≥9.5: blockers
  unchanged and now narrower — live AT walkthrough, live Teams host,
  real-network timings, 200%-zoom sweep beyond the new 375px proof, setup-ui
  small controls/clickable-div switch (no a11y test home), 36px field/tab
  targets (above 24px AA floor, below 44px house target), PageHeader silent
  titleAccent drop, EmptyState error variant still caller-less, plus
  mandate ceilings (#14 comfortable zoom-compact, #15 Segoe-only specificity,
  #16 deliberate quiet). Gates: build ✓ vitest 279/279 ✓ e2e 35/35 ✓
  typecheck+lint clean (mocked fixtures; one transient parallel-rebuild
  dist race re-ran green). Goal remains ACTIVE at ≈8.5, target ≥9.5 NOT met —
  remaining gap is live-environment evidence plus the setup-ui/field-target
  residues above, recorded honestly rather than scored away.
- Round 49 (2026-12-15): the four named R48 residues closed by three
  parallel agents + central fixes. PageHeader titleAccent mismatch now
  throws in dev/test (prod console.error; all 13 call sites verified) with
  regression test; EmptyState variant="error" wired at Diagnostics backups-
  unavailable; 44px field floors across Diagnostics/Automations/Notifications/
  Knowledge/Capabilities/provider-select/Projects (residue: Fluent-internal
  36px tabs + one inline link); setup-ui switch rebuilt as native
  <button role="switch"> with 36/44px hit floors, pre-mount OS-scheme script
  (index.html), and 9 new DOM a11y tests (tests/setup-ui-a11y.test.tsx —
  real switch/focus/script coverage, jsdom-honest limits declared).
  Fresh re-scores: A 8.83, B 8.08 (evidence-strict). Gates: build ✓
  vitest 291/291 ✓ e2e 35/35 ✓ lint/typecheck clean.
- Round 50 (2026-12-15): B's defect batch closed centrally. Silent-load
  truthfulness: Conversation skills catch no longer fakes loaded (+ explicit
  skillsFailed menu line with retry path), Kanban assignees-failure alert
  with inline Retry; all scrollable diff/output <pre tabIndex> converted to
  labelled <section> regions (Projects x4, Kanban x5, Capabilities x2,
  markdown code x1); Kanban dispatch-dialog buttons floored; setup .input
  44px; copy-failure feedback on all three copy buttons incl. Clipboard-API-
  absent path; setup console aria-live off (per-line SR flood ended);
  sessionAction minWidth 36->44px. New e2e: 200%-zoom emulation (960px@2x),
  Diagnostics added to the 375px sweep. Final fresh re-score 8.66 (all R50
  claims verified except Capabilities/markdown pre residue, then closed
  above). Gates: build ✓ vitest 296/296 ✓ e2e 36/36 ✓ lint/typecheck
  clean (one 375px load-timing flake hardened with documented 15s expect;
  parallel-session worktree e2e shared-tree races noted, reruns green).
  Adopted mean ≈8.6 (band 8.1-8.83). Goal remains ACTIVE: ≥9.5 awaits
  live AT walkthrough, live Teams host, real-network timings, all-view
  true-zoom sweep, and user mandate decisions on #14/#15/#16 — in-repo
  defect space is now exhausted at residue level; nothing remaining is
  scored away.
- Round 51 (2026-12-15): final-scorer residues closed same-day. Skills-load
  failure now distinct from both empty and loading (skillsFailed menu line
  with retype-/ retry); Kanban assignees alert gained inline Retry;
  Capabilities skill/artifact <pre>s and markdown code <pre> converted to
  labelled keyboard-focusable <section>s; Clipboard-API-absent copy now
  surfaces "Copy failed" (was silent return). Gates on final tree: build ✓
  vitest 296/296 ✓ e2e 36/36 ✓ (full run green in a port-clear window;
  parallel-session audit-fix worktree e2e caused two shared-port/CPU
  collision runs — 23F/4F timeouts — documented, rerun isolated green)
  lint 145 files clean ✓ typecheck ✓. Adopted mean unchanged ≈8.6 —
  R51 closures remove execution defects, they do not manufacture the live
  evidence (AT walkthrough, Teams host, real-network) or mandate changes
  that ≥9.5 requires. Those two inputs are now explicitly the user's:
  (1) run/commission the live walkthroughs, (2) decide #14/#15/#16 mandate
  relaxations in DESIGN.md if absolute 9.5 outranks Teams-native quiet.
- Round 52 (2026-12-15, live testing executed): scratch real-stack server
  (built dist, real Hermes gateway :8642, real profile discovery,
  throwaway DB; env sourced silently, values never printed) + Playwright
  Chromium browser probe, read-only. MEASURED live: /local/diagnostics
  token-authed = healthy v0.3.0, gatewayReachable true (runsApi,
  multiplexing, kanbanCli, projectsCli all true), 80 profiles discovered
  (measured), 0 active runs/approvals at probe time; SPA entry Brotli
  273,972B -> 71,777B wire (3.8x, gzip 83,098B) from the real server;
  browser cold load DOMContentLoaded 1,189ms, warm heading ~110ms;
  Fast3G-throttled (150ms RTT/1.6Mbps over loopback, labelled emulated
  transport on the real stack) heading 1,980ms, CLS 0.048; axe ALL
  severities = 0 violations (tabster-dummy false positive identified and
  excluded per e2e helper) at dark/light/forced-colors/375px/200%-emulation;
  screenshots inspected: forced-colors legible (outlined controls,
  underlined links), 375px bottom-tab navigation clean, no overflow;
  keyboard walk Tab order exact (skip link -> collapse -> 11 nav items ->
  search), palette Ctrl+K opens and Escape restores focus to invoker;
  reduced-motion computed probe: hero 0.22s no-preference -> ~0s reduce;
  aria tree landmarks/names clean on live DOM. Available-evidence limits,
  recorded honestly: browser session unauthenticated (fresh profile, no
  Entra login) so data views show the real 401/sign-in first-run state —
  live data-rich views require the user's own signed-in session; INP/event
  timing unavailable in headless shell (empty entries); LCP entries not
  emitted headless (unavailable); Teams host itself not testable from this
  environment (no Teams client/tenant session) and a human AT walkthrough
  (NVDA/VoiceOver) remains user-owned — Chromium a11y-tree + keyboard
  journeys are the strongest available proxy and are scored as such.
  Net effect: #10/#11/#12/#17/#18/#21 evidence upgraded from mocked-only
  to live-stack measured (localhost + emulated transport, labelled);
  adopted mean unchanged ≈8.6 because live-Teams/AT/real-WAN inputs above
  still cap those metrics below 9.5. Probe scripts deleted after use;
  screenshots/report retained in the session tmp dir, not the repo.
- Round 49 (2026-12-15, concurrent 4-agent audit + fresh-eyes verifier):
  P0 closed — web-originated `approval_required` now mirrors a decidable
  local approval row (nonce + payload hash) in the runs SSE loop, and the
  store insert is collision-safe (`ON CONFLICT DO NOTHING` returns the
  existing row), fixing both the web wedge (leaked concurrency slots) and
  the bot-path orphan-on-re-emit. Security: delegated Graph tokens are now
  RS256+issuer-verified against the tenant JWKS before claim binding (was
  unverified base64 claims); `approval.*` SSE events scoped to owner OIDs;
  JWT error detail genericized; HSTS behind TLS ingress; config fails fast
  on non-GUID/all-zeros identity values (loopback-placeholder exception
  scoped to TUNNEL_PROVIDER=none), tenant/issuer mismatch, diag-port
  collision, http public URL behind tunnel, malformed bot identity.
  Production: shutdown drains SSE via closeAllConnections grace (normal
  SIGTERM exits 0; throwing stopWatcher no longer aborts the drain; crash
  mid-drain upgrades exit code), backup stop + timers cleared,
  uncaughtException routed through the drain; startup reconcile no longer
  blocks listen(). Data: project import single-flight + transactional
  merge (concurrent PATCH values survive the snapshot window) +
  updatedAt only on change; atomic memory writes (tmp+rename); decisions
  FK now JSON 404; token-dedupe memory bounded; health ledger aggregates
  TTL-cached (10s). API: /system/metrics telemetry block + observedAt on
  unavailable tokenUsage, client DTO drift fixed (tokenUsageRecent,
  unhandledRejections, telemetry); OpenAPI method-level bidirectional
  parity test (caught and fixed undocumented GET /jobs/{jobId}; diag
  surface pinned by allowlist test). Frontend/a11y: ChannelConfig Teams
  save handler now notifyFailure on throw (dialog no longer spins);
  Kanban reloadBoard rejects truthfully ("saved, but refresh failed")
  instead of announcing success over a stale board; non-owner refresh no
  longer poisoned by owner-only audit 403 (allSettled + role gate,
  Notifications restricted notice ≠ false-empty); EmptyState title is a
  real h2; Knowledge + Capabilities panes are true tablists/tabpanels;
  forced-colors CSS + color-scheme meta; client fetch 120s timeout.
  DX/docs: SERVICE_VERSION single-sourced in contracts (parity-tested vs
  root package.json; health/OpenAPI consume it), manifest retargeted to
  schema 1.25 (measured 0 strict-validation errors per ADR-0001; live
  Admin Center acceptance still pending — the production gate), .env.example
  completed, pnpm format/format:check/check/test:coverage scripts,
  Biome lint scope extended to scripts/** + setup-ui server (formatter
  stays off there, documented), CONTRIBUTING quickstart, CHANGELOG,
  RUNBOOK, PR/issue templates, CODE_OF_CONDUCT, .editorconfig, DESIGN.md
  keyboard claim corrected to shipped reality, SECURITY.md wizard
  provisioning exception + SSE scoping + Keychain-scope corrections,
  ARCHITECTURE version/cost-designation truth. Coverage floors raised
  (global 57/50/55/59 vs measured 61.3/54.0/59.8/63.2) and green.
  Verifier (fresh-eyes, adversarial probes): Graph verification, SSE
  scoping, web-approval mirroring, telemetry/DTO, version single-source
  CONFIRMED; config/shutdown/project-import/OpenAPI-parity PARTIALs all
  fixed and re-tested this round (bot zero-GUID hole, stopWatcher guard,
  crash upgrade, snapshot-merge, diag allowlist). Gates: build ✓
  typecheck ✓ lint ✓ (145 files) vitest 296/296 ✓ coverage ✓ e2e 36/36 ✓
  (isolated port 4188; 4178 held by the live service). Mocked/live honesty
  preserved: e2e + unit are mocked-fixture evidence; test:live renamed in
  docs to smoke scope with labelled opt-in token check. Mean unchanged
  (≈8.5 adopted R48; this round closes server/security/data defects, not
  the live-evidence frontier). Goal remains ACTIVE: ≥9.5 on every metric
  still requires real AT walkthrough (#10/#21), live Teams host incl.
  tab-mode (#18), real-network perf (#17), and 200%-zoom sweep (#11) —
  none fabricable in-repo; mandate ceilings (#14/#15/#16) unchanged.
- Round 51 (2026-12-15, deferred-item closure; numbered after the parallel
  session's concurrent R49/R50): the four deferred in-repo items from the
  R49 audit are now implemented. (1) Mobile navigation: ≤640px the rail
  becomes a fixed bottom tab bar (Home/Chief/Projects/Kanban/Approvals with
  danger badge + More→palette; remaining views one tap away in search),
  labels forced visible (no hover tooltips on touch), safe-area padding,
  content clears the bar, shell height 100dvh; 375px e2e updated to the
  palette path and green. (2) Filter-tab semantics: AgentDirectory section
  filter, Approvals risk filter, and Notifications outcome filter are now
  pressed-button groups (aria-pressed, house pattern) instead of fake
  tablists promising nonexistent tabpanels; Knowledge/Capabilities panes
  (R49) remain true tabpanel tablists. (3) Kanban keyboard model: ↑/↓
  moves between cards in a column, Ctrl/⌘+←/→ moves the task to the
  adjacent column through the shared MOVE_ACTIONS dispatch (extracted
  `runKanbanMoveAction` so dialog and keyboard paths cannot drift), focus
  restored to the moved card, unavailable direct moves announced honestly;
  e2e-proven (stateful fixture status). Palette gained PageUp/PageDown
  (±10) alongside existing Home/End/arrows, unit-tested. (4) Programmatic
  form labels: htmlFor/id association + required semantics on the decision
  form (Knowledge), approval deny reason (Approvals), manual-OID/display-
  name (Diagnostics), and 19 Kanban dialog/admin fields (board create/
  import/rename/workdir/export, task create assign/priority/parents/
  workspace, task edit title/body/priority/result/summary, move-to,
  Planner plan/bucket); provider-model-select already associates via
  aria-labelledby (verified). Plus Projects search (name/slug/description
  filter + clear) and Knowledge decision search (title/rationale filter +
  no-match state), and project-row selection semantics
  aria-current→aria-pressed. DESIGN.md keyboard claim updated to the
  shipped model. Gates: build ✓ typecheck ✓ lint ✓ (145 files) vitest
  296/296 ✓ coverage ✓ (floors held after palette keyboard tests) e2e
  37/37 ✓ (incl. 375px bottom-bar proof + Kanban keyboard move; isolated
  port 4188). Mean unchanged (≈8.6 adopted header; this round closes the
  deferred defect list, not the live-evidence frontier). Goal remains
  ACTIVE: ≥9.5 still requires the user-only evidence (real AT walkthrough
  #10/#21, live Teams host #18, real-network perf #17, all-view 200%-zoom
  #11) — stated plainly, not scored away. Backend/docs/config paths
  committed with this round; shared frontend/UI/e2e files (mobile bar,
  filter groups, Kanban keyboard, labels) carry both sessions' hunks and
  land with the parallel session's commit — this scorecard file likewise.
