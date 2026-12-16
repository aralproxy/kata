#!/usr/bin/env python3
"""Build the two ready-to-upload ZIP files for KataBump.

Usage:  python scripts/build_zip.py

Outputs (both flat archives, unzip directly into /home/container):
  releases/kata-panel-python-server.zip   -> for a Katabump Python server
  releases/kata-panel-nodejs-server.zip   -> for a Katabump Node.js server

Every file sits at the archive root (no outer folder), so after
Files -> Upload + Unarchive the entry point is found immediately:
app.py for Python, index.js + package.json for Node.js.
"""

from __future__ import annotations

import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
OUT_DIR = ROOT / "releases"
EXCLUDED_DIRS = {
    "__pycache__", ".venv", "venv", "data", "dist", ".git", ".reference",
    "node_modules", "releases", ".pytest_cache", "kata-agent",
}
EXCLUDED_SUFFIXES = {".pyc", ".pyo", ".db", ".sqlite3", ".log"}

PYTHON_FILES = [
    "app.py",
    "main.py",
    "requirements.txt",
    ".env.example",
    "README.md",
    "LICENSE.md",
    "kata",
    "web",
    "assets",
]

NODE_FILES = [
    "nodejs/index.js",
    "nodejs/package.json",
    ".env.example",
    "web",
    "assets",
    "README.md",
    "LICENSE.md",
]


def _arcname(path: Path) -> str:
    rel = path.relative_to(ROOT).as_posix()
    # The Node.js edition lives under nodejs/ in the repo but must be flat in
    # its ZIP: index.js and package.json belong at the server root.
    if rel.startswith("nodejs/"):
        return rel[len("nodejs/"):]
    return rel


def _allowed(path: Path) -> bool:
    if any(part in EXCLUDED_DIRS or part.startswith("data-") for part in path.relative_to(ROOT).parts):
        return False
    return path.suffix not in EXCLUDED_SUFFIXES


def _add(zf: zipfile.ZipFile, entry: str) -> None:
    path = ROOT / entry
    if path.is_dir():
        for child in sorted(path.rglob("*")):
            if child.is_file() and _allowed(child):
                zf.write(child, _arcname(child))
    elif path.is_file() and _allowed(path):
        zf.write(path, _arcname(path))


def build(name: str, entries: list[str]) -> Path:
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    out = OUT_DIR / name
    with zipfile.ZipFile(out, "w", zipfile.ZIP_DEFLATED) as zf:
        for entry in entries:
            _add(zf, entry)
    size_kb = out.stat().st_size / 1024
    print(f"Built {out} ({size_kb:.1f} KB, {len(zf.namelist())} files)")
    return out


def main() -> None:
    build("kata-panel-python-server.zip", PYTHON_FILES)
    build("kata-panel-nodejs-server.zip", NODE_FILES)
    print("Upload the matching ZIP in control.katabump.com -> Files and Unarchive it into /home/container.")


if __name__ == "__main__":
    main()
