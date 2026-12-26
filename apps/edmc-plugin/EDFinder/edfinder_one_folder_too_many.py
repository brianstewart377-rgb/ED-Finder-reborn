"""In the zip that members download this is the load.py of the OUTER folder. Unzipped, the
plugin is a folder in a folder, and EDMC looks for load.py only in the outer one: put in
EDMC's plugins folder like that it would do nothing and say nothing. This says what to do.

In the EDFinder folder itself nothing uses it. ED-Finder's own code. MIT licence: see LICENSE.
"""
from __future__ import annotations

from typing import Any

PLUGIN_NAME = "ED-Finder"
WHAT_TO_DO = (
    "ED-Finder is not running: one folder too many.\n"
    "1. In EDMC: File, Settings, Plugins, Open Plugins Folder.\n"
    "2. Close EDMC with File, Exit.\n"
    "3. There, open the folder whose name begins with EDFinder-plugin, and drag the EDFinder folder out of it, to stand beside it.\n"
    "4. Delete the one that begins with EDFinder-plugin, and start EDMC.")


def plugin_start3(plugin_dir: str) -> str:
    return PLUGIN_NAME


def plugin_app(parent: Any) -> Any:
    import tkinter as tk
    return tk.Label(parent, text=WHAT_TO_DO, anchor=tk.W, justify=tk.LEFT, wraplength=420)
