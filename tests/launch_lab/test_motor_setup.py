"""Tests for the web-guided motor ID setup (lerobot-setup-motors, one motor per step)."""

from __future__ import annotations

import time
from types import SimpleNamespace

import pytest

MOTORS = ["shoulder_pan", "shoulder_lift", "elbow_flex", "wrist_flex", "wrist_roll", "gripper"]


class FakeBus:
    def __init__(self, fail_on: dict[str, int] | None = None) -> None:
        self.motors = {name: SimpleNamespace(id=i + 1) for i, name in enumerate(MOTORS)}
        self.fail_on = dict(fail_on or {})
        self.programmed: list[str] = []
        self.is_connected = False
        self.disconnect_calls: list[bool] = []

    def setup_motor(self, name: str) -> None:
        self.is_connected = True
        if self.fail_on.get(name, 0) > 0:
            self.fail_on[name] -= 1
            raise RuntimeError(f"No motor found for {name}")
        self.programmed.append(name)

    def disconnect(self, disable_torque: bool = True) -> None:
        self.disconnect_calls.append(disable_torque)
        self.is_connected = False


def _manager_with(bus: FakeBus):
    from lerobot.robots.launch_lab.motor_setup import MotorSetupManager, MotorSetupRequest

    mgr = MotorSetupManager()
    result = mgr.start(
        MotorSetupRequest(device_type="robot", port="COM9"),
        build_device=lambda _req: SimpleNamespace(bus=bus),
    )
    assert result["success"] is True
    return mgr


def _wait_idle(mgr, timeout: float = 5.0) -> dict:
    deadline = time.monotonic() + timeout
    while time.monotonic() < deadline:
        status = mgr.get_status()
        if status["status"] != "working":
            return status
        time.sleep(0.01)
    raise AssertionError("motor setup worker did not finish")


@pytest.fixture(autouse=True)
def _no_other_sessions(monkeypatch):
    from lerobot.robots.launch_lab import motor_setup

    monkeypatch.setattr(motor_setup, "_other_session_running", lambda: None)


def test_motors_are_set_gripper_first_like_lerobot() -> None:
    mgr = _manager_with(FakeBus())
    status = mgr.get_status()
    assert [m["name"] for m in status["motors"]] == list(reversed(MOTORS))
    assert status["status"] == "ready"
    assert "gripper" in status["message"]


def test_each_step_programs_one_motor_and_finishes_closing_the_port() -> None:
    bus = FakeBus()
    mgr = _manager_with(bus)
    for _ in MOTORS:
        assert mgr.configure_current()["success"] is True
        _wait_idle(mgr)

    status = mgr.get_status()
    assert bus.programmed == list(reversed(MOTORS))
    assert status["status"] == "done"
    assert all(m["state"] == "done" for m in status["motors"])
    assert bus.disconnect_calls == [False]
    assert mgr.configure_current()["success"] is False


def test_a_failed_motor_keeps_progress_and_can_be_retried() -> None:
    bus = FakeBus(fail_on={"wrist_roll": 1})
    mgr = _manager_with(bus)
    mgr.configure_current()  # gripper
    _wait_idle(mgr)
    mgr.configure_current()  # wrist_roll fails
    status = _wait_idle(mgr)

    assert status["status"] == "error"
    assert status["current_index"] == 1
    assert status["motors"][0]["state"] == "done"
    assert status["motors"][1]["state"] == "error"
    assert "wrist_roll" in status["error"]

    mgr.configure_current()  # retry the same motor
    status = _wait_idle(mgr)
    assert status["status"] == "ready"
    assert status["motors"][1]["state"] == "done"
    assert bus.programmed == ["gripper", "wrist_roll"]


def test_start_refuses_while_running_or_without_a_port() -> None:
    from lerobot.robots.launch_lab.motor_setup import MotorSetupRequest

    mgr = _manager_with(FakeBus())
    again = mgr.start(
        MotorSetupRequest(device_type="teleop", port="COM9"),
        build_device=lambda _req: SimpleNamespace(bus=FakeBus()),
    )
    assert again["success"] is False

    mgr.stop()
    assert mgr.get_status()["active"] is False
    blank = mgr.start(MotorSetupRequest(device_type="teleop", port="  "))
    assert blank["success"] is False


def test_start_refuses_while_another_session_holds_the_arm(monkeypatch) -> None:
    from lerobot.robots.launch_lab import motor_setup

    monkeypatch.setattr(motor_setup, "_other_session_running", lambda: "Teleoperation")
    mgr = motor_setup.MotorSetupManager()
    result = mgr.start(
        motor_setup.MotorSetupRequest(device_type="robot", port="COM9"),
        build_device=lambda _req: SimpleNamespace(bus=FakeBus()),
    )
    assert result == {"success": False, "message": "Teleoperation is running. Stop it first."}


def test_endpoints_are_wired(client) -> None:
    status = client.get("/motor-setup-status").json()
    assert status["active"] is False
    assert client.post("/motor-setup/next").json()["success"] is False
    assert client.post("/stop-motor-setup").json()["success"] is True


def test_real_so101_devices_expose_six_motors_without_opening_the_port() -> None:
    from lerobot.robots.launch_lab.motor_setup import MotorSetupRequest, _build_device

    for device_type in ("teleop", "robot"):
        device = _build_device(MotorSetupRequest(device_type=device_type, port="COM_DOES_NOT_EXIST"))
        assert list(device.bus.motors) == MOTORS
        assert device.bus.is_connected is False


class ScanBus(FakeBus):
    """A bus whose motors answer pings only for the IDs in `present`."""

    def __init__(self, present: set[int], wrong_model: set[int] | None = None, open_fails: bool = False) -> None:
        super().__init__()
        for motor in self.motors.values():
            motor.model = "sts3215"
        self.model_number_table = {"sts3215": 777}
        self.default_baudrate = 1_000_000
        self.present = present
        self.wrong_model = wrong_model or set()
        self.open_fails = open_fails
        self.writes: list[str] = []

    def connect(self, handshake: bool = True) -> None:
        if self.open_fails:
            raise ConnectionError("port busy")
        self.is_connected = True

    def set_baudrate(self, baudrate: int) -> None:
        self.baudrate = baudrate

    def ping(self, motor_id: int, num_retry: int = 0) -> int | None:
        if motor_id not in self.present:
            return None
        return 1 if motor_id in self.wrong_model else 777

    def setup_motor(self, name: str) -> None:  # a scan must never program anything
        self.writes.append(name)
        super().setup_motor(name)


def _scan(bus: ScanBus) -> dict:
    from lerobot.robots.launch_lab.motor_setup import MotorSetupManager, MotorSetupRequest

    return MotorSetupManager().scan(
        MotorSetupRequest(device_type="robot", port="COM9"),
        build_device=lambda _req: SimpleNamespace(bus=bus),
    )


def test_scan_reports_an_arm_whose_ids_are_already_set() -> None:
    bus = ScanBus(present={1, 2, 3, 4, 5, 6})
    result = _scan(bus)
    assert result["success"] is True
    assert result["all_found"] is True
    assert [m["name"] for m in result["motors"]] == list(reversed(MOTORS))
    assert all(m["found"] for m in result["motors"])
    assert bus.writes == []
    assert bus.disconnect_calls == [False]


def test_scan_marks_missing_and_wrong_model_motors() -> None:
    result = _scan(ScanBus(present={1, 2, 3, 6}, wrong_model={3}))
    found = {m["name"]: m["found"] for m in result["motors"]}
    assert found == {
        "gripper": True,
        "wrist_roll": False,
        "wrist_flex": False,
        "elbow_flex": False,
        "shoulder_lift": True,
        "shoulder_pan": True,
    }
    assert result["all_found"] is False


def test_scan_explains_a_port_that_will_not_open() -> None:
    result = _scan(ScanBus(present=set(), open_fails=True))
    assert result["success"] is False
    assert "COM9" in result["message"]


def test_setup_skips_motors_a_scan_already_found() -> None:
    from lerobot.robots.launch_lab.motor_setup import MotorSetupManager, MotorSetupRequest

    bus = FakeBus()
    mgr = MotorSetupManager()
    started = mgr.start(
        MotorSetupRequest(device_type="robot", port="COM9", already_set=["gripper", "wrist_flex"]),
        build_device=lambda _req: SimpleNamespace(bus=bus),
    )
    assert started["success"] is True
    status = mgr.get_status()
    assert status["current_index"] == 1  # wrist_roll
    mgr.configure_current()
    status = _wait_idle(mgr)
    assert status["current_index"] == 3  # wrist_flex was skipped
    assert bus.programmed == ["wrist_roll"]


def test_setup_refuses_when_every_motor_is_already_set() -> None:
    from lerobot.robots.launch_lab.motor_setup import MotorSetupManager, MotorSetupRequest

    result = MotorSetupManager().start(
        MotorSetupRequest(device_type="robot", port="COM9", already_set=MOTORS),
        build_device=lambda _req: SimpleNamespace(bus=FakeBus()),
    )
    assert result["success"] is False
