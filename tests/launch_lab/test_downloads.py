"""Downloading a dataset or a trained checkpoint as one .zip.

The page first asks for the zip to be built (so it can show "Preparing…" and a
readable error), then saves it from a one-time link.
"""

from __future__ import annotations

import io
import json
import zipfile
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from lerobot.robots.launch_lab import community, downloads, record as record_module, server
from lerobot.robots.launch_lab.jobs import JobCheckpoint, JobNotFoundError


@pytest.fixture(autouse=True)
def store(monkeypatch):
    """A fresh store per test; zips a test prepared but never fetched are deleted after it."""
    fresh = downloads.PreparedDownloads()
    monkeypatch.setattr(downloads, "prepared", fresh)
    yield fresh
    fresh.clear()


@pytest.fixture
def cache(tmp_path, monkeypatch) -> Path:
    root = tmp_path / "cache"
    root.mkdir()
    monkeypatch.setattr(community.episode_media, "lerobot_cache_root", lambda: root)
    return root


def _make_dataset(root: Path, repo_id: str = "me/pick") -> Path:
    d = root.joinpath(*repo_id.split("/"))
    (d / "meta").mkdir(parents=True)
    (d / "meta" / "info.json").write_text(json.dumps({"fps": 30, "total_episodes": 2}))
    (d / "videos" / "chunk-000").mkdir(parents=True)
    (d / "videos" / "chunk-000" / "ep0.mp4").write_bytes(b"v" * 64)
    (d / "data").mkdir()
    (d / "data" / "chunk.parquet").write_bytes(b"p" * 8)
    (d / ".cache-lock").write_text("hidden files stay out")
    return d


def _make_checkpoint(folder: Path) -> Path:
    folder.mkdir(parents=True)
    (folder / "config.json").write_text(json.dumps({"type": "act"}))
    (folder / "model.safetensors").write_bytes(b"w" * 128)
    (folder / "policy_preprocessor.json").write_text("{}")
    return folder


def _fetch_zip(client, prepared: dict) -> zipfile.ZipFile:
    r = client.get(prepared["url"])
    assert r.status_code == 200
    assert r.headers["content-type"] == "application/zip"
    assert prepared["filename"] in r.headers["content-disposition"]
    return zipfile.ZipFile(io.BytesIO(r.content))


# --- zipping


def test_zip_tree_keeps_the_layout_under_one_folder(tmp_path) -> None:
    src = _make_dataset(tmp_path)
    path = downloads.zip_tree(src, "pick")
    try:
        with zipfile.ZipFile(path) as zf:
            assert sorted(zf.namelist()) == [
                "pick/data/chunk.parquet",
                "pick/meta/info.json",
                "pick/videos/chunk-000/ep0.mp4",
            ]
            assert zf.read("pick/videos/chunk-000/ep0.mp4") == b"v" * 64
            # Already-compressed media is stored, not squeezed again; text is deflated.
            assert zf.getinfo("pick/videos/chunk-000/ep0.mp4").compress_type == zipfile.ZIP_STORED
            assert zf.getinfo("pick/meta/info.json").compress_type == zipfile.ZIP_DEFLATED
    finally:
        path.unlink()


def test_zip_tree_leaves_no_temp_file_when_it_fails(tmp_path, monkeypatch) -> None:
    src = _make_dataset(tmp_path)
    made: list[Path] = []
    real_mkstemp = downloads.tempfile.mkstemp

    def tracking_mkstemp(*args, **kwargs):
        fd, name = real_mkstemp(*args, **kwargs)
        made.append(Path(name))
        return fd, name

    monkeypatch.setattr(downloads.tempfile, "mkstemp", tracking_mkstemp)
    monkeypatch.setattr(
        downloads.zipfile.ZipFile, "write", lambda *a, **k: (_ for _ in ()).throw(OSError("disk full"))
    )
    with pytest.raises(OSError):
        downloads.zip_tree(src, "pick")
    assert made and not made[0].exists()


@pytest.mark.parametrize(
    ("name", "safe"),
    [
        ("act · pick cube", "act_pick_cube"),
        ("../../etc", "etc"),
        ("a:b", "a_b"),
        ("", "download"),
        ("ok-name_1.2", "ok-name_1.2"),
    ],
)
def test_safe_name(name: str, safe: str) -> None:
    assert downloads.safe_name(name) == safe


# --- one-time links


def test_a_prepared_download_is_handed_out_once(tmp_path) -> None:
    store = downloads.PreparedDownloads()
    zip_path = tmp_path / "a.zip"
    zip_path.write_bytes(b"zip")
    token = store.add(zip_path, "a.zip")
    assert store.take(token) == (zip_path, "a.zip")
    assert store.take(token) is None
    assert store.take("never-issued") is None


def test_unfetched_downloads_expire_and_are_deleted(tmp_path, monkeypatch) -> None:
    clock = {"now": 1000.0}
    monkeypatch.setattr(downloads.time, "monotonic", lambda: clock["now"])
    store = downloads.PreparedDownloads(ttl_seconds=60)
    old = tmp_path / "old.zip"
    old.write_bytes(b"zip")
    token = store.add(old, "old.zip")
    clock["now"] += 61
    store.add(tmp_path / "new.zip", "new.zip")  # adding sweeps
    assert not old.exists()
    assert store.take(token) is None


def test_clear_deletes_every_waiting_zip(tmp_path) -> None:
    store = downloads.PreparedDownloads()
    zips = [tmp_path / f"{i}.zip" for i in range(2)]
    tokens = []
    for z in zips:
        z.write_bytes(b"zip")
        tokens.append(store.add(z, z.name))
    store.clear()
    assert not any(z.exists() for z in zips)
    assert all(store.take(t) is None for t in tokens)


def test_shutting_down_deletes_waiting_zips(cache, store) -> None:
    _make_dataset(cache)
    with TestClient(server.app) as c:  # leaving the block runs the app's shutdown
        prepared = c.post("/downloads/dataset", json={"repo_id": "me/pick"}).json()
        path = store._items[prepared["url"].rsplit("/", 1)[1]].path
        assert path.exists()
    assert not path.exists()


# --- dataset endpoints


def test_dataset_download(client, cache) -> None:
    _make_dataset(cache)
    r = client.post("/downloads/dataset", json={"repo_id": "me/pick"})
    assert r.status_code == 200
    prepared = r.json()
    assert prepared["filename"] == "pick.zip"
    assert prepared["size"] > 0
    zf = _fetch_zip(client, prepared)
    assert "pick/meta/info.json" in zf.namelist()
    assert "pick/.cache-lock" not in zf.namelist()
    # The link works once; the zip is gone afterwards.
    assert client.get(prepared["url"]).status_code == 404


@pytest.mark.parametrize("repo_id", ["../x", "me/missing", "a/b/c"])
def test_dataset_download_refuses_unknown_datasets(client, cache, repo_id: str) -> None:
    r = client.post("/downloads/dataset", json={"repo_id": repo_id})
    assert r.status_code == 400
    assert r.json()["detail"]


def test_dataset_download_waits_for_recording_to_stop(client, cache, monkeypatch) -> None:
    _make_dataset(cache)
    monkeypatch.setattr(record_module, "recording_active", True)
    r = client.post("/downloads/dataset", json={"repo_id": "me/pick"})
    assert r.status_code == 409


def test_expired_link_says_so(client) -> None:
    r = client.get("/downloads/not-a-real-token")
    assert r.status_code == 404
    assert "Download" in r.json()["detail"]


# --- checkpoint endpoints


class _FakeJob:
    def __init__(self, name: str) -> None:
        self.name = name


@pytest.fixture
def registry(monkeypatch, tmp_path):
    local = _make_checkpoint(tmp_path / "run" / "checkpoints" / "002000" / "pretrained_model")
    checkpoints = {
        "local-job": [
            JobCheckpoint(step=1000, source="local", ref=str(tmp_path / "gone")),
            JobCheckpoint(step=2000, source="local", ref=str(local)),
        ],
        "cloud-job": [JobCheckpoint(step=5000, source="hub", ref="me/policy@checkpoints/005000")],
        "imported-job": [JobCheckpoint(step=0, source="local", ref=str(local))],
    }
    names = {"local-job": "act · pick cube", "cloud-job": "cloud run", "imported-job": "Imported · act"}

    def get(job_id: str):
        if job_id not in names:
            raise JobNotFoundError(job_id)
        return _FakeJob(names[job_id])

    def list_checkpoints(job_id: str):
        if job_id not in checkpoints:
            raise JobNotFoundError(job_id)
        return checkpoints[job_id]

    monkeypatch.setattr(server.job_registry, "get", get)
    monkeypatch.setattr(server.job_registry, "list_checkpoints", list_checkpoints)
    return checkpoints


def test_checkpoint_download(client, registry) -> None:
    r = client.post("/downloads/checkpoint", json={"job_id": "local-job", "step": 2000})
    assert r.status_code == 200
    prepared = r.json()
    assert prepared["filename"] == "act_pick_cube-step-2000.zip"
    zf = _fetch_zip(client, prepared)
    # Unzipped, the folder is a pretrained_model: run it or import it directly.
    assert sorted(zf.namelist()) == [
        "act_pick_cube-step-2000/config.json",
        "act_pick_cube-step-2000/model.safetensors",
        "act_pick_cube-step-2000/policy_preprocessor.json",
    ]
    assert zf.getinfo("act_pick_cube-step-2000/model.safetensors").compress_type == zipfile.ZIP_STORED


def test_imported_single_model_is_named_latest(client, registry) -> None:
    r = client.post("/downloads/checkpoint", json={"job_id": "imported-job", "step": 0})
    assert r.json()["filename"] == "Imported_act-latest.zip"


def test_checkpoint_on_the_hub_is_not_zipped_here(client, registry) -> None:
    r = client.post("/downloads/checkpoint", json={"job_id": "cloud-job", "step": 5000})
    assert r.status_code == 400
    assert "Hugging Face" in r.json()["detail"]


@pytest.mark.parametrize(
    ("job_id", "step", "status"),
    [("no-such-job", 1, 404), ("local-job", 999, 404), ("local-job", 1000, 404)],
)
def test_checkpoint_download_errors(client, registry, job_id: str, step: int, status: int) -> None:
    r = client.post("/downloads/checkpoint", json={"job_id": job_id, "step": step})
    assert r.status_code == status
    assert r.json()["detail"]
