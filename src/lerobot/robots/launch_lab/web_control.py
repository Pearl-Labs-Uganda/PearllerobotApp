"""Control the follower from the browser instead of the leader arm.

Keyboard, gamepad, on-screen sliders, a paired phone and scripted waypoints all feed
one `WebController`, which turns them into the same joint-position actions the leader
arm produces (degrees for the five body joints, 0 to 100 for the gripper). Wrapped in
`WebControlTeleop`, it plugs into LeRobot's `record_loop`, so a dataset recorded this
way stores the same state, action, camera and task fields as one recorded with the
leader arm.

Safety, because the follower moves without a human holding it:
- every command is clamped to the arm's own calibrated range;
- joints move at a capped speed, scaled by a speed setting that starts low;
- held-key and stick input is a dead-man signal: if the browser stops sending it
  (released key, closed tab, lost Wi-Fi) the arm stops within a fraction of a second;
- the follower itself is configured with `max_relative_target`, so even a bad command
  cannot jump the arm.
"""

from __future__ import annotations

import math
import threading
import time
from typing import Any

from lerobot.teleoperators import Teleoperator

JOINTS = ["shoulder_pan", "shoulder_lift", "elbow_flex", "wrist_flex", "wrist_roll", "gripper"]

# Joint speed at 100% (degrees per second; the gripper is in percent of its travel).
MAX_JOINT_SPEED = 60.0
MAX_GRIPPER_SPEED = 80.0
DEFAULT_SPEED = 0.35
# Held keys and sticks must refresh at least this often or the joint stops.
DEADMAN_S = 0.3
# Range used before a calibration is available (never wider than the SO-101 allows).
FALLBACK_LIMITS = {
    "shoulder_pan": (-110.0, 110.0),
    "shoulder_lift": (-100.0, 100.0),
    "elbow_flex": (-97.0, 97.0),
    "wrist_flex": (-95.0, 95.0),
    "wrist_roll": (-157.0, 157.0),
    "gripper": (0.0, 100.0),
}
# Per-step cap handed to the follower (`max_relative_target`).
FOLLOWER_MAX_STEP = 10.0


def limits_from_calibration(
    calibration: dict[str, Any] | None, resolution: int = 4096
) -> dict[str, tuple[float, float]]:
    """Each joint's calibrated range in the follower's own units.

    Mirrors LeRobot's DEGREES normalisation: 0 is the middle of the recorded range.
    A small margin keeps commands off the hard ends.
    """
    limits: dict[str, tuple[float, float]] = {}
    for joint in JOINTS:
        cal = (calibration or {}).get(joint)
        if joint == "gripper" or cal is None:
            limits[joint] = FALLBACK_LIMITS[joint]
            continue
        half = (cal.range_max - cal.range_min) / 2 * 360 / (resolution - 1)
        margin = min(3.0, half * 0.05)
        limits[joint] = (-(half - margin), half - margin)
    return limits


def _ease(t: float) -> float:
    """Cosine ease in and out, 0..1 -> 0..1, so scripted moves start and stop gently."""
    t = min(max(t, 0.0), 1.0)
    return 0.5 - 0.5 * math.cos(math.pi * t)


class WebController:
    """Thread-safe joint command state shared by every browser input method."""

    def __init__(self, start: dict[str, float], limits: dict[str, tuple[float, float]] | None = None):
        self._lock = threading.Lock()
        self.limits = dict(limits or FALLBACK_LIMITS)
        self.command = {j: self._clamp(j, float(start.get(j, 0.0))) for j in JOINTS}
        self.speed = DEFAULT_SPEED
        self._velocity: dict[str, float] = {}
        self._velocity_at = 0.0
        self._target: dict[str, float] = {}
        self._script: list[dict[str, Any]] = []
        self._script_loop = False
        self._script_index = 0
        self._script_t = 0.0
        self._script_from: dict[str, float] = {}
        self._last_step: float | None = None

    # ── inputs ──────────────────────────────────────────────────────────────

    def _clamp(self, joint: str, value: float) -> float:
        lo, hi = self.limits[joint]
        return min(max(value, lo), hi)

    def set_velocity(self, joints: dict[str, float]) -> None:
        """Held keys / stick axes: each value in -1..1 of the current speed."""
        with self._lock:
            self._stop_script()
            self._target = {}
            self._velocity = {j: max(-1.0, min(1.0, float(v))) for j, v in joints.items() if j in JOINTS}
            self._velocity_at = time.monotonic()

    def set_targets(self, joints: dict[str, float]) -> None:
        """Absolute positions (sliders, buttons): the arm travels there at capped speed."""
        with self._lock:
            self._stop_script()
            self._velocity = {}
            for j, v in joints.items():
                if j in JOINTS:
                    self._target[j] = self._clamp(j, float(v))

    def set_speed(self, value: float) -> None:
        with self._lock:
            self.speed = min(max(float(value), 0.05), 1.0)

    def stop(self) -> None:
        """Freeze where the arm is now."""
        with self._lock:
            self._stop_script()
            self._velocity = {}
            self._target = {}

    def run_script(self, waypoints: list[dict[str, Any]], loop: bool = False) -> None:
        """Play poses in order. Each waypoint: {"joints": {...}, "duration": seconds}."""
        steps = []
        for wp in waypoints:
            joints = {j: self._clamp(j, float(v)) for j, v in (wp.get("joints") or {}).items() if j in JOINTS}
            if joints:
                steps.append({"joints": joints, "duration": max(float(wp.get("duration", 2.0)), 0.3)})
        if not steps:
            raise ValueError("The script has no poses.")
        with self._lock:
            self._velocity = {}
            self._target = {}
            self._script = steps
            self._script_loop = loop
            self._script_index = 0
            self._script_t = 0.0
            self._script_from = dict(self.command)

    def _stop_script(self) -> None:
        self._script = []
        self._script_index = 0

    # ── output ──────────────────────────────────────────────────────────────

    def step(self, now: float | None = None) -> dict[str, float]:
        """Advance the command by the time since the last call and return it."""
        now = time.monotonic() if now is None else now
        with self._lock:
            dt = 0.0 if self._last_step is None else min(now - self._last_step, 0.1)
            self._last_step = now
            joint_step = MAX_JOINT_SPEED * self.speed * dt
            grip_step = MAX_GRIPPER_SPEED * self.speed * dt

            def cap(joint: str) -> float:
                return grip_step if joint == "gripper" else joint_step

            if self._script:
                self._advance_script(dt, cap)
            elif self._velocity and now - self._velocity_at <= DEADMAN_S:
                for j, v in self._velocity.items():
                    self.command[j] = self._clamp(j, self.command[j] + v * cap(j))
            elif self._target:
                for j, goal in list(self._target.items()):
                    delta = goal - self.command[j]
                    move = max(-cap(j), min(cap(j), delta))
                    self.command[j] = self._clamp(j, self.command[j] + move)
                    if abs(goal - self.command[j]) < 1e-3:
                        del self._target[j]
            else:
                self._velocity = {}
            return dict(self.command)

    def _advance_script(self, dt: float, cap) -> None:
        step = self._script[self._script_index]
        self._script_t += dt
        frac = _ease(self._script_t / step["duration"])
        for j, goal in step["joints"].items():
            start = self._script_from.get(j, self.command[j])
            wanted = start + (goal - start) * frac
            move = max(-cap(j), min(cap(j), wanted - self.command[j]))
            self.command[j] = self._clamp(j, self.command[j] + move)
        if self._script_t >= step["duration"]:
            arrived = all(abs(goal - self.command[j]) < 0.5 for j, goal in step["joints"].items())
            if not arrived and self._script_t < step["duration"] * 3:
                return  # speed cap still catching up; wait for it
            self._script_index += 1
            self._script_t = 0.0
            self._script_from = dict(self.command)
            if self._script_index >= len(self._script):
                if self._script_loop:
                    self._script_index = 0
                else:
                    self._stop_script()

    def snapshot(self) -> dict[str, Any]:
        with self._lock:
            return {
                "command": dict(self.command),
                "limits": {j: list(v) for j, v in self.limits.items()},
                "speed": self.speed,
                "script": {
                    "running": bool(self._script),
                    "index": self._script_index,
                    "length": len(self._script),
                    "loop": self._script_loop,
                },
            }

    def as_action(self, command: dict[str, float]) -> dict[str, float]:
        return {f"{j}.pos": v for j, v in command.items()}


class WebControlTeleop(Teleoperator):
    """A LeRobot teleoperator whose actions come from a `WebController`."""

    name = "launch_lab_web"
    config_class = None

    def __init__(self, controller: WebController, device_id: str = "web_control"):
        # No calibration file or bus: the follower carries the calibration.
        self.id = device_id
        self.calibration = {}
        self.controller = controller
        self._connected = False

    @property
    def action_features(self) -> dict:
        return {f"{j}.pos": float for j in JOINTS}

    @property
    def feedback_features(self) -> dict:
        return {}

    @property
    def is_connected(self) -> bool:
        return self._connected

    def connect(self, calibrate: bool = True) -> None:
        self._connected = True

    @property
    def is_calibrated(self) -> bool:
        return True

    def calibrate(self) -> None:
        pass

    def configure(self) -> None:
        pass

    def get_action(self) -> dict[str, float]:
        return self.controller.as_action(self.controller.step())

    def send_feedback(self, feedback: dict[str, Any]) -> None:
        pass

    def disconnect(self) -> None:
        self._connected = False


# ── the active session's controller (one arm at a time) ─────────────────────

_active: WebController | None = None
_active_lock = threading.Lock()


def set_active(controller: WebController | None) -> None:
    global _active
    with _active_lock:
        _active = controller


def active() -> WebController | None:
    with _active_lock:
        return _active


def controller_for_robot(robot: Any) -> WebController:
    """Start from where the follower is now, within its calibrated range."""
    obs = robot.get_observation()
    start = {j: float(obs.get(f"{j}.pos", 0.0)) for j in JOINTS}
    return WebController(start, limits_from_calibration(getattr(robot, "calibration", None)))


def apply_message(message: dict[str, Any]) -> dict[str, Any]:
    """Apply one control message from a browser. Returns an error dict or the state."""
    ctrl = active()
    if ctrl is None:
        return {"type": "error", "message": "Nothing to control. Start Drive or a recording first."}
    kind = message.get("type")
    try:
        if kind == "velocity":
            ctrl.set_velocity(message.get("joints") or {})
        elif kind == "target":
            ctrl.set_targets(message.get("joints") or {})
        elif kind == "speed":
            ctrl.set_speed(message.get("value", DEFAULT_SPEED))
        elif kind == "stop":
            ctrl.stop()
        elif kind == "script":
            ctrl.run_script(message.get("waypoints") or [], bool(message.get("loop")))
        elif kind == "ping":
            pass
        else:
            return {"type": "error", "message": f"Unknown control message: {kind}"}
    except (TypeError, ValueError) as exc:
        return {"type": "error", "message": str(exc)}
    return {"type": "state", **ctrl.snapshot()}
