import React, { useCallback, useEffect, useRef, useState } from "react";
import { Hand } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { JOINTS, methodInfo, type DriveMethod, type JointKey } from "@/lib/controlMethods";
import { useHeldVelocity, useWebControl, type ControlMessage, type ControlState, type Joints } from "@/hooks/useWebControl";
import { cn } from "@/lib/utils";
import { HoldButton, RangeBar, SlidersPanel, fmt } from "./jointControls";
import PhonePanel from "./PhonePanel";
import ScriptPanel from "./ScriptPanel";

type Send = (msg: ControlMessage) => void;

// ── keyboard ────────────────────────────────────────────────────────────────

/** Top-row key raises a joint, the key under it lowers it: one column per joint. */
const KEY_MAP: { joint: JointKey; plus: string; minus: string }[] = [
  { joint: "shoulder_pan", plus: "KeyQ", minus: "KeyA" },
  { joint: "shoulder_lift", plus: "KeyW", minus: "KeyS" },
  { joint: "elbow_flex", plus: "KeyE", minus: "KeyD" },
  { joint: "wrist_flex", plus: "KeyR", minus: "KeyF" },
  { joint: "wrist_roll", plus: "KeyT", minus: "KeyG" },
  { joint: "gripper", plus: "KeyY", minus: "KeyH" },
];

/** The letter printed on the key in this computer's layout (QWERTZ, AZERTY…). */
const useKeyLabels = () => {
  const [labels, setLabels] = useState<Record<string, string>>({});
  useEffect(() => {
    const kb = (navigator as Navigator & { keyboard?: { getLayoutMap?: () => Promise<Map<string, string>> } }).keyboard;
    kb?.getLayoutMap?.()
      .then((map) => {
        const out: Record<string, string> = {};
        KEY_MAP.forEach(({ plus, minus }) => {
          [plus, minus].forEach((code) => {
            const ch = map.get(code);
            if (ch) out[code] = ch.toUpperCase();
          });
        });
        setLabels(out);
      })
      .catch(() => {});
  }, []);
  return (code: string) => labels[code] ?? code.replace("Key", "");
};

const isTyping = (el: EventTarget | null) => {
  const t = el as HTMLElement | null;
  return !!t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.tagName === "SELECT" || t.isContentEditable);
};

const KeyboardPanel: React.FC<{ send: Send; state: ControlState | null; stopKey: boolean }> = ({ send, state, stopKey }) => {
  const { update } = useHeldVelocity(send);
  const [pressed, setPressed] = useState<Set<string>>(new Set());
  const pressedRef = useRef<Set<string>>(new Set());
  const keyLabel = useKeyLabels();

  const apply = useCallback(
    (next: Set<string>) => {
      pressedRef.current = next;
      setPressed(new Set(next));
      const joints: Joints = {};
      KEY_MAP.forEach(({ joint, plus, minus }) => {
        const v = (next.has(plus) ? 1 : 0) - (next.has(minus) ? 1 : 0);
        if (v) joints[joint] = v;
      });
      update(joints);
    },
    [update]
  );

  useEffect(() => {
    const known = new Set(KEY_MAP.flatMap((k) => [k.plus, k.minus]));
    const down = (e: KeyboardEvent) => {
      if (isTyping(e.target) || e.metaKey || e.ctrlKey || e.altKey) return;
      if (stopKey && e.code === "Space") {
        e.preventDefault();
        apply(new Set());
        send({ type: "stop" });
        return;
      }
      if (!known.has(e.code)) return;
      e.preventDefault();
      if (e.repeat || pressedRef.current.has(e.code)) return;
      apply(new Set(pressedRef.current).add(e.code));
    };
    const up = (e: KeyboardEvent) => {
      if (!pressedRef.current.has(e.code)) return;
      const next = new Set(pressedRef.current);
      next.delete(e.code);
      apply(next);
    };
    // Switching windows swallows key-up events: let go of everything.
    const release = () => apply(new Set());
    window.addEventListener("keydown", down);
    window.addEventListener("keyup", up);
    window.addEventListener("blur", release);
    document.addEventListener("visibilitychange", release);
    return () => {
      window.removeEventListener("keydown", down);
      window.removeEventListener("keyup", up);
      window.removeEventListener("blur", release);
      document.removeEventListener("visibilitychange", release);
    };
  }, [apply, send, stopKey]);

  const hold = (code: string, on: boolean) => {
    const next = new Set(pressedRef.current);
    if (on) next.add(code);
    else next.delete(code);
    apply(next);
  };

  return (
    <div className="space-y-1">
      <p className="px-1 pb-2 text-sm text-gray-400">
        Hold a key to move one joint. The top key raises it, the key below lowers it. Let go and it stops.
        {stopKey && " Space stops everything."}
      </p>
      {KEY_MAP.map(({ joint, plus, minus }) => {
        const info = JOINTS.find((j) => j.key === joint)!;
        const active = pressed.has(plus) || pressed.has(minus);
        return (
          <div key={joint} className="grid grid-cols-[1fr_auto] items-center gap-3 rounded-2xl px-2 py-1.5">
            <div className="min-w-0">
              <div className="flex items-baseline justify-between gap-2">
                <span className="text-sm font-medium text-white">{info.label}</span>
                <span className="text-xs tabular-nums text-gray-400">{fmt(joint, state?.command[joint])}</span>
              </div>
              <div className="mt-1.5">
                <RangeBar value={state?.command[joint]} range={state?.limits[joint]} active={active} />
              </div>
            </div>
            <div className="flex gap-1.5">
              <HoldButton
                label={keyLabel(minus)}
                ariaLabel={`${info.label} ${joint === "gripper" ? "close" : "down"} (${keyLabel(minus)})`}
                held={pressed.has(minus)}
                onHold={(on) => hold(minus, on)}
              />
              <HoldButton
                label={keyLabel(plus)}
                ariaLabel={`${info.label} ${joint === "gripper" ? "open" : "up"} (${keyLabel(plus)})`}
                held={pressed.has(plus)}
                onHold={(on) => hold(plus, on)}
              />
            </div>
          </div>
        );
      })}
    </div>
  );
};

// ── gamepad ─────────────────────────────────────────────────────────────────

const DEADZONE = 0.15;
const dz = (v: number) => (Math.abs(v) < DEADZONE ? 0 : (v - Math.sign(v) * DEADZONE) / (1 - DEADZONE));

const PAD_MAP: { joint: JointKey; how: string; read: (p: Gamepad) => number }[] = [
  { joint: "shoulder_pan", how: "Left stick, sideways", read: (p) => dz(p.axes[0] ?? 0) },
  { joint: "shoulder_lift", how: "Left stick, up and down", read: (p) => -dz(p.axes[1] ?? 0) },
  { joint: "elbow_flex", how: "Right stick, up and down", read: (p) => -dz(p.axes[3] ?? 0) },
  { joint: "wrist_roll", how: "Right stick, sideways", read: (p) => dz(p.axes[2] ?? 0) },
  {
    joint: "wrist_flex",
    how: "D-pad up and down",
    read: (p) => (p.buttons[12]?.pressed ? 1 : 0) - (p.buttons[13]?.pressed ? 1 : 0),
  },
  {
    joint: "gripper",
    how: "Right trigger opens, left closes",
    read: (p) => dz(p.buttons[7]?.value ?? 0) - dz(p.buttons[6]?.value ?? 0),
  },
];

const GamepadPanel: React.FC<{ send: Send; state: ControlState | null }> = ({ send, state }) => {
  const [pad, setPad] = useState<{ id: string; axes: number[]; values: Joints } | null>(null);
  const [driving, setDriving] = useState(false);
  const drivingRef = useRef(false);
  const latest = useRef<Joints>({});
  drivingRef.current = driving;

  useEffect(() => {
    let raf = 0;
    let lastUi = 0;
    const tick = (t: number) => {
      const p = Array.from(navigator.getGamepads?.() ?? []).find((g): g is Gamepad => !!g && g.connected);
      if (p) {
        const values: Joints = {};
        PAD_MAP.forEach(({ joint, read }) => {
          const v = Math.max(-1, Math.min(1, read(p)));
          if (v) values[joint] = v;
        });
        if (p.buttons[1]?.pressed && drivingRef.current) {
          setDriving(false);
          send({ type: "stop" });
        }
        latest.current = values;
        if (t - lastUi > 50) {
          lastUi = t;
          setPad({ id: p.id, axes: Array.from(p.axes), values });
        }
      } else {
        latest.current = {};
        if (t - lastUi > 500) {
          lastUi = t;
          setPad(null);
        }
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [send]);

  // Stream stick input while driving; stop once when the sticks go back to rest.
  useEffect(() => {
    if (!driving) return;
    let moving = false;
    const id = setInterval(() => {
      const joints = latest.current;
      if (Object.keys(joints).length) {
        moving = true;
        send({ type: "velocity", joints });
      } else if (moving) {
        moving = false;
        send({ type: "stop" });
      }
    }, 50);
    return () => {
      clearInterval(id);
      send({ type: "stop" });
    };
  }, [driving, send]);

  if (!pad) {
    return (
      <div className="rounded-2xl border border-dashed border-white/15 px-4 py-6 text-center">
        <p className="text-sm font-medium text-white">Plug in a gamepad and press any button</p>
        <p className="mt-1 text-sm text-gray-400">Browsers only see a gamepad after a button press.</p>
      </div>
    );
  }

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between gap-3 rounded-2xl bg-white/5 px-3 py-2.5">
        <div className="min-w-0">
          <p className="truncate text-sm font-medium text-white">{pad.id.replace(/\(.*?\)/g, "").trim() || "Gamepad"}</p>
          <p className="text-xs text-gray-400">{driving ? "Driving. B stops." : "Testing. The arm stays still."}</p>
        </div>
        <label className="flex items-center gap-2 text-sm text-gray-300">
          Drive
          <Switch checked={driving} onCheckedChange={setDriving} aria-label="Drive the arm with the gamepad" />
        </label>
      </div>
      {!driving && (
        <p className="px-1 text-sm text-gray-400">
          Move each stick and check the right joint lights up. Then turn on Drive. Speed starts low.
        </p>
      )}
      <div className="space-y-1">
        {PAD_MAP.map(({ joint, how }) => {
          const info = JOINTS.find((j) => j.key === joint)!;
          const v = pad.values[joint] ?? 0;
          return (
            <div key={joint} className="rounded-2xl px-2 py-1.5">
              <div className="flex items-baseline justify-between gap-2">
                <span className="text-sm font-medium text-white">{info.label}</span>
                <span className="text-xs text-gray-400">{how}</span>
              </div>
              <div className="mt-1.5 grid grid-cols-2 gap-1">
                <div className="flex h-1.5 justify-end overflow-hidden rounded-l-full bg-white/10">
                  <div className="h-full rounded-l-full bg-orange-500" style={{ width: `${Math.max(-v, 0) * 100}%` }} />
                </div>
                <div className="h-1.5 overflow-hidden rounded-r-full bg-white/10">
                  <div className="h-full rounded-r-full bg-orange-500" style={{ width: `${Math.max(v, 0) * 100}%` }} />
                </div>
              </div>
              <div className="mt-1 flex justify-end text-[11px] tabular-nums text-gray-500">{fmt(joint, state?.command[joint])}</div>
            </div>
          );
        })}
      </div>
    </div>
  );
};

// ── the deck ────────────────────────────────────────────────────────────────

interface ControlDeckProps {
  method: DriveMethod;
  robotName?: string | null;
  /** Bind Space to stop (off while recording, where Space ends the episode). */
  stopKey?: boolean;
  className?: string;
}

/** Controls for every browser method, with one speed setting and one Stop. */
const ControlDeck: React.FC<ControlDeckProps> = ({ method, robotName, stopKey = true, className }) => {
  const { connected, state, error, send } = useWebControl();
  const info = methodInfo(method);
  const Icon = info.icon;
  const [speed, setSpeed] = useState<number | null>(null);
  const shownSpeed = Math.round((speed ?? state?.speed ?? 0.35) * 100);

  const status = !connected
    ? "Connecting…"
    : !state
      ? "Waiting for the arm to connect…"
      : state.script.running
        ? `Playing pose ${state.script.index + 1} of ${state.script.length}`
        : "Ready. Speed starts low.";

  return (
    <section aria-label={`${info.name} controls`} className={cn("glass flex min-h-0 flex-col rounded-[32px]", className)}>
      <header className="flex items-center gap-3 px-5 pb-3 pt-5">
        <span className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-orange-500/15 text-orange-400">
          <Icon className="h-5 w-5" />
        </span>
        <div className="min-w-0 flex-1">
          <h2 className="font-display text-lg font-semibold leading-tight tracking-tight text-white">{info.name}</h2>
          <p className="flex items-center gap-1.5 text-xs text-gray-400" role="status" aria-live="polite">
            <span className={cn("h-1.5 w-1.5 rounded-full", state ? "bg-orange-500" : "bg-gray-500")} />
            {status}
          </p>
        </div>
      </header>

      <div className="min-h-0 flex-1 overflow-y-auto px-3 pb-2">
        {method === "keyboard" && <KeyboardPanel send={send} state={state} stopKey={stopKey} />}
        {method === "gamepad" && <GamepadPanel send={send} state={state} />}
        {method === "onscreen" && <SlidersPanel send={send} state={state} />}
        {method === "phone" && <PhonePanel state={state} />}
        {method === "script" && <ScriptPanel send={send} state={state} robotName={robotName} />}
        {error && <p className="mx-2 mt-2 rounded-2xl bg-red-500/10 px-3 py-2 text-sm text-red-300">{error}</p>}
      </div>

      <footer className="space-y-3 border-t border-white/10 px-5 pb-5 pt-4">
        <label className="flex items-center gap-3 text-sm text-gray-300">
          <span className="w-12 shrink-0">Speed</span>
          <input
            type="range"
            min={10}
            max={100}
            step={5}
            value={shownSpeed}
            onChange={(e) => {
              const v = Number(e.target.value) / 100;
              setSpeed(v);
              send({ type: "speed", value: v });
            }}
            onPointerUp={() => setSpeed(null)}
            onKeyUp={() => setSpeed(null)}
            aria-label="Speed"
            className="h-6 flex-1 cursor-pointer accent-orange-500"
          />
          <span className="w-10 text-right tabular-nums">{shownSpeed}%</span>
        </label>
        <Button
          type="button"
          onClick={() => send({ type: "stop" })}
          disabled={!state}
          className="h-12 w-full rounded-full bg-red-600 text-base font-semibold text-white hover:bg-red-500"
        >
          <Hand className="mr-2 h-4 w-4" />
          Stop the arm
          {stopKey && method === "keyboard" && <kbd className="ml-2 rounded bg-black/25 px-1.5 py-0.5 text-[11px] font-normal">Space</kbd>}
        </Button>
      </footer>
    </section>
  );
};

export default ControlDeck;
