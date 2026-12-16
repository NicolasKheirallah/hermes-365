"""Thin Hermes 365 bridge plugin (stock Hermes, zero core patches).

Posts kanban lifecycle and approval/human-input observations to the
Hermes 365 integration service's loopback diagnostics endpoint
(POST /local/hermes-events) so Teams surfaces update from real Hermes
events instead of polling. The plugin is advisory only: Hermes 365
re-reads authoritative state through its own gateway/CLI clients and
never trusts plugin payloads beyond bounded summary text.

Trust model: this code runs IN-PROCESS with full Hermes privileges, so
it deliberately holds no Microsoft 365 or Bot credentials. The only
secret it touches is the local diagnostics token (env
HERMES365_LOCAL_DIAG_TOKEN or ~/.hermes365/local-diag-token, the same
0600 file the macOS companion reads) used to authenticate the loopback
callback. Every hook is best-effort: failures are swallowed so an
observer can never break a kanban transition or approval flow.
"""

from __future__ import annotations

import asyncio
import json
import logging
import os
import time
import urllib.error
import urllib.request
from pathlib import Path

PLUGIN_NAME = "hermes365"
PLUGIN_VERSION = "0.3.0"

logger = logging.getLogger(__name__)

_DEFAULT_CALLBACK_URL = "http://127.0.0.1:3979/local/hermes-events"
_DEDUPE_WINDOW_SECONDS = 5.0
_HTTP_TIMEOUT_SECONDS = 3.0

KANBAN_HOOKS = (
    "kanban_task_claimed",
    "kanban_task_completed",
    "kanban_task_blocked",
    "on_kanban_worker_spawned",
    "on_kanban_worker_exited",
    "on_kanban_worker_stale_claim",
    "on_kanban_task_updated",
    "on_kanban_dispatch_tick",
)


def _diag_token(ctx) -> str | None:
    # Env or the 0600 companion token file only — never plugin config,
    # which would persist a secret in plaintext profile config.yaml.
    env_token = os.environ.get("HERMES365_LOCAL_DIAG_TOKEN", "").strip()
    if env_token:
        return env_token
    try:
        token_file = Path.home() / ".hermes365" / "local-diag-token"
        if token_file.is_file():
            return token_file.read_text(encoding="utf-8").strip() or None
    except Exception:
        pass
    return None


def _callback_url(ctx) -> str:
    try:
        configured = ctx.get_config("callback_url", None)
        if isinstance(configured, str) and configured.strip():
            return configured.strip()
    except Exception:
        pass
    env_url = os.environ.get("HERMES365_CALLBACK_URL", "").strip()
    return env_url or _DEFAULT_CALLBACK_URL


def _profile_slug(ctx) -> str:
    try:
        name = ctx.profile_name
        if isinstance(name, str) and name:
            return name
    except Exception:
        pass
    return "unknown"


def _mark_sent(ctx, dedupe_key: str) -> None:
    try:
        ctx.state.set("last_event", {"key": dedupe_key, "at": time.time()})
    except Exception:
        pass


def _post_event(ctx, payload: dict, dedupe_key: str | None = None) -> None:
    """Best-effort POST to the loopback diag endpoint; never raises."""
    try:
        token = _diag_token(ctx)
        if not token:
            return
        body = json.dumps(payload).encode("utf-8")
        request = urllib.request.Request(
            _callback_url(ctx),
            data=body,
            method="POST",
            headers={
                "Authorization": f"Bearer {token}",
                "Content-Type": "application/json",
            },
        )
        with urllib.request.urlopen(request, timeout=_HTTP_TIMEOUT_SECONDS) as response:
            response.read()
        if dedupe_key:
            _mark_sent(ctx, dedupe_key)
    except Exception:
        logger.debug("hermes365 plugin event post failed", exc_info=True)


def _post_maybe_async(ctx, payload: dict, dedupe_key: str | None = None) -> None:
    """Offload the HTTP post when a supervised task spawner is available.

    Kanban dispatch hooks can run near the dispatch lock; keeping the
    (bounded, 3s) callback off the calling thread avoids stalling it.
    spawn_task needs a running loop; in sync hook threads it would raise
    after the coroutine is created, so check first and close on failure.
    """
    try:
        asyncio.get_running_loop()
    except RuntimeError:
        _post_event(ctx, payload, dedupe_key)
        return
    spawn = getattr(ctx, "spawn_task", None)
    if callable(spawn):
        coro = asyncio.to_thread(_post_event, ctx, payload, dedupe_key)
        try:
            spawn(coro)
            return
        except Exception:
            coro.close()
    _post_event(ctx, payload, dedupe_key)


def _already_sent(ctx, dedupe_key: str) -> bool:
    """Read-only dedupe check; the marker is written only after a post succeeds."""
    try:
        last = ctx.state.get("last_event", None)
        if (
            isinstance(last, dict)
            and last.get("key") == dedupe_key
            and isinstance(last.get("at"), (int, float))
            and time.time() - float(last["at"]) < _DEDUPE_WINDOW_SECONDS
        ):
            return True
    except Exception:
        pass
    return False


def _summary_from_kwargs(kwargs: dict) -> str:
    for key in ("summary", "description", "reason"):
        value = kwargs.get(key)
        if isinstance(value, str) and value.strip():
            return value.strip()[:200]
    changed = kwargs.get("changed_fields")
    if isinstance(changed, (list, tuple)) and changed:
        return "Changed: " + ", ".join(str(c) for c in changed)[:200]
    return ""


def _wire_kind(hook_name: str) -> str:
    """Maps a Hermes hook name to the diag endpoint's wire kind.

    The server schema uses kanban_* kinds (diag.ts hermesEventSchema);
    Hermes hook names for worker/dispatch lifecycle carry an on_ prefix.
    Sending the hook name verbatim 400s server-side for those five.
    """
    return hook_name[3:] if hook_name.startswith("on_") else hook_name


def _make_kanban_handler(ctx, kind: str):
    wire_kind = _wire_kind(kind)

    def handler(**kwargs) -> None:
        try:
            if kind == "on_kanban_dispatch_tick":
                outcome = kwargs.get("outcome")
                if outcome in (None, "idle"):
                    return
                summary = f"Dispatch tick: {outcome}"
            else:
                summary = _summary_from_kwargs(kwargs)
            task_id = kwargs.get("task_id")
            board = kwargs.get("board")
            payload = {
                "kind": wire_kind,
                "profileSlug": _profile_slug(ctx),
                **({"boardSlug": str(board)} if board else {}),
                **({"taskId": str(task_id)} if task_id else {}),
                **({"summary": summary} if summary else {}),
            }
            dedupe_key = f"{wire_kind}:{task_id or ''}:{board or ''}"
            if _already_sent(ctx, dedupe_key):
                return
            _post_maybe_async(ctx, payload, dedupe_key)
        except Exception:
            logger.debug("hermes365 kanban hook swallowed an error", exc_info=True)

    return handler


def _on_pre_approval(ctx, **kwargs) -> None:
    try:
        # Existence signal only: hook kwargs carry the RAW command/description
        # (redaction happens on the gateway SSE projection, not here), so
        # nothing content-bearing is forwarded. The decidable approval row
        # comes from the runs SSE approval.request path.
        payload = {
            "kind": "approval_requested",
            "profileSlug": _profile_slug(ctx),
            "summary": "Approval requested",
        }
        dedupe_key = f"approval:{kwargs.get('pattern_key', '')}"
        if _already_sent(ctx, dedupe_key):
            return
        _post_maybe_async(ctx, payload, dedupe_key)
    except Exception:
        logger.debug("hermes365 approval hook swallowed an error", exc_info=True)


def _on_human_input(ctx, **kwargs) -> None:
    try:
        # Prompt text can be sensitive; only the existence of the prompt
        # is signalled — Hermes 365 surfaces content via its own SSE path.
        payload = {"kind": "human_input_requested", "profileSlug": _profile_slug(ctx)}
        if _already_sent(ctx, "human_input"):
            return
        _post_maybe_async(ctx, payload, "human_input")
    except Exception:
        logger.debug("hermes365 human-input hook swallowed an error", exc_info=True)


def _status_text(ctx) -> str:
    token_present = _diag_token(ctx) is not None
    return (
        f"Hermes 365 bridge v{PLUGIN_VERSION}: profile={_profile_slug(ctx)}, "
        f"callback={_callback_url(ctx)}, diag_token={'set' if token_present else 'missing'}."
    )


def _slash_handler(ctx):
    def handler(raw_args: str = "", **_kwargs) -> str:
        return _status_text(ctx)

    return handler


def _cli_setup(parser) -> None:
    parser.add_argument("command", nargs="?", default="status", choices=["status"])


def _make_cli_handler(ctx):
    def handler(args=None, **_kwargs) -> None:
        print(_status_text(ctx))

    return handler


def register(ctx) -> None:
    """Register kanban/approval observers and status surfaces. Never raises."""
    for hook_name in KANBAN_HOOKS:
        try:
            ctx.register_hook(hook_name, _make_kanban_handler(ctx, hook_name))
        except Exception:
            logger.debug("hermes365 could not register hook %s", hook_name, exc_info=True)
    try:
        ctx.register_hook("pre_approval_request", lambda **kw: _on_pre_approval(ctx, **kw))
    except Exception:
        logger.debug("hermes365 could not register approval hook", exc_info=True)
    try:
        ctx.register_hook("on_human_input_request", lambda **kw: _on_human_input(ctx, **kw))
    except Exception:
        logger.debug("hermes365 could not register human-input hook", exc_info=True)
    try:
        ctx.register_command(
            "hermes365",
            _slash_handler(ctx),
            description="Hermes 365 bridge status",
            args_hint="status",
        )
    except Exception:
        logger.debug("hermes365 could not register slash command", exc_info=True)
    try:
        ctx.register_cli_command(
            "hermes365",
            "Hermes 365 bridge status",
            _cli_setup,
            handler_fn=_make_cli_handler(ctx),
        )
    except Exception:
        logger.debug("hermes365 could not register CLI command", exc_info=True)
