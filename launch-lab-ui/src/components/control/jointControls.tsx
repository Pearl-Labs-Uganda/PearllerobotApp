import React, { useRef, useState } from "react";
import { cn } from "@/lib/utils";
import { JOINTS, type JointKey } from "@/lib/controlMethods";
import { useHeldVelocity, type ControlMessage, type ControlState } from "@/hooks/useWebControl";

type Send = (msg: ControlMessage) => void;

// ── shared bits ─────────────────────────────────────────────────────────────

export const fmt = (joint: JointKey, v: number | undefined) =>
  v === undefined ? "–" : joint === "gripper" ? `${Math.round(v)}%` : `${Math.round(v)}°`;

/** Where the joint sits in its calibrated range. */
export const RangeBar: React.FC<{ value?: number; range?: [number, number]; active?: boolean }> = ({ value, range, active }) => {
  const pct = value === undefined || !range ? 50 : ((value - range[0]) / (range[1] - range[0])) * 100;
  return (
    <div className="relative h-1.5 w-full overflow-hidden rounded-full bg-white/10">
      <div
        className={cn("absolute top-0 h-full w-2 -translate-x-1/2 rounded-full transition-colors", active ? "bg-orange-500" : "bg-sky-300/80")}
        style={{ left: `${Math.min(Math.max(pct, 2), 98)}%` }}
      />
    </div>
  );
};

/** Press-and-hold button: moves while held, stops on release, works with touch and mouse. */
export const HoldButton: React.FC<{
  label: string;
  ariaLabel: string;
  held: boolean;
  onHold: (down: boolean) => void;
  className?: string;
}> = ({ label, ariaLabel, held, onHold, className }) => (
  <button
    type="button"
    aria-label={ariaLabel}
    aria-pressed={held}
    onPointerDown={(e) => {
      e.preventDefault();
      e.currentTarget.setPointerCapture(e.pointerId);
      onHold(true);
    }}
    onPointerUp={() => onHold(false)}
    onPointerCancel={() => onHold(false)}
    onLostPointerCapture={() => onHold(false)}
    onKeyDown={(e) => {
      if ((e.key === "Enter" || e.key === " ") && !e.repeat) {
        e.preventDefault();
        e.stopPropagation();
        onHold(true);
      }
    }}
    onKeyUp={(e) => {
      if (e.key === "Enter" || e.key === " ") {
        e.stopPropagation();
        onHold(false);
      }
    }}
    className={cn(
      "flex h-11 min-w-11 select-none items-center justify-center rounded-full border border-white/10 bg-white/5 px-3 font-display text-base font-semibold text-white transition-colors [touch-action:none]",
      "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
      held && "border-transparent bg-orange-500 text-[#002D5B]",
      className
    )}
  >
    {label}
  </button>
);

// ── on-screen sliders ───────────────────────────────────────────────────────

export const SlidersPanel: React.FC<{ send: Send; state: ControlState | null; dense?: boolean }> = ({ send, state, dense }) => {
  const { update } = useHeldVelocity(send);
  const [drag, setDrag] = useState<Partial<Record<JointKey, number>>>({});
  const [held, setHeld] = useState<{ joint: JointKey; dir: number } | null>(null);
  const lastSent = useRef(0);

  const target = (joint: JointKey, value: number, force = false) => {
    setDrag((d) => ({ ...d, [joint]: value }));
    const now = performance.now();
    if (force || now - lastSent.current > 40) {
      lastSent.current = now;
      send({ type: "target", joints: { [joint]: value } });
    }
  };

  const jog = (joint: JointKey, dir: number, on: boolean) => {
    setHeld(on ? { joint, dir } : null);
    update(on ? { [joint]: dir } : {});
  };

  return (
    <div className={cn(dense ? "space-y-0.5" : "space-y-1")}>
      {JOINTS.map(({ key, label }) => {
        const range = state?.limits[key];
        const value = drag[key] ?? state?.command[key];
        return (
          <div key={key} className={cn("grid grid-cols-[auto_1fr_auto] items-center gap-2 rounded-2xl px-1", dense ? "py-0.5" : "py-1")}>
            <HoldButton
              label="−"
              ariaLabel={`${label} ${key === "gripper" ? "close" : "down"}`}
              held={held?.joint === key && held.dir === -1}
              onHold={(on) => jog(key, -1, on)}
              className="h-9 min-w-9 px-0 text-lg"
            />
            <div className="min-w-0">
              <div className="flex items-baseline justify-between gap-2">
                <label htmlFor={`slider-${key}`} className="text-sm font-medium text-white">
                  {label}
                </label>
                <span className="text-xs tabular-nums text-gray-400">{fmt(key, value)}</span>
              </div>
              <input
                id={`slider-${key}`}
                type="range"
                min={range?.[0] ?? -100}
                max={range?.[1] ?? 100}
                step={0.5}
                disabled={!state}
                value={value ?? 0}
                onChange={(e) => target(key, Number(e.target.value))}
                onPointerUp={(e) => {
                  target(key, Number((e.target as HTMLInputElement).value), true);
                  setDrag((d) => ({ ...d, [key]: undefined }));
                }}
                onKeyUp={() => setDrag((d) => ({ ...d, [key]: undefined }))}
                className="mt-1 h-6 w-full cursor-pointer accent-orange-500 disabled:cursor-not-allowed disabled:opacity-40"
              />
            </div>
            <HoldButton
              label="+"
              ariaLabel={`${label} ${key === "gripper" ? "open" : "up"}`}
              held={held?.joint === key && held.dir === 1}
              onHold={(on) => jog(key, 1, on)}
              className="h-9 min-w-9 px-0 text-lg"
            />
          </div>
        );
      })}
    </div>
  );
};
