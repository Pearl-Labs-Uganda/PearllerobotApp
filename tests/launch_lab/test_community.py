"""Tests for sharing datasets with the community and importing shared ones."""

from __future__ import annotations

import io
import json
import zipfile
from pathlib import Path

import pytest

from lerobot.robots.launch_lab import community

BUCKET_URL = "https://firebasestorage.googleapis.com/v0/b/pearllelab.firebasestorage.app/o/"
GOOD_URL = BUCKET_URL + "datasets%2Fuid123%2Fabc_DEF-9.zip?alt=media&token=t"


@pytest.fixture
def cache(tmp_path, monkeypatch) -> Path:
    monkeypatch.setattr(community.episode_media, "lerobot_cache_root", lambda: tmp_path)
    return tmp_path


def _make_dataset(root: Path, repo_id: str = "me/pick", video_bytes: int = 10) -> Path:
    d = root.joinpath(*repo_id.split("/"))
    (d / "meta").mkdir(parents=True)
    (d / "meta" / "info.json").write_text(
        json.dumps(
            {
                "robot_type": "so101_follower",
                "fps": 30,
                "total_episodes": 3,
                "total_frames": 900,
                "features": {"observation.images.front": {}, "observation.state": {}, "action": {}},
            }
        )
    )
    (d / "videos").mkdir()
    (d / "videos" / "ep0.mp4").write_bytes(b"v" * video_bytes)
    (d / "data").mkdir()
    (d / "data" / "chunk.parquet").write_bytes(b"p" * 5)
    return d


def _zip_bytes(entries: dict[str, bytes]) -> bytes:
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w") as zf:
        for name, data in entries.items():
            zf.writestr(name, data)
    return buf.getvalue()


def test_summary_reads_the_dataset(cache) -> None:
    _make_dataset(cache)
    s = community.dataset_summary("me/pick")
    assert s["robot_type"] == "so101_follower"
    assert s["episodes"] == 3 and s["frames"] == 900 and s["fps"] == 30
    assert s["cameras"] == ["front"]
    assert s["shareable"] is True


@pytest.mark.parametrize("bad", ["../etc", "a/b/c", "", "me/..", "me/missing"])
def test_only_local_datasets_by_name(cache, bad) -> None:
    _make_dataset(cache)
    with pytest.raises(community.CommunityError):
        community.dataset_dir(bad)


def test_package_then_unpack_round_trips(cache) -> None:
    src = _make_dataset(cache)
    zip_path = community.package_dataset("me/pick")
    try:
        repo_id = community.unpack(zip_path, "pick")
    finally:
        zip_path.unlink()
    assert repo_id == "community/pick"
    out = cache / "community" / "pick"
    for rel in ["meta/info.json", "videos/ep0.mp4", "data/chunk.parquet"]:
        assert (out / rel).read_bytes() == (src / rel).read_bytes()


def test_unpack_never_overwrites(cache) -> None:
    _make_dataset(cache)
    zip_path = community.package_dataset("me/pick")
    try:
        assert community.unpack(zip_path, "pick") == "community/pick"
        assert community.unpack(zip_path, "pick") == "community/pick_2"
    finally:
        zip_path.unlink()


def test_package_refuses_oversized_datasets(cache, monkeypatch) -> None:
    _make_dataset(cache, video_bytes=200)
    monkeypatch.setattr(community, "MAX_SHARE_BYTES", 100)
    with pytest.raises(community.CommunityError, match="MB"):
        community.package_dataset("me/pick")


@pytest.mark.parametrize(
    "entry",
    ["../escape.txt", "/abs.txt", "meta/../../escape.txt", "C:/win.txt", "a\\..\\..\\b.txt"],
)
def test_unpack_refuses_paths_outside_the_dataset(cache, tmp_path, entry) -> None:
    z = tmp_path / "evil.zip"
    z.write_bytes(_zip_bytes({"meta/info.json": b"{}", entry: b"x"}))
    with pytest.raises(community.CommunityError):
        community.unpack(z, "evil")
    assert not (cache / "community" / "evil").exists()
    assert not (cache / "escape.txt").exists()
    leftovers = [p for p in (cache / "community").iterdir()] if (cache / "community").exists() else []
    assert leftovers == []


def test_unpack_refuses_zips_that_are_not_datasets(cache, tmp_path) -> None:
    z = tmp_path / "notes.zip"
    z.write_bytes(_zip_bytes({"readme.txt": b"hi"}))
    with pytest.raises(community.CommunityError, match="info.json"):
        community.unpack(z, "notes")


def test_unpack_refuses_zip_bombs(cache, tmp_path, monkeypatch) -> None:
    monkeypatch.setattr(community, "MAX_UNPACKED_BYTES", 10)
    z = tmp_path / "big.zip"
    z.write_bytes(_zip_bytes({"meta/info.json": b"{}", "data/x": b"0" * 100}))
    with pytest.raises(community.CommunityError, match="larger"):
        community.unpack(z, "big")


@pytest.mark.parametrize(
    "url",
    [
        "https://evil.example/v0/b/pearllelab.firebasestorage.app/o/datasets%2Fu%2Fa.zip",
        "http://firebasestorage.googleapis.com/v0/b/pearllelab.firebasestorage.app/o/datasets%2Fu%2Fa.zip",
        "https://firebasestorage.googleapis.com/v0/b/someone-else.appspot.com/o/datasets%2Fu%2Fa.zip",
        BUCKET_URL + "other%2Fu%2Fa.zip",
        BUCKET_URL + "datasets%2Fu%2F..%2Fa.zip",
        "https://firebasestorage.googleapis.com.evil.example/v0/b/pearllelab.firebasestorage.app/o/datasets%2Fu%2Fa.zip",
    ],
)
def test_only_downloads_from_the_community_bucket(url) -> None:
    with pytest.raises(community.CommunityError):
        community.storage_object(url)


def test_accepts_community_download_links() -> None:
    assert community.storage_object(GOOD_URL) == "datasets/uid123/abc_DEF-9.zip"


class _Resp:
    def __init__(self, body: bytes, status: int = 200) -> None:
        self.body, self.status_code = body, status

    def __enter__(self):
        return self

    def __exit__(self, *a) -> None:
        pass

    def iter_content(self, n):
        for i in range(0, len(self.body), n):
            yield self.body[i : i + n]


class _Session:
    def __init__(self, resp: _Resp) -> None:
        self.resp, self.calls = resp, []

    def get(self, url, **kw):
        self.calls.append((url, kw))
        return self.resp


def test_import_downloads_and_unpacks(cache) -> None:
    session = _Session(_Resp(_zip_bytes({"meta/info.json": b"{}", "data/a.parquet": b"x"})))
    result = community.import_dataset(GOOD_URL, "shared_pick", session=session)
    assert result == {"success": True, "repo_id": "community/shared_pick"}
    assert (cache / "community" / "shared_pick" / "data" / "a.parquet").is_file()
    assert session.calls[0][1]["allow_redirects"] is False


def test_import_reports_missing_downloads(cache) -> None:
    with pytest.raises(community.CommunityError, match="404"):
        community.import_dataset(GOOD_URL, "gone", session=_Session(_Resp(b"", status=404)))


def test_import_refuses_foreign_links_before_downloading(cache) -> None:
    session = _Session(_Resp(b""))
    with pytest.raises(community.CommunityError):
        community.import_dataset("https://evil.example/x.zip", "x", session=session)
    assert session.calls == []


def test_endpoints(client, cache) -> None:
    _make_dataset(cache)
    assert client.get("/community/dataset-summary", params={"repo_id": "me/pick"}).json()["episodes"] == 3
    r = client.get("/community/package", params={"repo_id": "me/pick"})
    assert r.status_code == 200
    assert zipfile.ZipFile(io.BytesIO(r.content)).read("meta/info.json")
    assert client.get("/community/package", params={"repo_id": "../x"}).status_code == 400
    bad = client.post("/community/import", json={"url": "https://evil.example/a.zip", "name": "x"})
    assert bad.status_code == 400
