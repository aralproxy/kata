#!/usr/bin/env python3
"""Build the ZIP file to upload from the KataBump Files tab.

Usage:  python scripts/build_zip.py
Output: dist/kata-panel-katabump.zip

The archive contains the project root files (app.py, main.py, requirements.txt,
kata/, web/, docs/, ...) and excludes local data, virtual environments,
caches, the reference clone and dist itself.
"""

from __future__ import annotations

import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "dist" / "kata-panel-katabump.zip"
INCLUDE = [
    "app.py",
    "main.py",
    "requirements.txt",
    ".env.example",
    "README.md",
    "LICENSE.md",
    ".gitignore",
    "kata",
    "web",
    "docs",
]
EXCLUDED_DIRS = {"__pycache__", ".venv", "venv", "data", "dist", ".git", ".reference", "node_modules"}
EXCLUDED_SUFFIXES = {".pyc", ".pyo", ".db", ".sqlite3", ".log"}


def add_path(zf: zipfile.ZipFile, path: Path) -> None:
    if path.is_dir():
        for child in sorted(path.rglob("*")):
            if any(part in EXCLUDED_DIRS or part.startswith("data-") for part in child.relative_to(ROOT).parts):
                continue
            if child.is_file() and child.suffix not in EXCLUDED_SUFFIXES:
                zf.write(child, child.relative_to(ROOT).as_posix())
    elif path.exists() and path.is_file():
        zf.write(path, path.relative_to(ROOT).as_posix())


def main() -> None:
    OUT.parent.mkdir(parents=True, exist_ok=True)
    with zipfile.ZipFile(OUT, "w", zipfile.ZIP_DEFLATED) as zf:
        for name in INCLUDE:
            add_path(zf, ROOT / name)
    size_kb = OUT.stat().st_size / 1024
    print(f"Built {OUT} ({size_kb:.1f} KB)")
    print("Upload it in control.katabump.com -> Files, then Unarchive it into the server root.")


if __name__ == "__main__":
    main()
