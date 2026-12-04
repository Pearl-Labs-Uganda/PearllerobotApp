"""Run `lerobot-rollout --strategy.type=dagger` with Launch Lab's buttons as its controls.

LeRobot's human-in-the-loop (DAgger) mode listens to system-wide key presses
(space, tab, enter, esc). Launch Lab runs it as a subprocess, so instead of the
keyboard it reads one command per line on stdin, written by the server when you
press Pause, Take over, Hand back or Stop on the Run screen:

    pause_resume   policy <-> paused
    correction     paused <-> you correct with the leader arm (recorded)
    upload         push the corrections dataset now
    stop           end the session

Every phase change is printed as `LAUNCH_LAB_PHASE <phase>` so the server can show it.
"""

from __future__ import annotations

import logging
import sys
import threading

from lerobot.rollout.strategies import dagger

PHASE_MARKER = "LAUNCH_LAB_PHASE"
COMMANDS = {"pause_resume", "correction", "upload", "stop"}

logger = logging.getLogger(__name__)


class StdinControls:
    """Stands in for the pynput listener the DAgger strategy normally starts."""

    def __init__(self, events: dagger.DAggerEvents, stream=None) -> None:
        self.events = events
        self.stream = stream if stream is not None else sys.stdin
        self._stopped = threading.Event()
        self._thread = threading.Thread(target=self._read, name="launch-lab-hil-controls", daemon=True)

    def start(self) -> StdinControls:
        self._thread.start()
        return self

    def handle(self, line: str) -> None:
        command = line.strip()
        if command not in COMMANDS:
            return  # the blank line that answers the calibration prompt, or noise
        if command == "stop":
            self.events.stop_recording.set()
        elif command == "upload":
            self.events.upload_requested.set()
        else:
            self.events.request_transition(command)

    def _read(self) -> None:
        for line in self.stream:
            if self._stopped.is_set():
                break
            self.handle(line)

    def stop(self) -> None:
        self._stopped.set()


def _print_phase(phase: dagger.DAggerPhase) -> None:
    print(f"{PHASE_MARKER} {phase.value}", flush=True)


def install() -> None:
    """Swap the keyboard listener for stdin commands and report phase changes."""

    def init_controls(events: dagger.DAggerEvents, _cfg) -> StdinControls:
        _print_phase(events.phase)
        return StdinControls(events).start()

    original_consume = dagger.DAggerEvents.consume_transition

    def consume_transition(self):
        result = original_consume(self)
        if result is not None:
            _print_phase(result[1])
        return result

    dagger._init_dagger_keyboard = init_controls
    dagger.DAggerEvents.consume_transition = consume_transition


def main() -> None:
    install()
    from lerobot.scripts.lerobot_rollout import main as rollout_main

    rollout_main()


if __name__ == "__main__":
    main()
