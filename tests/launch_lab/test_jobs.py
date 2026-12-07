# Copyright 2025 The HuggingFace Inc. team. All rights reserved.
#
# Licensed under the Apache License, Version 2.0 (the "License");
# you may not use this file except in compliance with the License.
# You may obtain a copy of the License at
#
#     http://www.apache.org/licenses/LICENSE-2.0
#
# Unless required by applicable law or agreed to in writing, software
# distributed under the License is distributed on an "AS IS" BASIS,
# WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
# See the License for the specific language governing permissions and
# limitations under the License.
"""Tests for lelab.jobs — parsers and Pydantic models. Does not exercise
LocalJobRunner.start() (see plan, "Discovered issue")."""

from __future__ import annotations

import json as _json
from pathlib import Path

import pytest


def test_extract_tracking_url_finds_the_space_url() -> None:
    from lerobot.robots.launch_lab.jobs import extract_tracking_url

    line = "INFO 2026-11-05 15:03:26 io_utils.py:101 Track this run --> https://huggingface.co/spaces/me/lelab-trackio"
    assert extract_tracking_url(line) == "https://huggingface.co/spaces/me/lelab-trackio"


def test_extract_tracking_url_ignores_a_local_database_run() -> None:
    from lerobot.robots.launch_lab.jobs import extract_tracking_url

    assert extract_tracking_url('Track this run --> trackio show --project "lerobot"') is None
    colored = "Track this run --> [1m[33mhttps://wandb.ai/me/lerobot/runs/abc[0m"
    assert extract_tracking_url(colored) == "https://wandb.ai/me/lerobot/runs/abc"
    assert extract_tracking_url("https://huggingface.co/spaces/me/other") is None


def test_job_record_reads_a_legacy_wandb_run_url() -> None:
    from lerobot.robots.launch_lab.jobs import JobRecord
    from lerobot.robots.launch_lab.train import TrainingRequest

    record = JobRecord.model_validate(
        {
            "id": "j",
            "name": "n",
            "state": "done",
            "config": TrainingRequest(dataset_repo_id="x").model_dump(),
            "output_dir": "/tmp/out",
            "started_at": 0.0,
            "wandb_run_url": "https://wandb.ai/me/p/runs/abc",
        }
    )
    assert record.tracking_url == "https://wandb.ai/me/p/runs/abc"
    assert "wandb_run_url" not in record.model_dump()


def test_parse_duration_handles_mm_ss_and_hh_mm_ss() -> None:
    from lerobot.robots.launch_lab.jobs import _parse_duration

    assert _parse_duration("01:30") == 90
    assert _parse_duration("01:00:00") == 3600
    assert _parse_duration("?") is None
    assert _parse_duration("garbage") is None


def test_parse_metrics_into_extracts_loss_and_step() -> None:
    from lerobot.robots.launch_lab.jobs import TrainingMetrics, parse_metrics_into

    m = TrainingMetrics()
    line = "INFO ... step:42 smpl:336 loss:0.0123 grdn:1.5 lr:0.0001 ..."
    parse_metrics_into(line, m)

    assert m.current_step == 42
    assert m.current_loss == pytest.approx(0.0123)
    assert m.current_lr == pytest.approx(0.0001)
    assert m.grad_norm == pytest.approx(1.5)


def test_parse_metrics_into_extracts_tqdm_progress() -> None:
    from lerobot.robots.launch_lab.jobs import TrainingMetrics, parse_metrics_into

    m = TrainingMetrics()
    # tqdm format: "Training:  10%|...| 100/1000 [00:30<04:30, ..."
    line = "Training:  10%|██░|  100/1000 [00:30<04:30, 3.21it/s]"
    parse_metrics_into(line, m)

    assert m.current_step == 100
    assert m.total_steps == 1000
    assert m.eta_seconds == 270  # 4 min 30 s


def test_parse_metrics_into_ignores_unrelated_lines() -> None:
    from lerobot.robots.launch_lab.jobs import TrainingMetrics, parse_metrics_into

    m = TrainingMetrics()
    parse_metrics_into("just a log line with no metrics", m)
    assert m.current_step == 0 or m.current_step is None  # accept either default


def test_log_line_round_trips_to_json() -> None:
    from lerobot.robots.launch_lab.jobs import LogLine

    line = LogLine(timestamp=1.5, message="hello")
    payload = line.model_dump_json()
    parsed = LogLine.model_validate_json(payload)
    assert parsed.timestamp == 1.5
    assert parsed.message == "hello"


def test_pid_alive_returns_false_for_unlikely_pid() -> None:
    from lerobot.robots.launch_lab.jobs import _pid_alive

    # DISCOVERED: os.kill(-1, 0) on macOS sends to process group and succeeds
    # (returns True), so we use a large PID that certainly does not exist.
    assert _pid_alive(999999999) is False


def test_hub_checkpoints_from_files_parses_tree() -> None:
    from lerobot.robots.launch_lab.jobs import _hub_checkpoints_from_files

    files = [
        "README.md",
        "checkpoints/000010/pretrained_model/config.json",
        "checkpoints/000020/pretrained_model/config.json",
        "checkpoints/000020/pretrained_model/model.safetensors",
    ]
    out = _hub_checkpoints_from_files(files, "user/repo")
    assert [c.step for c in out] == [10, 20]
    assert out[1].source == "hub"
    assert out[1].ref == "user/repo@checkpoints/000020"


def _make_pretrained(dir_path) -> None:
    dir_path.mkdir(parents=True, exist_ok=True)
    (dir_path / "config.json").write_text(_json.dumps({"type": "act"}))


def test_list_imported_local_single_model(tmp_path) -> None:
    from lerobot.robots.launch_lab.jobs import _list_imported_local

    _make_pretrained(tmp_path)  # config.json at the root
    out = _list_imported_local(str(tmp_path))
    assert len(out) == 1
    assert out[0].step == 0
    assert out[0].source == "local"
    assert out[0].ref == str(tmp_path.resolve())


def test_list_imported_local_checkpoints_tree(tmp_path) -> None:
    from lerobot.robots.launch_lab.jobs import _list_imported_local

    _make_pretrained(tmp_path / "checkpoints" / "000010" / "pretrained_model")
    out = _list_imported_local(str(tmp_path))
    assert [c.step for c in out] == [10]
    assert out[0].source == "local"
    assert Path(out[0].ref).as_posix().endswith("/checkpoints/000010/pretrained_model")


def test_list_imported_local_unzipped_download(tmp_path) -> None:
    # A downloaded checkpoint zip holds one model folder; Windows' "Extract All" puts
    # that inside another folder of the same name. Either folder imports.
    from lerobot.robots.launch_lab.jobs import _list_imported_local

    outer = tmp_path / "act_pick-step-2000"
    inner = outer / "act_pick-step-2000"
    _make_pretrained(inner)
    (outer / ".DS_Store").write_text("")  # stray OS files don't count
    for folder in (outer, inner):
        out = _list_imported_local(str(folder))
        assert [(c.step, c.source, c.ref) for c in out] == [(0, "local", str(inner.resolve()))]


def test_list_imported_local_ignores_folders_holding_several_things(tmp_path) -> None:
    from lerobot.robots.launch_lab.jobs import _list_imported_local

    _make_pretrained(tmp_path / "a")
    _make_pretrained(tmp_path / "b")
    assert _list_imported_local(str(tmp_path)) == []


def test_list_imported_local_empty_when_no_model(tmp_path) -> None:
    from lerobot.robots.launch_lab.jobs import _list_imported_local

    assert _list_imported_local(str(tmp_path)) == []


def test_list_imported_hub_single_model() -> None:
    from lerobot.robots.launch_lab.jobs import _list_imported_hub

    class FakeApi:
        def list_repo_files(self, repo_id, repo_type):
            return ["config.json", "model.safetensors", "README.md"]

    out = _list_imported_hub(FakeApi(), "user/repo")
    assert len(out) == 1
    assert out[0].step == 0
    assert out[0].source == "hub"
    assert out[0].ref == "user/repo@root"


def test_list_imported_hub_prefers_checkpoints_tree() -> None:
    from lerobot.robots.launch_lab.jobs import _list_imported_hub

    class FakeApi:
        def list_repo_files(self, repo_id, repo_type):
            return [
                "config.json",  # also present, but the tree wins
                "checkpoints/000050/pretrained_model/config.json",
            ]

    out = _list_imported_hub(FakeApi(), "user/repo")
    assert [c.step for c in out] == [50]
    assert out[0].ref == "user/repo@checkpoints/000050"


def test_list_imported_hub_empty_when_no_model() -> None:
    from lerobot.robots.launch_lab.jobs import _list_imported_hub

    class FakeApi:
        def list_repo_files(self, repo_id, repo_type):
            return ["README.md"]

    assert _list_imported_hub(FakeApi(), "user/repo") == []


def test_read_checkpoint_config_local_reads_config_json(tmp_path) -> None:
    from lerobot.robots.launch_lab.jobs import JobCheckpoint, _read_checkpoint_config

    (tmp_path / "config.json").write_text(_json.dumps({"type": "act"}))
    ckpt = JobCheckpoint(step=0, source="local", ref=str(tmp_path))
    assert _read_checkpoint_config(ckpt) == {"type": "act"}


def test_read_checkpoint_config_hub_root(monkeypatch, tmp_path) -> None:
    from lerobot.robots.launch_lab.jobs import JobCheckpoint, _read_checkpoint_config

    cfg_file = tmp_path / "config.json"
    cfg_file.write_text(_json.dumps({"type": "smolvla"}))
    seen = {}

    def fake_download(**kwargs):
        seen.update(kwargs)
        return str(cfg_file)

    monkeypatch.setattr("huggingface_hub.hf_hub_download", fake_download)
    ckpt = JobCheckpoint(step=0, source="hub", ref="user/repo@root")
    assert _read_checkpoint_config(ckpt) == {"type": "smolvla"}
    assert seen["repo_id"] == "user/repo"
    assert seen["filename"] == "config.json"


def test_read_checkpoint_config_hub_tree(monkeypatch, tmp_path) -> None:
    from lerobot.robots.launch_lab.jobs import JobCheckpoint, _read_checkpoint_config

    cfg_file = tmp_path / "config.json"
    cfg_file.write_text(_json.dumps({"type": "act"}))
    seen = {}

    def fake_download(**kwargs):
        seen.update(kwargs)
        return str(cfg_file)

    monkeypatch.setattr("huggingface_hub.hf_hub_download", fake_download)
    ckpt = JobCheckpoint(step=50, source="hub", ref="user/repo@checkpoints/000050")
    assert _read_checkpoint_config(ckpt) == {"type": "act"}
    assert seen["repo_id"] == "user/repo"
    assert seen["filename"] == "checkpoints/000050/pretrained_model/config.json"


def test_register_imported_local_dir(tmp_path) -> None:
    from lerobot.robots.launch_lab.jobs import JobRegistry

    model = tmp_path / "model"
    _make_pretrained(model)  # config.json at root
    reg = JobRegistry(tmp_path / "root")
    rec = reg.register_imported(str(model))

    assert rec.runner == "imported"
    assert rec.state == "done"
    assert rec.output_dir == str(model.resolve())
    assert rec.hf_repo_id is None
    cks = reg.list_checkpoints(rec.id)
    assert [c.step for c in cks] == [0]
    # Persisted as a pointer job.json, reloadable.
    reg2 = JobRegistry(tmp_path / "root")
    assert reg2.get(rec.id).runner == "imported"


def test_register_imported_rejects_unusable_source(tmp_path) -> None:
    from lerobot.robots.launch_lab.jobs import JobRegistry

    empty = tmp_path / "empty"
    empty.mkdir()
    reg = JobRegistry(tmp_path / "root")
    with pytest.raises(ValueError, match="No usable model"):
        reg.register_imported(str(empty))


def test_register_imported_hub_repo(monkeypatch, tmp_path) -> None:
    from lerobot.robots.launch_lab.jobs import JobRegistry

    class FakeApi:
        def list_repo_files(self, repo_id, repo_type):
            return ["config.json", "model.safetensors"]

    monkeypatch.setattr("lerobot.robots.launch_lab.utils.hf_auth.shared_hf_api", lambda: FakeApi())
    reg = JobRegistry(tmp_path / "root")
    rec = reg.register_imported("user/some-model")

    assert rec.runner == "imported"
    assert rec.hf_repo_id == "user/some-model"
    assert rec.output_dir == ""
    cks = reg.list_checkpoints(rec.id)
    assert [c.ref for c in cks] == ["user/some-model@root"]


def _default_to_cp932(monkeypatch) -> None:
    """Make Path.read_text/write_text default to CP932, as on Japanese Windows."""
    from pathlib import Path

    real_write_text, real_read_text = Path.write_text, Path.read_text

    def write_text(self, data, encoding=None, *args, **kwargs):
        return real_write_text(self, data, encoding or "cp932", *args, **kwargs)

    def read_text(self, encoding=None, *args, **kwargs):
        return real_read_text(self, encoding or "cp932", *args, **kwargs)

    monkeypatch.setattr(Path, "write_text", write_text)
    monkeypatch.setattr(Path, "read_text", read_text)


def test_job_json_survives_a_cp932_default_encoding(monkeypatch, tmp_path) -> None:
    """CP932 cannot encode the "·" in the default name of an imported model (#131)."""
    from lerobot.robots.launch_lab.jobs import JobRegistry

    model = tmp_path / "model"
    _make_pretrained(model)
    _default_to_cp932(monkeypatch)

    rec = JobRegistry(tmp_path / "root").register_imported(str(model))

    assert "·" in rec.name
    assert JobRegistry(tmp_path / "root").get(rec.id).name == rec.name


def test_cp932_job_json_written_before_the_fix_still_loads(monkeypatch, tmp_path) -> None:
    from lerobot.robots.launch_lab.jobs import JobRegistry

    model = tmp_path / "model"
    _make_pretrained(model)
    rec = JobRegistry(tmp_path / "root").register_imported(str(model), name="日本語のモデル")
    meta = next((tmp_path / "root").rglob("job.json"))
    meta.write_bytes(meta.read_text(encoding="utf-8").encode("cp932"))
    _default_to_cp932(monkeypatch)

    assert JobRegistry(tmp_path / "root").get(rec.id).name == "日本語のモデル"


@pytest.mark.parametrize("policy_type", ["act", "diffusion", "vqbet", "tdmpc", "sac"])
def test_policy_requires_task_false_for_task_free_policies(policy_type: str) -> None:
    from lerobot.robots.launch_lab.jobs import _policy_requires_task

    assert _policy_requires_task(policy_type) is False


@pytest.mark.parametrize("policy_type", ["smolvla", "pi0", "pi05", "groot", "xvla", "some_plugin", None])
def test_policy_requires_task_true_for_language_or_unknown_policies(policy_type: object) -> None:
    from lerobot.robots.launch_lab.jobs import _policy_requires_task

    assert _policy_requires_task(policy_type) is True


# -- refusing local runs that can only fail at startup --


class _RecordingRunner:
    """Stands in for LocalJobRunner: records what start() was given, runs nothing."""

    started: list = []

    def __init__(self, metrics, log_file_path=None) -> None:
        pass

    def start(self, job_id, config, output_dir) -> None:
        _RecordingRunner.started.append(config)

    def pid(self):
        return None

    def is_running(self) -> bool:
        return True

    def returncode(self):
        return None

    def stream_log_lines(self) -> list:
        return []

    def tracking_url(self):
        return None

    def stop(self) -> None:
        pass


@pytest.fixture
def local_registry(monkeypatch, tmp_path):
    from lerobot.robots.launch_lab import jobs

    _RecordingRunner.started = []
    monkeypatch.setattr(jobs, "LocalJobRunner", _RecordingRunner)
    created = []

    def make():
        reg = jobs.JobRegistry(tmp_path / "root")
        created.append(reg)
        return reg

    yield make
    for reg in created:
        reg.shutdown()


def _earlier_training(
    root: Path,
    job_id: str,
    dataset: str,
    steps_saved: list[int],
    policy: str = "act",
    started_at: float = 1.0,
):
    """Write a finished local training to disk the way the registry persists one."""
    from lerobot.robots.launch_lab.jobs import JobRecord
    from lerobot.robots.launch_lab.train import TrainingRequest

    run = root / job_id / "run"
    for step in steps_saved:
        pretrained = run / "checkpoints" / f"{step:06d}" / "pretrained_model"
        _make_pretrained(pretrained)
        (pretrained / "train_config.json").write_text("{}")
    record = JobRecord(
        id=job_id,
        name=job_id,
        state="interrupted",
        config=TrainingRequest(dataset_repo_id=dataset, policy_type=policy),
        output_dir=str(run),
        started_at=started_at,
        runner="local",
    )
    (root / job_id).mkdir(parents=True, exist_ok=True)
    (root / job_id / "job.json").write_text(record.model_dump_json(), encoding="utf-8")
    return run


def test_resume_continues_the_last_checkpoint_of_the_matching_training(local_registry, tmp_path) -> None:
    from lerobot.robots.launch_lab.train import TrainingRequest

    root = tmp_path / "root"
    run = _earlier_training(root, "act_mine_1", "local/mine", [1000, 2000])
    _earlier_training(root, "act_other_22", "local/other", [5000])
    _earlier_training(root, "diffusion_mine_333", "local/mine", [3000], policy="diffusion")

    local_registry().start(TrainingRequest(dataset_repo_id="local/mine", policy_type="act", resume=True))

    expected = run / "checkpoints" / "002000" / "pretrained_model" / "train_config.json"
    assert Path(_RecordingRunner.started[0].config_path) == expected.resolve()


def test_resume_skips_a_newer_training_that_saved_no_checkpoint(local_registry, tmp_path) -> None:
    from lerobot.robots.launch_lab.train import TrainingRequest

    root = tmp_path / "root"
    run = _earlier_training(root, "act_mine_1", "local/mine", [1000])
    _earlier_training(root, "act_mine_crashed_at_start", "local/mine", [], started_at=2.0)

    local_registry().start(TrainingRequest(dataset_repo_id="local/mine", policy_type="act", resume=True))

    expected = run / "checkpoints" / "001000" / "pretrained_model" / "train_config.json"
    assert Path(_RecordingRunner.started[0].config_path) == expected.resolve()


def test_resume_with_no_checkpoint_to_continue_is_refused(local_registry, tmp_path) -> None:
    from lerobot.robots.launch_lab.train import TrainingRequest

    _earlier_training(tmp_path / "root", "act_other_1", "local/other", [1000])
    reg = local_registry()

    with pytest.raises(ValueError, match="Resume from Checkpoint"):
        reg.start(TrainingRequest(dataset_repo_id="local/mine", policy_type="act", resume=True))
    assert _RecordingRunner.started == []
    assert [r.config.dataset_repo_id for r in reg.list()] == ["local/other"]


@pytest.fixture
def no_wandb_login(monkeypatch, tmp_path):
    for name in ("WANDB_API_KEY", "WANDB_IDENTITY_TOKEN_FILE", "WANDB_MODE"):
        monkeypatch.delenv(name, raising=False)
    monkeypatch.setenv("NETRC", str(tmp_path / "no-netrc"))


def test_wandb_tracking_without_a_wandb_login_is_refused(local_registry, no_wandb_login) -> None:
    from lerobot.robots.launch_lab.train import TrainingRequest

    reg = local_registry()
    with pytest.raises(ValueError, match="wandb login"):
        reg.start(TrainingRequest(dataset_repo_id="local/mine", trackio_enable=True))
    assert _RecordingRunner.started == []
    assert reg.list() == []


def test_wandb_tracking_starts_once_logged_in(local_registry, no_wandb_login, monkeypatch, tmp_path) -> None:
    from lerobot.robots.launch_lab.train import TrainingRequest

    netrc = tmp_path / "no-netrc"
    netrc.write_text("machine api.wandb.ai\n  login user\n  password abc123\n")

    local_registry().start(TrainingRequest(dataset_repo_id="local/mine", trackio_enable=True))
    assert len(_RecordingRunner.started) == 1


def test_wandb_tracking_starts_with_an_api_key_in_the_environment(
    local_registry, no_wandb_login, monkeypatch
) -> None:
    from lerobot.robots.launch_lab.train import TrainingRequest

    monkeypatch.setenv("WANDB_API_KEY", "abc123")
    local_registry().start(TrainingRequest(dataset_repo_id="local/mine", trackio_enable=True))
    assert len(_RecordingRunner.started) == 1
