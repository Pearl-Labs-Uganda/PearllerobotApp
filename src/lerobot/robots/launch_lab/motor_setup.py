"""Web-guided motor ID setup for the SO-101 arms (what `lerobot-setup-motors` does).

LeRobot's CLI asks you to plug in one motor at a time and press Enter, then writes
that motor's ID and baud rate. Here every motor is its own step: the UI says which
motor to plug in and calls `configure_current`, which programs just that motor in a
worker thread. A failure (no motor found, two motors on the cable, a loose plug)
keeps every motor already done and lets you retry the same one.

The order is LeRobot's: gripper first, shoulder pan last, so each newly-programmed
motor can stay daisy-chained behind the next one.
"""

from __future__ import annotations

import logging
import threading
from copy import deepcopy
from dataclasses import dataclass, field
from typing import Any, Literal

from pydantic import BaseModel

logger = logging.getLogger(__name__)

MotorState = Literal["pending", "working", "done", "error"]


class MotorSetupRequest(BaseModel):
    # Same vocabulary as calibration: "teleop" is the leader arm, "robot" the follower.
    device_type: Literal["teleop", "robot"]
    port: str
    # Motors a scan found already answering at their IDs; setup skips them.
    already_set: list[str] = []


@dataclass
class MotorSetupStatus:
    active: bool = False
    status: Literal["idle", "ready", "working", "done", "error"] = "idle"
    device_type: str | None = None
    port: str | None = None
    # Motors in setup order, each {"name", "id", "state", "error"}.
    motors: list[dict[str, Any]] = field(default_factory=list)
    current_index: int = 0
    message: str = ""
    error: str | None = None


def _build_device(request: MotorSetupRequest) -> Any:
    """The arm object LeRobot's setup uses. Building it does not open the port."""
    if request.device_type == "teleop":
        from lerobot.teleoperators.so_leader import SO101Leader, SO101LeaderConfig

        return SO101Leader(SO101LeaderConfig(port=request.port, id="motor_setup"))
    from lerobot.robots.so_follower import SO101Follower, SO101FollowerConfig

    return SO101Follower(SO101FollowerConfig(port=request.port, id="motor_setup"))


def _other_session_running() -> str | None:
    """Name the feature holding a serial port, if any; their ports could be this one."""
    from . import record, replay, rollout, teleoperate
    from .calibrate import calibration_manager

    if calibration_manager.get_status().calibration_active:
        return "Calibration"
    if teleoperate.teleoperation_active:
        return "Teleoperation"
    if record.recording_active:
        return "Recording"
    if replay.replay_active:
        return "Replay"
    if rollout.inference_active:
        return "Inference"
    return None


def _next_pending(motors: list[dict[str, Any]], start: int) -> int:
    """Index of the first motor from `start` on that still needs its ID."""
    for i in range(start, len(motors)):
        if motors[i]["state"] != "done":
            return i
    return len(motors)


class MotorSetupManager:
    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._status = MotorSetupStatus()
        self._bus: Any = None
        self._worker: threading.Thread | None = None

    def get_status(self) -> dict[str, Any]:
        with self._lock:
            return deepcopy(self._status.__dict__)

    def start(self, request: MotorSetupRequest, build_device=_build_device) -> dict[str, Any]:
        if not request.port.strip():
            return {"success": False, "message": "Choose the arm's port first."}
        with self._lock:
            if self._status.active:
                return {"success": False, "message": "Motor setup is already running."}
        busy = _other_session_running()
        if busy:
            return {"success": False, "message": f"{busy} is running. Stop it first."}
        try:
            device = build_device(request)
        except Exception as exc:
            logger.exception("Could not prepare motor setup")
            return {"success": False, "message": f"Could not prepare the arm: {exc}"}

        bus = device.bus
        order = list(reversed(list(bus.motors)))
        motors = [
            {
                "name": name,
                "id": bus.motors[name].id,
                "state": "done" if name in request.already_set else "pending",
                "error": None,
            }
            for name in order
        ]
        first = _next_pending(motors, 0)
        if first >= len(motors):
            return {"success": False, "message": "Every motor already has its ID. Nothing to set up."}
        with self._lock:
            self._bus = bus
            self._status = MotorSetupStatus(
                active=True,
                status="ready",
                device_type=request.device_type,
                port=request.port,
                motors=motors,
                current_index=first,
                message=f"Connect only the {order[first]} motor to the controller board.",
            )
        return {"success": True, "message": "Motor setup started"}

    def configure_current(self) -> dict[str, Any]:
        """Program the motor the UI is pointing at, in the background."""
        with self._lock:
            st = self._status
            if not st.active:
                return {"success": False, "message": "Motor setup is not running."}
            if st.status == "working":
                return {"success": False, "message": "Still programming the previous motor."}
            if st.current_index >= len(st.motors):
                return {"success": False, "message": "Every motor is already set."}
            motor = st.motors[st.current_index]
            motor["state"] = "working"
            motor["error"] = None
            st.status = "working"
            st.error = None
            st.message = f"Setting the {motor['name']} motor to ID {motor['id']}…"
            self._worker = threading.Thread(
                target=self._configure_worker, args=(st.current_index,), daemon=True
            )
            self._worker.start()
        return {"success": True, "message": "Programming motor"}

    def _configure_worker(self, index: int) -> None:
        name = self._status.motors[index]["name"]
        try:
            self._bus.setup_motor(name)
        except Exception as exc:  # RuntimeError / ConnectionError mean "wrong or no motor"
            logger.warning("Motor setup failed for %s: %s", name, exc)
            with self._lock:
                st = self._status
                st.motors[index]["state"] = "error"
                st.motors[index]["error"] = str(exc)
                st.status = "error"
                st.error = (
                    f"Couldn't reach the {name} motor. Check that it is the only motor plugged "
                    "into the board and that the board has power, then try again."
                )
                st.message = st.error
            return

        with self._lock:
            st = self._status
            st.motors[index]["state"] = "done"
            st.current_index = _next_pending(st.motors, index + 1)
            if st.current_index >= len(st.motors):
                st.status = "done"
                st.message = "Every motor has its ID. Reconnect the full chain and calibrate the arm."
            else:
                st.status = "ready"
                st.message = f"Connect only the {st.motors[st.current_index]['name']} motor to the board."
        if self._status.status == "done":
            self._close_bus()

    def scan(self, request: MotorSetupRequest, build_device=_build_device) -> dict[str, Any]:
        """Read which motor IDs already answer on the arm's cable. Writes nothing.

        Motors that answer at their target ID with the right model are already set up,
        so an arm whose IDs were set before (here or with `lerobot-setup-motors`) needs
        no setup at all.
        """
        if not request.port.strip():
            return {"success": False, "message": "Choose the arm's port first."}
        with self._lock:
            if self._status.active:
                return {"success": False, "message": "Motor setup is running. Stop it first."}
        busy = _other_session_running()
        if busy:
            return {"success": False, "message": f"{busy} is using the arm. Stop it first."}
        try:
            device = build_device(request)
        except Exception as exc:
            return {"success": False, "message": f"Could not prepare the arm: {exc}"}

        bus = device.bus
        try:
            bus.connect(handshake=False)
        except Exception:
            return {
                "success": False,
                "message": f"Couldn't open {request.port}. Check the USB cable and that this is the arm's port.",
            }
        motors = []
        try:
            if hasattr(bus, "set_baudrate"):
                bus.set_baudrate(bus.default_baudrate)
            for name in reversed(list(bus.motors)):
                motor = bus.motors[name]
                expected = bus.model_number_table.get(motor.model) if hasattr(bus, "model_number_table") else None
                model = bus.ping(motor.id, num_retry=2)
                found = model is not None and (expected is None or model == expected)
                motors.append({"name": name, "id": motor.id, "found": found})
        except Exception as exc:
            logger.warning("Motor scan failed on %s: %s", request.port, exc)
            return {"success": False, "message": f"Couldn't read the motors on {request.port}: {exc}"}
        finally:
            try:
                bus.disconnect(disable_torque=False)
            except Exception as exc:
                logger.warning("Could not close %s after the motor scan: %s", request.port, exc)

        found = sum(m["found"] for m in motors)
        if found == len(motors):
            message = "Every motor already answers at its ID. Nothing to set up."
        elif found == 0:
            message = "No motor answered. Check power and the cable, or set the IDs below."
        else:
            message = f"{found} of {len(motors)} motors answer at their IDs. Set up the rest below."
        return {
            "success": True,
            "port": request.port,
            "device_type": request.device_type,
            "motors": motors,
            "all_found": found == len(motors),
            "message": message,
        }

    def stop(self) -> dict[str, Any]:
        worker = self._worker
        if worker is not None and worker.is_alive():
            worker.join(timeout=10)
        self._close_bus()
        with self._lock:
            self._status = MotorSetupStatus()
        return {"success": True, "message": "Motor setup closed"}

    def _close_bus(self) -> None:
        bus, self._bus = self._bus, None
        if bus is None or not getattr(bus, "is_connected", False):
            return
        try:
            # Torque was never enabled here; skip that step so a motor that stopped
            # answering cannot keep the port open.
            bus.disconnect(disable_torque=False)
        except Exception as exc:
            logger.warning("Could not close the serial port after motor setup: %s", exc)


motor_setup_manager = MotorSetupManager()
