import React, { useEffect, useState } from "react";
import { ArrowDown, ArrowUp, Pause, Play, Plus, Repeat, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import type { ControlMessage, ControlState, Joints } from "@/hooks/useWebControl";
import { cn } from "@/lib/utils";
import { SlidersPanel } from "./jointControls";

interface Waypoint {
  joints: Joints;
  duration: number;
}

const storageKey = (robot?: string | null) => `launchLab.script.${robot || "default"}`;

const load = (robot?: string | null): Waypoint[] => {
  try {
    const raw = localStorage.getItem(storageKey(robot));
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
};

/** Pose the arm, save the pose, repeat; then play the poses back in order. */
const ScriptPanel: React.FC<{
  send: (msg: ControlMessage) => void;
  state: ControlState | null;
  robotName?: string | null;
}> = ({ send, state, robotName }) => {
  const [poses, setPoses] = useState<Waypoint[]>(() => load(robotName));
  const [loop, setLoop] = useState(false);
  const running = !!state?.script.running;

  useEffect(() => setPoses(load(robotName)), [robotName]);
  useEffect(() => {
    try {
      localStorage.setItem(storageKey(robotName), JSON.stringify(poses));
    } catch {
      /* kept for this visit only */
    }
  }, [poses, robotName]);

  const save = () => state && setPoses((p) => [...p, { joints: { ...state.command }, duration: 2 }]);
  const edit = (i: number, patch: Partial<Waypoint>) => setPoses((p) => p.map((w, j) => (j === i ? { ...w, ...patch } : w)));
  const move = (i: number, by: number) =>
    setPoses((p) => {
      const next = [...p];
      const [w] = next.splice(i, 1);
      next.splice(Math.max(0, Math.min(next.length, i + by)), 0, w);
      return next;
    });

  return (
    <div className="space-y-3">
      <SlidersPanel send={send} state={state} dense />
      <Button
        type="button"
        onClick={save}
        disabled={!state || running}
        variant="outline"
        className="h-10 w-full rounded-full"
      >
        <Plus className="mr-2 h-4 w-4" />
        Save this pose
      </Button>

      {poses.length === 0 ? (
        <p className="px-2 text-sm text-gray-400">Move the arm with the sliders, save a pose, and repeat. Two poses make a move.</p>
      ) : (
        <ol className="space-y-1.5" aria-label="Poses">
          {poses.map((w, i) => {
            const current = running && state?.script.index === i;
            return (
              <li
                key={i}
                className={cn(
                  "grid grid-cols-[auto_1fr_auto] items-center gap-2 rounded-2xl px-3 py-2",
                  current ? "bg-orange-500/15 ring-1 ring-orange-500/60" : "bg-white/5"
                )}
              >
                <span className="font-display text-sm font-semibold tabular-nums text-white">Pose {i + 1}</span>
                <label className="flex items-center gap-1.5 text-xs text-gray-400">
                  in
                  <input
                    type="number"
                    min={0.5}
                    max={30}
                    step={0.5}
                    value={w.duration}
                    disabled={running}
                    onChange={(e) => edit(i, { duration: Math.max(0.5, Number(e.target.value) || 2) })}
                    className="h-8 w-14 rounded-lg border border-white/10 bg-white/5 px-2 text-right text-sm tabular-nums text-white"
                    aria-label={`Seconds to reach pose ${i + 1}`}
                  />
                  s
                </label>
                <div className="flex items-center">
                  <button type="button" onClick={() => move(i, -1)} disabled={running || i === 0} aria-label={`Move pose ${i + 1} earlier`} className="grid h-8 w-8 place-items-center rounded-full text-gray-400 hover:bg-white/10 hover:text-white disabled:opacity-30">
                    <ArrowUp className="h-3.5 w-3.5" />
                  </button>
                  <button type="button" onClick={() => move(i, 1)} disabled={running || i === poses.length - 1} aria-label={`Move pose ${i + 1} later`} className="grid h-8 w-8 place-items-center rounded-full text-gray-400 hover:bg-white/10 hover:text-white disabled:opacity-30">
                    <ArrowDown className="h-3.5 w-3.5" />
                  </button>
                  <button type="button" onClick={() => setPoses((p) => p.filter((_, j) => j !== i))} disabled={running} aria-label={`Delete pose ${i + 1}`} className="grid h-8 w-8 place-items-center rounded-full text-gray-400 hover:bg-white/10 hover:text-red-300 disabled:opacity-30">
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              </li>
            );
          })}
        </ol>
      )}

      <div className="flex items-center gap-2">
        {running ? (
          <Button type="button" onClick={() => send({ type: "stop" })} className="h-11 flex-1 rounded-full bg-white/10 font-semibold text-white hover:bg-white/15">
            <Pause className="mr-2 h-4 w-4" />
            Stop playing
          </Button>
        ) : (
          <Button
            type="button"
            onClick={() => send({ type: "script", waypoints: poses, loop })}
            disabled={!state || poses.length === 0}
            className="h-11 flex-1 rounded-full bg-orange-500 font-semibold text-[#002D5B] hover:bg-orange-400"
          >
            <Play className="mr-2 h-4 w-4" />
            Play {poses.length > 0 ? `${poses.length} pose${poses.length === 1 ? "" : "s"}` : ""}
          </Button>
        )}
        <label className="flex items-center gap-2 rounded-full bg-white/5 px-3 py-2 text-sm text-gray-300">
          <Repeat className="h-4 w-4" />
          <span className="sr-only">Repeat</span>
          <Switch checked={loop} onCheckedChange={setLoop} disabled={running} aria-label="Repeat the poses" />
        </label>
      </div>
    </div>
  );
};

export default ScriptPanel;
