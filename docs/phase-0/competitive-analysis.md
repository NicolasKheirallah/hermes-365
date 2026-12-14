# Hermes 365 — Competitive & Ecosystem Architectural Analysis

**Date:** 2026-12-14  
**Scope:** Evaluation of upstream Hermes Agent and five community projects to identify reusable patterns, avoid duplicated effort, and verify license compatibility.

---

## 1. Repository & License Verification Matrix

| Project | License | Primary Focus | Architectural Pattern | Reusable Lessons for Hermes 365 | Direct Code Reuse? |
|---|---|---|---|---|---|
| **[NousResearch/hermes-agent](https://github.com/NousResearch/hermes-agent)** | MIT | Core autonomous agent runtime, gateway, profiles, Kanban, projects, skills, memory | Single converged Python host gateway (`api_server.py`) with `/p/{profile}/` multiplexing, SSE streams, and fail-closed `API_SERVER_KEY` guard | Consume strictly as an upstream local runtime via documented HTTP/SSE/CLI interfaces. Never fork or patch core. | No (runtime dependency only) |
| **[Satscryption/Hermes-A365](https://github.com/Satscryption/Hermes-A365)** | MIT | Bridge connecting Hermes to Microsoft Agent 365 / M365 Copilot Chat | Decoupled webhook contract with JWT/JWKS validation | Good reference for strict JWT/JWKS verification and separating auth/webhook validation from LLM execution. **Rejected as primary approach** because it requires paid M365 Agent 365 Tier 3 (`$15/user/mo`) or M365 E7 (`$99/user/mo`) and Frontier Preview enrollment, violating our `$0` licensing constraint. | Pattern reference only |
| **[knowall-ai/openclaw-msteams](https://github.com/knowall-ai/openclaw-msteams)** | MIT | Microsoft Teams Bot Framework channel adapter for OpenClaw | Standalone Node/Express `/api/messages` webhook service decoupled from core agent runtime | Validates keeping Teams Bot Framework handling in a dedicated Node/TypeScript service separate from Python agent core. Unlike OpenClaw's Azure Container Apps hosting model, Hermes 365 stays 100% local on macOS via Tailscale Funnel (zero cloud hosting cost) and adopts modern `@microsoft/teams.apps@2.3.0` instead of legacy BotBuilder boilerplate. | Pattern reference only |
| **[outsourc-e/hermes-workspace](https://github.com/outsourc-e/hermes-workspace)** | MIT | Local web/PWA command center for Hermes Agent | "Zero-fork" independent UI communicating externally with vanilla Hermes gateway & admin ports | Validates the **zero-fork** boundary and demonstrates what operators expect in a rich workspace (live session streaming, memory/skill inspection, multi-agent oversight). Hermes 365 extends this pattern into a native **Fluent UI v9 Microsoft Teams + standalone web** workspace with multi-project isolation, Entra SSO, and M365 integration. | Pattern reference only |
| **[chryzxc/herm](https://github.com/chryzxc/herm)** | Open-source (verify before any reuse) | Native macOS Agent Development Environment (ADE) for Hermes | Desktop-native code review, research, and workflow planning around Hermes | Reinforces treating Hermes as a collaborative engineering environment rather than a plain chat window. Hermes 365 avoids duplicating a heavy IDE/ADE and focuses on organizational orchestration, project management, and M365 collaboration. | No |
| **[awizemann/scarf](https://github.com/awizemann/scarf)** | Open-source (verify before any reuse) | Native macOS/iOS companion (Swift 6 / SwiftUI) for Hermes | Direct local `~/.hermes/` + remote SSH visibility into sessions, tokens/costs, memory, skills, and cron | Strong UX benchmark for our **Phase 5 macOS menu bar companion** (SwiftUI, native notifications, crisp operational telemetry without running a second agent runtime). Unlike Scarf (which is a standalone Apple client), Hermes 365 keeps the macOS app lightweight (menu bar + lifecycle + Keychain + diagnostics) while Teams provides cross-platform desktop/web/mobile access. | Pattern reference only |

---

## 2. Key Architectural Takeaways

1. **Zero-Fork Principle is Proven (`hermes-workspace`, `hermes-teammates`):**  
   Both `outsourc-e/hermes-workspace` and the locally installed `hermes-teammates` v1.1.0 plugin prove that sophisticated multi-agent UX can be built cleanly on stock Hermes without touching Hermes core.
2. **Avoid Paid Agent 365 Lock-In (`Hermes-A365`):**  
   Standard Microsoft Teams custom app + free Azure Bot F0 registration + Entra ID single-tenant app registration delivers native Teams chats, channels, tabs, Adaptive Cards, message extensions, and Graph integration at **$0/month** in additional Microsoft licensing.
3. **Modern Teams SDK (`@microsoft/teams.apps@2.3.0`) + Manifest `v1.31` + NAA:**  
   Avoid legacy `botbuilder` v4 and deprecated `TeamsFx` / manual `getAuthToken()` OBO flows. Adopting **Nested App Authentication (NAA)** via `@azure/msal-browser` + `@microsoft/teams-js` eliminates brittle server-side OBO token-exchange boilerplate for SPA tabs and works cleanly across Teams desktop, web, and mobile.
4. **Tailscale Funnel Over Custom Cloud Hosting (`openclaw-msteams` contrast):**  
   Instead of deploying Azure Container Apps or buying a custom domain for Cloudflare Tunnel, **Tailscale Funnel** provides a free, stable `https://<node>.<tailnet>.ts.net` TLS endpoint directly to the local Mac, while a `TunnelProvider` interface keeps Cloudflare Tunnel and Microsoft Dev Tunnels first-class options for open-source adopters.
5. **Clean License Hygiene:**  
   All code in Hermes 365 will be authored cleanly from scratch under a permissive open-source license (**MIT**), referencing upstream architectural patterns without copying third-party source files.
