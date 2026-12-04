"""Tests for the browser control methods: controller, teleop wiring, phone pairing, corrections."""

from __future__ import annotations

import io
import time
from types import SimpleNamespace

import pytest

from lerobot.robots.launch_lab import web_control
from lerobot.robots.launch_lab.web_control import DEADMAN_S, MAX_JOINT_SPEED, WebController

START = {"shoulder_pan": 0.0, "shoulder_lift": 0.0, "elbow_flex": 0.0, "wrist_flex": 0.0, "wrist_roll": 0.0, "gripper": 50.0}


@pytest.fixture(autouse=True)
def _no_active_controller():
    web_control.set_active(None)
    yield
    web_control.set_active(None)


def _ctrl(**limits) -> WebController:
    ctrl = WebController(dict(START), {**web_control.FALLBACK_LIMITS, **limits})
    ctrl.set_speed(1.0)
    ctrl.step(now=0.0)  # first step only sets the clock
    return ctrl


# ── controller ────────────────────────────────────────────────────────────


def test_held_key_moves_at_capped_speed() -> None:
    ctrl = _ctrl()
    ctrl.set_velocity({"shoulder_pan": 1.0})
    ctrl._velocity_at = 0.0
    out = ctrl.step(now=0.1)
    assert out["shoulder_pan"] == pytest.approx(MAX_JOINT_SPEED * 0.1)
    assert out["elbow_flex"] == 0.0


def test_speed_setting_scales_motion() -> None:
    ctrl = _ctrl()
    ctrl.set_speed(0.25)
    ctrl.set_velocity({"elbow_flex": -1.0})
    ctrl._velocity_at = 0.0
    out = ctrl.step(now=0.1)
    assert out["elbow_flex"] == pytest.approx(-MAX_JOINT_SPEED * 0.25 * 0.1)


def test_released_input_stops_after_deadman_timeout() -> None:
    """A closed tab or lost Wi-Fi stops sending: the arm must not keep going."""
    ctrl = _ctrl()
    ctrl.set_velocity({"shoulder_pan": 1.0})
    ctrl._velocity_at = 0.0
    ctrl.step(now=0.05)
    moved = ctrl.step(now=DEADMAN_S - 0.01)["shoulder_pan"]
    frozen = ctrl.step(now=DEADMAN_S + 0.05)["shoulder_pan"]
    assert frozen == moved
    assert ctrl.step(now=DEADMAN_S + 0.15)["shoulder_pan"] == moved


def test_commands_never_leave_the_calibrated_range() -> None:
    ctrl = _ctrl(shoulder_pan=(-10.0, 10.0))
    for i in range(1, 40):
        ctrl.set_velocity({"shoulder_pan": 1.0})
        ctrl._velocity_at = i * 0.1
        out = ctrl.step(now=i * 0.1)
    assert out["shoulder_pan"] == 10.0
    ctrl.set_targets({"shoulder_pan": -500.0})
    assert ctrl._target["shoulder_pan"] == -10.0


def test_slider_target_is_reached_gradually() -> None:
    ctrl = _ctrl()
    ctrl.set_targets({"wrist_flex": 30.0})
    first = ctrl.step(now=0.1)["wrist_flex"]
    assert 0 < first < 30
    for i in range(2, 30):
        last = ctrl.step(now=i * 0.1)["wrist_flex"]
    assert last == pytest.approx(30.0)
    assert ctrl._target == {}


def test_a_long_pause_cannot_cause_a_jump() -> None:
    """A stalled loop (dt of seconds) must not translate into one huge step."""
    ctrl = _ctrl()
    ctrl.set_targets({"shoulder_lift": 90.0})
    out = ctrl.step(now=5.0)
    assert out["shoulder_lift"] <= MAX_JOINT_SPEED * 0.1 + 1e-9


def test_stop_freezes_in_place() -> None:
    ctrl = _ctrl()
    ctrl.set_targets({"elbow_flex": 40.0})
    here = ctrl.step(now=0.1)["elbow_flex"]
    ctrl.stop()
    assert ctrl.step(now=0.5)["elbow_flex"] == here


def test_script_plays_poses_in_order_then_stops() -> None:
    ctrl = _ctrl()
    ctrl.run_script(
        [
            {"joints": {"shoulder_pan": 20.0}, "duration": 1.0},
            {"joints": {"shoulder_pan": -10.0, "gripper": 10.0}, "duration": 1.0},
        ]
    )
    t, seen_first = 0.0, False
    while ctrl.snapshot()["script"]["running"] and t < 10:
        t += 1 / 60
        out = ctrl.step(now=t)
        seen_first = seen_first or out["shoulder_pan"] == pytest.approx(20.0, abs=0.5)
    assert seen_first
    assert out["shoulder_pan"] == pytest.approx(-10.0, abs=0.5)
    assert out["gripper"] == pytest.approx(10.0, abs=0.5)
    assert not ctrl.snapshot()["script"]["running"]


def test_looping_script_keeps_running_and_any_input_interrupts_it() -> None:
    ctrl = _ctrl()
    ctrl.run_script([{"joints": {"wrist_roll": 5.0}, "duration": 0.3}, {"joints": {"wrist_roll": 0.0}, "duration": 0.3}], loop=True)
    for i in range(1, 200):
        ctrl.step(now=i / 60)
    assert ctrl.snapshot()["script"]["running"]
    ctrl.set_velocity({"wrist_roll": 1.0})
    assert not ctrl.snapshot()["script"]["running"]


def test_empty_script_is_refused() -> None:
    with pytest.raises(ValueError):
        _ctrl().run_script([{"joints": {"not_a_joint": 1}}])


def test_limits_follow_the_calibration() -> None:
    cal = {"shoulder_pan": SimpleNamespace(range_min=1000, range_max=3000)}
    limits = web_control.limits_from_calibration(cal)
    half = 1000 * 360 / 4095
    assert limits["shoulder_pan"][1] == pytest.approx(half - 3.0)
    assert limits["shoulder_pan"][0] == pytest.approx(-(half - 3.0))
    assert limits["gripper"] == (0.0, 100.0)
    assert limits["elbow_flex"] == web_control.FALLBACK_LIMITS["elbow_flex"]


def test_controller_starts_where_the_follower_is() -> None:
    robot = SimpleNamespace(
        get_observation=lambda: {"shoulder_pan.pos": 12.0, "gripper.pos": 70.0, "front": object()},
        calibration={},
    )
    ctrl = web_control.controller_for_robot(robot)
    assert ctrl.command["shoulder_pan"] == 12.0
    assert ctrl.command["gripper"] == 70.0


def test_teleop_wrapper_is_a_lerobot_teleoperator() -> None:
    """record_loop only accepts Teleoperator instances."""
    from lerobot.teleoperators import Teleoperator

    teleop = web_control.WebControlTeleop(_ctrl())
    assert isinstance(teleop, Teleoperator)
    teleop.connect()
    action = teleop.get_action()
    assert set(action) == set(teleop.action_features) == {f"{j}.pos" for j in web_control.JOINTS}
    assert teleop.is_connected and teleop.is_calibrated


def test_messages_need_an_active_session() -> None:
    assert web_control.apply_message({"type": "stop"})["type"] == "error"


def test_messages_drive_the_active_controller() -> None:
    ctrl = _ctrl()
    web_control.set_active(ctrl)
    assert web_control.apply_message({"type": "speed", "value": 0.5})["speed"] == 0.5
    assert web_control.apply_message({"type": "target", "joints": {"gripper": 20}})["type"] == "state"
    assert ctrl._target == {"gripper": 20.0}
    assert web_control.apply_message({"type": "script", "waypoints": []})["type"] == "error"
    assert web_control.apply_message({"type": "launch"})["type"] == "error"


# ── Drive with a browser method ───────────────────────────────────────────


class _Bus:
    def __init__(self) -> None:
        self.calls: list[str] = []

    def connect(self) -> None:
        self.calls.append("connect")

    def disable_torque(self) -> None:
        self.calls.append("disable_torque")

    def write_calibration(self, _cal) -> None:
        self.calls.append("write_calibration")


class _Follower:
    def __init__(self, config) -> None:
        self.config = config
        self.bus = _Bus()
        self.cameras: dict = {}
        self.calibration: dict = {}
        self.actions: list[dict] = []
        self.disconnected = False

    def configure(self) -> None:
        pass

    def get_observation(self) -> dict:
        return {f"{j}.pos": 0.0 for j in web_control.JOINTS}

    def send_action(self, action: dict) -> dict:
        self.actions.append(action)
        return action

    def disconnect(self) -> None:
        self.disconnected = True


def test_drive_with_keyboard_uses_only_the_follower(monkeypatch) -> None:
    import lerobot.robots.launch_lab.teleoperate as teleop

    calls: list = []
    monkeypatch.setattr(teleop, "teleoperation_active", False)
    monkeypatch.setattr(teleop, "setup_calibration_files", lambda leader, follower: calls.append((leader, follower)) or (None, "follower"))
    created: dict = {}
    monkeypatch.setattr(teleop, "SO101Follower", lambda config: created.setdefault("follower", _Follower(config)))

    def no_leader(_config):
        raise AssertionError("the leader arm must not be opened")

    monkeypatch.setattr(teleop, "SO101Leader", no_leader)

    result = teleop.handle_start_teleoperation(
        teleop.TeleoperateRequest(follower_port="COM_F", follower_config="follower", method="keyboard")
    )
    try:
        assert result["success"] is True, result
        assert result["method"] == "keyboard"
        assert calls == [(None, "follower")]
        follower = created["follower"]
        assert follower.config.max_relative_target == web_control.FOLLOWER_MAX_STEP
        assert web_control.active() is not None
        assert teleop.handle_teleoperation_status()["method"] == "keyboard"
        time.sleep(0.1)
        assert follower.actions, "the loop should be sending actions"
    finally:
        teleop.handle_stop_teleoperation()
    assert web_control.active() is None
    assert created["follower"].disconnected


def test_drive_refuses_unknown_method_and_leader_without_config(monkeypatch) -> None:
    import lerobot.robots.launch_lab.teleoperate as teleop

    monkeypatch.setattr(teleop, "teleoperation_active", False)
    bad = teleop.handle_start_teleoperation(
        teleop.TeleoperateRequest(follower_port="COM_F", follower_config="f", method="telepathy")
    )
    assert bad["success"] is False
    no_leader = teleop.handle_start_teleoperation(teleop.TeleoperateRequest(follower_port="COM_F", follower_config="f"))
    assert no_leader["success"] is False
    assert "leader" in no_leader["message"].lower()


def test_recording_with_a_browser_method_skips_the_leader_calibration(monkeypatch) -> None:
    from lerobot.robots.launch_lab import record

    calls: list = []
    monkeypatch.setattr(record, "setup_calibration_files", lambda leader, follower: calls.append((leader, follower)) or (None, "follower"))
    request = record.RecordingRequest(
        follower_port="COM_F",
        follower_config="follower",
        dataset_repo_id="me/test",
        single_task="pick",
        method="gamepad",
    )
    cfg = record.create_record_config(request)
    assert calls == [(None, "follower")]
    assert cfg.robot.max_relative_target == web_control.FOLLOWER_MAX_STEP


# ── phone pairing ─────────────────────────────────────────────────────────


@pytest.mark.parametrize(
    ("origin", "ok"),
    [
        (None, True),
        ("http://127.0.0.1:8000", True),
        ("http://localhost:5173", True),
        ("https://evil.example", False),
        ("http://127.0.0.1.evil.example", False),
    ],
)
def test_control_socket_accepts_only_launch_lab_pages(origin, ok) -> None:
    from lerobot.robots.launch_lab.remote import origin_allowed

    assert origin_allowed(origin) is ok


def test_phone_remote_needs_the_pairing_code() -> None:
    from fastapi.testclient import TestClient

    from lerobot.robots.launch_lab.remote import RemoteServer, build_remote_app

    remote = RemoteServer()
    remote.token = "right-code"
    client = TestClient(build_remote_app(remote))
    assert client.get("/").status_code == 403
    assert client.get("/?code=wrong").status_code == 403
    page = client.get("/?code=right-code")
    assert page.status_code == 200
    assert "Stop the arm" in page.text
    remote.token = None
    assert client.get("/?code=right-code").status_code == 403


def test_control_socket_relays_messages_and_stops_on_disconnect(client) -> None:
    ctrl = _ctrl()
    web_control.set_active(ctrl)
    with client.websocket_connect("/ws/control") as ws:
        assert ws.receive_json()["type"] == "state"
        ws.send_json({"type": "target", "joints": {"elbow_flex": 15}})
        ws.receive_json()
        assert ctrl._target == {"elbow_flex": 15.0}
    deadline = time.time() + 2
    while ctrl._target and time.time() < deadline:
        time.sleep(0.02)
    assert ctrl._target == {}, "losing the browser must stop the arm"


def test_control_socket_rejects_other_websites(client) -> None:
    from starlette.websockets import WebSocketDisconnect

    with pytest.raises(WebSocketDisconnect), client.websocket_connect("/ws/control", headers={"origin": "https://evil.example"}) as ws:
        ws.receive_json()


# ── human-in-the-loop corrections ─────────────────────────────────────────


def test_correction_controls_map_to_dagger_events() -> None:
    from lerobot.robots.launch_lab.hil_rollout import StdinControls
    from lerobot.rollout.strategies.dagger import DAggerEvents, DAggerPhase

    events = DAggerEvents()
    controls = StdinControls(events, stream=io.StringIO(""))
    controls.handle("\n")  # the calibration prompt's blank line is ignored
    controls.handle("pause_resume\n")
    assert events.consume_transition() == (DAggerPhase.AUTONOMOUS, DAggerPhase.PAUSED)
    controls.handle("correction")
    assert events.consume_transition() == (DAggerPhase.PAUSED, DAggerPhase.CORRECTING)
    controls.handle("upload")
    assert events.upload_requested.is_set()
    controls.handle("stop")
    assert events.stop_recording.is_set()


def test_correction_launcher_replaces_the_keyboard_listener(monkeypatch, capsys) -> None:
    from lerobot.robots.launch_lab import hil_rollout
    from lerobot.rollout.strategies import dagger

    monkeypatch.setattr(dagger, "_init_dagger_keyboard", dagger._init_dagger_keyboard)
    monkeypatch.setattr(dagger.DAggerEvents, "consume_transition", dagger.DAggerEvents.consume_transition)
    monkeypatch.setattr(hil_rollout.sys, "stdin", io.StringIO("pause_resume\n"))
    hil_rollout.install()
    events = dagger.DAggerEvents()
    listener = dagger._init_dagger_keyboard(events, None)
    listener._thread.join(timeout=2)
    events.consume_transition()
    out = capsys.readouterr().out
    assert "LAUNCH_LAB_PHASE autonomous" in out
    assert "LAUNCH_LAB_PHASE paused" in out


def test_correction_run_uses_dagger_and_the_leader(monkeypatch, tmp_path) -> None:
    from lerobot.robots.launch_lab import rollout

    monkeypatch.setattr(rollout, "setup_calibration_files", lambda leader, follower: ("leader_a", "robot_a"))
    monkeypatch.setattr(rollout, "_resolve_policy_path", lambda ref: str(tmp_path / "model"))
    commands: list[list[str]] = []

    def capture(cmd, **kwargs):
        commands.append(cmd)
        raise OSError("stop before spawning")

    monkeypatch.setattr(rollout.subprocess, "Popen", capture)
    request = rollout.InferenceRequest(
        follower_port="COM_F",
        follower_config="robot_a",
        policy_ref="x",
        task="pick",
        hil=True,
        leader_port="COM_L",
        leader_config="leader_a",
        corrections_repo_id="me/corrections",
    )
    rollout.handle_start_inference(request)
    cmd = commands[0]
    assert "lerobot.robots.launch_lab.hil_rollout" in cmd
    assert "--strategy.type=dagger" in cmd
    assert "--teleop.port=COM_L" in cmd
    assert "--dataset.repo_id=me/corrections" in cmd


def test_correction_run_needs_the_leader_and_a_dataset(monkeypatch) -> None:
    from lerobot.robots.launch_lab import rollout

    monkeypatch.setattr(rollout, "inference_active", False)
    result = rollout.handle_start_inference(
        rollout.InferenceRequest(follower_port="COM_F", follower_config="f", policy_ref="x", hil=True)
    )
    assert result["success"] is False
    assert "leader" in result["message"].lower()
    assert rollout.inference_active is False


def test_correction_commands_need_a_running_session(client) -> None:
    assert client.post("/inference/hil", json={"command": "pause_resume"}).status_code == 409
    assert client.post("/inference/hil", json={"command": "format_disk"}).status_code == 422


def test_correction_commands_reach_the_session(monkeypatch) -> None:
    from lerobot.robots.launch_lab import rollout

    class Proc:
        stdin = io.BytesIO()

        def poll(self):
            return None

    proc = Proc()
    monkeypatch.setattr(rollout, "_inference_proc", proc)
    monkeypatch.setattr(rollout, "_inference_meta", {"hil": True})
    assert rollout.handle_hil_command("correction")["success"] is True
    assert proc.stdin.getvalue() == b"correction\n"
