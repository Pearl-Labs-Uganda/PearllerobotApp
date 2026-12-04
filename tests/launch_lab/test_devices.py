from __future__ import annotations

import logging


class _FakeFeetechBus:
    """Mirrors the bundled Feetech bus: disconnect() raises before closing the port
    when the motors stop answering, disconnect(disable_torque=False) just closes it."""

    def __init__(self, motors_answer: bool = True) -> None:
        self.motors_answer = motors_answer
        self.is_connected = True
        self.port_closed = False

    def disconnect(self, disable_torque: bool = True) -> None:
        if disable_torque and not self.motors_answer:
            raise ConnectionError("Failed to write 'Torque_Enable': no status packet")
        self.port_closed = True
        self.is_connected = False


def _connected_bus(motors_answer: bool = False) -> _FakeFeetechBus:
    return _FakeFeetechBus(motors_answer=motors_answer)


def test_safe_disconnect_releases_serial_port_after_disconnect_failure() -> None:
    from lerobot.robots.launch_lab.utils.devices import safe_disconnect_device

    class Camera:
        def __init__(self) -> None:
            self.disconnected = False

        def disconnect(self) -> None:
            self.disconnected = True

    class Device:
        def __init__(self) -> None:
            self.bus = _connected_bus()
            self.cameras = {"cam": Camera()}

        def disconnect(self) -> None:
            raise RuntimeError("camera is not connected")

    device = Device()
    safe_disconnect_device(device, logging.getLogger(__name__))

    assert device.bus.port_closed is True  # released even though disabling the torque failed
    assert device.bus.is_connected is False
    assert device.cameras["cam"].disconnected is True


def test_safe_disconnect_uses_normal_disconnect_when_it_succeeds() -> None:
    from lerobot.robots.launch_lab.utils.devices import safe_disconnect_device

    class Device:
        def __init__(self) -> None:
            self.bus = _connected_bus()
            self.disconnected = False

        def disconnect(self) -> None:
            self.disconnected = True

    device = Device()
    safe_disconnect_device(device, logging.getLogger(__name__))

    assert device.disconnected is True
    assert device.bus.is_connected is True  # the fallback did not run
