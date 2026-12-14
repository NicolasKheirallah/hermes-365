"""Optional thin Hermes 365 plugin scaffold (stock Hermes, zero core patches)."""

PLUGIN_NAME = "hermes365"
PLUGIN_VERSION = "0.1.0"


def register(_ctx) -> None:
    """No-op registration hook; Hermes v0.23.1 already exposes native Runs/Approvals/Room APIs."""
    return None
