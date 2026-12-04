"""Share datasets with the Pearl Labs community, and bring shared ones onto this computer.

The community itself (dataset listings, discussions, sign-in) lives in Firebase and is
reached straight from the browser. This module only does the parts that need the
local files:

- summarise and zip a local dataset, so the browser can upload the zip to Firebase
  Storage under the signed-in person's folder;
- download a shared zip from the project's own Storage bucket (no other host) and
  unpack it safely into the LeRobot cache, where Data, Train and replay find it.
"""

from __future__ import annotations

import contextlib
import json
import logging
import os
import re
import shutil
import tempfile
import zipfile
from pathlib import Path, PurePosixPath
from typing import Any
from urllib.parse import unquote, urlparse

from . import episode_media

logger = logging.getLogger(__name__)

STORAGE_BUCKET = "pearllelab.firebasestorage.app"
MAX_SHARE_BYTES = 500 * 1024 * 1024
MAX_UNPACKED_BYTES = 2 * 1024 * 1024 * 1024
COMMUNITY_NAMESPACE = "community"

_NAME_RE = re.compile(r"^[A-Za-z0-9._-]{1,96}$")
# Only zips in the project's own bucket, under datasets/<uid>/<file>.zip, are fetched.
_OBJECT_RE = re.compile(r"^datasets/[A-Za-z0-9]{1,128}/[A-Za-z0-9_-]{1,128}\.zip$")
# Video and parquet files are already compressed: store them as they are.
_STORED = {".mp4", ".mkv", ".webm", ".parquet", ".png", ".jpg", ".jpeg"}


class CommunityError(Exception):
    """A problem the person can act on; the message is shown as is."""


def _cache_root() -> Path:
    return episode_media.lerobot_cache_root()


def dataset_dir(repo_id: str) -> Path:
    parts = repo_id.split("/")
    if not 1 <= len(parts) <= 2 or not all(_NAME_RE.match(p) and p not in {".", ".."} for p in parts):
        raise CommunityError(f"Not a dataset name: {repo_id}")
    path = _cache_root().joinpath(*parts)
    if not (path / "meta" / "info.json").is_file():
        raise CommunityError(f"{repo_id} isn't on this computer.")
    return path


def _files(root: Path) -> list[Path]:
    return sorted(p for p in root.rglob("*") if p.is_file() and not p.name.startswith("."))


def dataset_summary(repo_id: str) -> dict[str, Any]:
    """What the share form shows and what goes into the listing."""
    root = dataset_dir(repo_id)
    info = json.loads((root / "meta" / "info.json").read_text(encoding="utf-8"))
    features = info.get("features") or {}
    cameras = sorted(k.split(".", 2)[-1] for k in features if k.startswith("observation.images."))
    tasks: list[str] = []
    with contextlib.suppress(Exception):
        import pandas as pd

        tasks = [str(t) for t in pd.read_parquet(root / "meta" / "tasks.parquet").index.tolist()][:10]
    size = sum(p.stat().st_size for p in _files(root))
    return {
        "repo_id": repo_id,
        "robot_type": info.get("robot_type") or "unknown",
        "fps": info.get("fps"),
        "episodes": info.get("total_episodes", 0),
        "frames": info.get("total_frames", 0),
        "cameras": cameras,
        "tasks": tasks,
        "size_bytes": size,
        "codebase_version": info.get("codebase_version"),
        "shareable": size <= MAX_SHARE_BYTES,
        "limit_bytes": MAX_SHARE_BYTES,
    }


def package_dataset(repo_id: str) -> Path:
    """Zip a local dataset into a temporary file. The caller deletes it."""
    root = dataset_dir(repo_id)
    files = _files(root)
    total = sum(p.stat().st_size for p in files)
    if total > MAX_SHARE_BYTES:
        raise CommunityError(
            f"{repo_id} is {total / 1e6:.0f} MB. Shared datasets can be up to {MAX_SHARE_BYTES / 1e6:.0f} MB: "
            "trim episodes or record at a lower resolution."
        )
    fd, tmp = tempfile.mkstemp(prefix="launch_lab_share_", suffix=".zip")
    os.close(fd)
    try:
        with zipfile.ZipFile(tmp, "w") as zf:
            for path in files:
                rel = path.relative_to(root).as_posix()
                kind = zipfile.ZIP_STORED if path.suffix.lower() in _STORED else zipfile.ZIP_DEFLATED
                zf.write(path, rel, compress_type=kind)
    except Exception:
        Path(tmp).unlink(missing_ok=True)
        raise
    return Path(tmp)


def storage_object(url: str) -> str:
    """The Storage object a download URL points at, if it's one of ours; else refuse."""
    parsed = urlparse(url)
    prefix = f"/v0/b/{STORAGE_BUCKET}/o/"
    if parsed.scheme != "https" or parsed.hostname != "firebasestorage.googleapis.com" or not parsed.path.startswith(prefix):
        raise CommunityError("That link isn't a Pearl Labs community download.")
    name = unquote(parsed.path[len(prefix) :])
    if not _OBJECT_RE.match(name):
        raise CommunityError("That link isn't a Pearl Labs community download.")
    return name


def _safe_members(zf: zipfile.ZipFile) -> list[tuple[zipfile.ZipInfo, PurePosixPath]]:
    """Every entry as a relative path inside the dataset, or refuse the whole zip."""
    out = []
    total = 0
    for info in zf.infolist():
        name = info.filename.replace("\\", "/")
        rel = PurePosixPath(name)
        if (
            rel.is_absolute()
            or not rel.parts
            or any(part in {"", ".", ".."} or ":" in part for part in rel.parts)
            or info.flag_bits & 0x1  # encrypted
        ):
            raise CommunityError("The download isn't a valid dataset (unsafe file paths).")
        # Symlinks would let a later file write outside the dataset.
        if (info.external_attr >> 16) & 0o170000 == 0o120000:
            raise CommunityError("The download isn't a valid dataset (links aren't allowed).")
        total += info.file_size
        if total > MAX_UNPACKED_BYTES:
            raise CommunityError("The download is larger than a shared dataset can be.")
        if not name.endswith("/"):
            out.append((info, rel))
    if not any(rel.as_posix() == "meta/info.json" for _, rel in out):
        raise CommunityError("The download isn't a LeRobot dataset (no meta/info.json).")
    return out


def unpack(zip_path: Path, name: str) -> str:
    """Unpack into <cache>/community/<name>, never overwriting. Returns the local repo id."""
    if not _NAME_RE.match(name) or name in {".", ".."}:
        raise CommunityError("Use letters, numbers, dots, dashes and underscores for the name.")
    base = _cache_root() / COMMUNITY_NAMESPACE
    base.mkdir(parents=True, exist_ok=True)
    final_name = name
    n = 2
    while (base / final_name).exists():
        final_name = f"{name}_{n}"
        n += 1
    staging = Path(tempfile.mkdtemp(prefix=".incoming_", dir=base))
    try:
        with zipfile.ZipFile(zip_path) as zf:
            for info, rel in _safe_members(zf):
                dest = staging.joinpath(*rel.parts)
                if staging.resolve() not in dest.resolve().parents:
                    raise CommunityError("The download isn't a valid dataset (unsafe file paths).")
                dest.parent.mkdir(parents=True, exist_ok=True)
                with zf.open(info) as src, open(dest, "wb") as out:
                    shutil.copyfileobj(src, out, 1024 * 1024)
        staging.rename(base / final_name)
    except zipfile.BadZipFile as e:
        raise CommunityError("The download is damaged. Try again.") from e
    finally:
        if staging.exists():
            shutil.rmtree(staging, ignore_errors=True)
    return f"{COMMUNITY_NAMESPACE}/{final_name}"


def import_dataset(url: str, name: str, session: Any = None) -> dict[str, Any]:
    """Download a shared dataset from the community bucket and add it to this computer."""
    import requests

    storage_object(url)
    http = session or requests
    fd, tmp = tempfile.mkstemp(prefix="launch_lab_get_", suffix=".zip")
    os.close(fd)
    try:
        try:
            with http.get(url, stream=True, timeout=30, allow_redirects=False) as r:
                if r.status_code != 200:
                    raise CommunityError(f"The download failed (HTTP {r.status_code}). It may have been removed.")
                size = 0
                with open(tmp, "wb") as f:
                    for chunk in r.iter_content(1024 * 1024):
                        size += len(chunk)
                        if size > MAX_SHARE_BYTES:
                            raise CommunityError("The download is larger than a shared dataset can be.")
                        f.write(chunk)
        except requests.RequestException as e:
            raise CommunityError("Couldn't reach the community storage. Check the internet connection.") from e
        repo_id = unpack(Path(tmp), name)
    finally:
        Path(tmp).unlink(missing_ok=True)
    logger.info("Imported community dataset into %s", repo_id)
    return {"success": True, "repo_id": repo_id}
