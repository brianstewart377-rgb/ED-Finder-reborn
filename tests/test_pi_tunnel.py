"""The Cloudflare Tunnel's start-up file (deploy/pi/tunnel.yml): the tunnel's own
status page stays on the Pi itself.

The container uses the Pi's own network, and cloudflared inside Docker opens its
status page on every address unless it is told an address.
"""
from __future__ import annotations

from pathlib import Path

import yaml

ROOT = Path(__file__).resolve().parents[1]
TUNNEL_FILE = ROOT / "deploy" / "pi" / "tunnel.yml"


def tunnel_service() -> dict:
    return yaml.safe_load(TUNNEL_FILE.read_text(encoding="utf-8"))["services"]["cloudflared"]


def test_the_status_page_is_only_on_the_pi_itself():
    command = tunnel_service()["command"]
    assert "--metrics" in command
    assert command[command.index("--metrics") + 1].startswith("127.0.0.1:")


def test_the_status_address_is_given_before_run():
    command = tunnel_service()["command"]
    assert command.index("--metrics") < command.index("run")
