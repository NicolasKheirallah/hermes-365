# Plugin development (`plugins/hermes365`)

Hermes 365 keeps upstream Hermes core (`~/.hermes/hermes-agent`) untouched. Hermes `v0.23.1` already provides native HTTP/SSE endpoints for `/p/{profile}/v1/runs`, `/approval`, `/clarify`, `/steer`, `/stop`, `/api/sessions`, `/api/jobs`, `/api/model/options`, and `/v1/room-members/*`.

Add code to `plugins/hermes365/` only when a task needs an in-process Python hook (such as a custom pre-tool interceptor) or a structured bridge for a Hermes subsystem that lacks an HTTP endpoint.

## Plugin files

- [plugin.yaml](../plugins/hermes365/plugin.yaml): Manifest v2 declaring `requires_hermes: ">=0.23.1"`, `provides_tools`, and `provides_hooks`.
- [__init__.py](../plugins/hermes365/__init__.py): Entry point implementing `register(ctx)`.

## Local validation

```bash
hermes plugins install ./plugins/hermes365
hermes plugins validate hermes365
```
