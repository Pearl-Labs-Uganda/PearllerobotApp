"""Datasets and trained checkpoints as one .zip each, for the browser to save.

The page asks for a zip first (so it can say "Preparing…" and show a readable
error), then saves it from a one-time link: the zip is handed out once and then
deleted, and one nobody fetches is deleted after a while.
"""

from __future__ import annotations

import os
import re
import secrets
import tempfile
import threading
import time
import zipfile
from dataclasses import dataclass
from pathlib import Path

# Already compressed (video, parquet, images) or barely compressible (model weights):
# stored as they are, which keeps zipping a multi-GB dataset close to a plain copy.
STORED_SUFFIXES = {
    ".mp4",
    ".mkv",
    ".webm",
    ".parquet",
    ".png",
    ".jpg",
    ".jpeg",
    ".safetensors",
    ".bin",
    ".pt",
}
PREPARED_TTL_SECONDS = 15 * 60

_NAME_TOKEN = re.compile(r"[A-Za-z0-9._-]+")


def files_under(root: Path) -> list[Path]:
    """Every file under `root`, skipping hidden ones (locks, OS metadata)."""
    return sorted(p for p in root.rglob("*") if p.is_file() and not p.name.startswith("."))


def safe_name(name: str, fallback: str = "download") -> str:
    """`name` as a file/folder name that is valid on every OS and can't climb out of
    the folder it's unzipped in."""
    tokens = [t for t in _NAME_TOKEN.findall(name) if t.strip(".")]
    cleaned = "_".join(tokens).strip("._-")[:80].strip("._-")
    return cleaned or fallback


def zip_tree(root: Path, arc_root: str = "") -> Path:
    """Zip every file under `root` into a temporary file, inside the folder `arc_root`
    if given. The caller deletes the file."""
    fd, tmp = tempfile.mkstemp(prefix="launch_lab_download_", suffix=".zip")
    os.close(fd)
    try:
        with zipfile.ZipFile(tmp, "w", allowZip64=True) as zf:
            for path in files_under(root):
                rel = path.relative_to(root).as_posix()
                arcname = f"{arc_root}/{rel}" if arc_root else rel
                kind = zipfile.ZIP_STORED if path.suffix.lower() in STORED_SUFFIXES else zipfile.ZIP_DEFLATED
                zf.write(path, arcname, compress_type=kind)
    except BaseException:
        Path(tmp).unlink(missing_ok=True)
        raise
    return Path(tmp)


@dataclass
class _Prepared:
    path: Path
    filename: str
    created: float


class PreparedDownloads:
    """Zips waiting to be saved, each behind a one-time token."""

    def __init__(self, ttl_seconds: float = PREPARED_TTL_SECONDS) -> None:
        self._ttl = ttl_seconds
        self._items: dict[str, _Prepared] = {}
        self._lock = threading.Lock()

    def add(self, path: Path, filename: str) -> str:
        self.sweep()
        token = secrets.token_urlsafe(16)
        with self._lock:
            self._items[token] = _Prepared(path, filename, time.monotonic())
        return token

    def take(self, token: str) -> tuple[Path, str] | None:
        with self._lock:
            item = self._items.pop(token, None)
        return None if item is None else (item.path, item.filename)

    def sweep(self) -> None:
        """Delete zips nobody came for."""
        now = time.monotonic()
        with self._lock:
            expired = [token for token, item in self._items.items() if now - item.created > self._ttl]
            stale = [self._items.pop(token) for token in expired]
        self._delete(stale)

    def clear(self) -> None:
        """Delete every zip still waiting (Launch Lab is shutting down)."""
        with self._lock:
            waiting = list(self._items.values())
            self._items.clear()
        self._delete(waiting)

    @staticmethod
    def _delete(items: list[_Prepared]) -> None:
        for item in items:
            item.path.unlink(missing_ok=True)


prepared = PreparedDownloads()
