import React, { useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { Bot, Hand, Loader2, Pause, Play, Square } from "lucide-react";
import { Button } from "@/components/ui/button";
import PageHeader from "@/components/shell/PageHeader";
import { useApi } from "@/contexts/ApiContext";
import { useToast } from "@/hooks/use-toast";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import {
  HilCommand,
  HilPhase,
  InferenceStatus,
  getInferenceStatus,
  sendHilCommand,
  stopInference,
} from "@/lib/inferenceApi";
import { cn } from "@/lib/utils";

const PHASE_COPY: Record<HilPhase, { label: string; detail: string }> = {
  autonomous: { label: "The model is driving", detail: "Pause it the moment it goes wrong." },
  paused: {
    label: "Paused",
    detail: "Line the leader arm up with the follower, then take over. The follower moves to the leader when you do.",
  },
  correcting: { label: "You're driving", detail: "Show the right move with the leader arm. This part is recorded." },
};

/** Pause, take over with the leader arm, hand back: LeRobot's DAgger loop as three buttons. */
const CorrectionControls: React.FC<{ phase: HilPhase | null | undefined; onCommand: (c: HilCommand) => void; busy: boolean }> = ({
  phase,
  onCommand,
  busy,
}) => {
  const current = phase ?? "autonomous";
  const copy = PHASE_COPY[current];
  return (
    <div className="mb-6 rounded-3xl bg-white/5 p-4">
      <div className="flex items-center gap-3">
        <span
          className={cn(
            "grid h-10 w-10 shrink-0 place-items-center rounded-full",
            current === "correcting" ? "bg-orange-500 text-[#002D5B]" : current === "paused" ? "bg-sky-300/20 text-sky-200" : "bg-white/10 text-gray-200"
          )}
        >
          {current === "correcting" ? <Hand className="h-5 w-5" /> : current === "paused" ? <Pause className="h-5 w-5" /> : <Bot className="h-5 w-5" />}
        </span>
        <div className="min-w-0" role="status" aria-live="polite">
          <p className="font-display text-base font-semibold text-white">{copy.label}</p>
          <p className="text-sm text-gray-400">{copy.detail}</p>
        </div>
      </div>
      <div className="mt-4 flex gap-2">
        {current === "autonomous" && (
          <Button onClick={() => onCommand("pause_resume")} disabled={busy} className="h-12 flex-1 rounded-full bg-orange-500 font-semibold text-[#002D5B] hover:bg-orange-400">
            <Pause className="mr-2 h-4 w-4" />
            Pause the model
          </Button>
        )}
        {current === "paused" && (
          <>
            <Button onClick={() => onCommand("correction")} disabled={busy} className="h-12 flex-1 rounded-full bg-orange-500 font-semibold text-[#002D5B] hover:bg-orange-400">
              <Hand className="mr-2 h-4 w-4" />
              Take over
            </Button>
            <Button onClick={() => onCommand("pause_resume")} disabled={busy} variant="outline" className="h-12 flex-1 rounded-full">
              <Play className="mr-2 h-4 w-4" />
              Resume the model
            </Button>
          </>
        )}
        {current === "correcting" && (
          <Button onClick={() => onCommand("correction")} disabled={busy} className="h-12 flex-1 rounded-full bg-white/10 font-semibold text-white hover:bg-white/15">
            <Pause className="mr-2 h-4 w-4" />
            Done correcting
          </Button>
        )}
      </div>
    </div>
  );
};

const POLL_MS = 1000;

function formatTime(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds));
  const mins = Math.floor(s / 60);
  const secs = s % 60;
  return `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
}

const Inference: React.FC = () => {
  const navigate = useNavigate();
  const { baseUrl, fetchWithHeaders } = useApi();
  const { toast } = useToast();
  const [status, setStatus] = useState<InferenceStatus | null>(null);
  const [showStopConfirm, setShowStopConfirm] = useState(false);
  const [hilBusy, setHilBusy] = useState(false);
  const [stopping, setStopping] = useState(false);
  const navigatedAwayRef = useRef(false);
  // Independent flag: we may request a stop (safety net) before the run
  // is actually inactive. We must not flip navigatedAwayRef yet — that
  // would block the natural completion path on the next tick.
  const stopRequestedRef = useRef(false);

  useEffect(() => {
    let cancelled = false;
    const stopIfHung = async () => {
      try {
        await stopInference(baseUrl, fetchWithHeaders);
      } catch {
        // The next status poll will surface the failure if it persists.
      }
    };
    const tick = async () => {
      try {
        const next = await getInferenceStatus(baseUrl, fetchWithHeaders);
        if (cancelled) return;
        setStatus(next);
        // Auto-bounce home once the run is done.
        if (!next.inference_active && !navigatedAwayRef.current) {
          navigatedAwayRef.current = true;
          if (next.exited) {
            toast({
              title: next.hil ? "Correction session ended" : "Inference finished",
              description:
                next.exit_code === 0
                  ? next.hil && next.corrections_repo_id
                    ? `Corrections saved to ${next.corrections_repo_id}.`
                    : "Run completed."
                  : `Exit code ${next.exit_code}. See ${next.log_path}.`,
              variant: next.exit_code === 0 ? "default" : "destructive",
            });
          }
          navigate(next.hil ? "/data" : "/");
          return;
        }
        // Safety net: only fire after the rollout *main loop* has actually
        // started (lerobot honours --duration there). Setup time — policy
        // load, snapshot_download, bus connect, camera connect — can take
        // 10–30s and must NOT count against the user's configured duration.
        if (
          next.inference_active &&
          next.rollout_started_at != null &&
          next.duration_s != null &&
          next.duration_s > 0 &&
          next.rollout_elapsed_s > next.duration_s + 10 &&
          !stopRequestedRef.current
        ) {
          stopRequestedRef.current = true;
          toast({
            title: "Inference seems hung",
            description: `Rollout past duration by ${Math.round(
              next.rollout_elapsed_s - next.duration_s,
            )}s. Stopping.`,
            variant: "destructive",
          });
          stopIfHung();
        }
      } catch (e) {
        if (!cancelled) {
          toast({
            title: "Lost connection to backend",
            description: e instanceof Error ? e.message : String(e),
            variant: "destructive",
          });
        }
      }
    };
    tick();
    const id = setInterval(tick, POLL_MS);
    return () => {
      cancelled = true;
      clearInterval(id);
    };
  }, [baseUrl, fetchWithHeaders, navigate, toast]);

  const handleHil = async (command: HilCommand) => {
    setHilBusy(true);
    try {
      await sendHilCommand(baseUrl, fetchWithHeaders, command);
      // The phase updates on the next status poll; keep the buttons off until then.
      await new Promise((r) => setTimeout(r, 600));
    } catch (e) {
      toast({ title: "The session didn't take that", description: e instanceof Error ? e.message : String(e), variant: "destructive" });
    } finally {
      setHilBusy(false);
    }
  };

  const handleStop = async () => {
    setShowStopConfirm(false);
    setStopping(true);
    try {
      await stopInference(baseUrl, fetchWithHeaders);
      // Status poll will catch the inactive state and navigate home.
    } catch (e) {
      toast({
        title: "Stop failed",
        description: e instanceof Error ? e.message : String(e),
        variant: "destructive",
      });
      setStopping(false);
    }
  };

  if (!status) {
    return (
      <div className="lab-page text-white flex items-center justify-center">
        <Loader2 className="w-6 h-6 animate-spin mr-3" /> Connecting to inference…
      </div>
    );
  }

  const setupElapsed = status.elapsed_s ?? 0;
  const rolloutElapsed = status.rollout_elapsed_s ?? 0;
  const duration = status.duration_s ?? 0;
  const isSettingUp = status.inference_active && status.rollout_started_at == null;
  const isRunning = status.inference_active && status.rollout_started_at != null;
  // When setting up: progress is uncertain — show a soft pulsing bar.
  // When rolling out: progress is rolloutElapsed / duration.
  const pct =
    isRunning && duration > 0
      ? Math.min(100, (rolloutElapsed / duration) * 100)
      : 0;
  const pillLabel = isSettingUp
    ? "SETTING UP"
    : isRunning
    ? "RUNNING"
    : "FINISHED";
  const timerSeconds = isRunning ? rolloutElapsed : setupElapsed;

  return (
    <div className="lab-page flex flex-col px-4 pb-8">
      <PageHeader
        className="mx-auto w-full max-w-xl"
        title={status.hil ? "Running and correcting" : "Running your model"}
        subtitle={
          status.hil
            ? "The model drives; you step in with the leader arm when it goes wrong. Keep a hand near the arm."
            : "The follower is acting on its own. Keep a hand near the arm and stop it if it heads somewhere unsafe."
        }
      />

      <div className="flex-1 flex items-center justify-center">
        <div className="glass w-full max-w-xl rounded-[32px] p-8">
          <div className="text-center mb-6">
            <div
              className={`inline-flex items-center gap-2 px-3 py-1 rounded-full text-xs font-bold tracking-widest ${
                isSettingUp
                  ? "bg-amber-500/15 text-amber-300"
                  : "bg-green-500/15 text-green-300"
              }`}
            >
              <span
                className={`w-2 h-2 rounded-full ${
                  isSettingUp ? "bg-amber-500" : "bg-green-500"
                } animate-pulse`}
              />
              {pillLabel}
            </div>
          </div>

          <div className="text-center mb-4">
            <div
              className={`text-7xl font-mono font-bold leading-none ${
                isSettingUp ? "text-amber-400" : "text-green-400"
              }`}
            >
              {formatTime(timerSeconds)}
            </div>
            <div className="text-sm text-gray-500 mt-2">
              {isSettingUp
                ? "Loading policy & connecting hardware…"
                : `/ ${formatTime(duration)}`}
            </div>
          </div>

          <div className="w-full bg-gray-800 rounded-full h-1.5 mb-8">
            <div
              className={`h-1.5 rounded-full transition-all duration-500 ${
                isSettingUp
                  ? "bg-amber-500/40 animate-pulse w-full"
                  : "bg-green-500"
              }`}
              style={isSettingUp ? undefined : { width: `${pct}%` }}
            />
          </div>

          {status.hil && isRunning && <CorrectionControls phase={status.hil_phase} onCommand={handleHil} busy={hilBusy || stopping} />}

          <div className="text-xs text-slate-500 break-all mb-6">
            policy: {status.policy_ref ?? "(unknown)"}
            {status.hil && status.corrections_repo_id && <> · corrections: {status.corrections_repo_id}</>}
          </div>

          <Button
            onClick={() => setShowStopConfirm(true)}
            disabled={!status.inference_active || stopping}
            className="w-full bg-red-500 hover:bg-red-600 text-white font-semibold py-6 text-lg disabled:opacity-50"
          >
            {stopping ? <Loader2 className="w-5 h-5 mr-2 animate-spin" /> : <Square className="w-5 h-5 mr-2" />}
            {stopping ? (status.hil ? "Saving corrections…" : "Stopping…") : "Stop"}
          </Button>
        </div>
      </div>

      <AlertDialog open={showStopConfirm} onOpenChange={setShowStopConfirm}>
        <AlertDialogContent className="bg-gray-900 border-gray-700 text-white">
          <AlertDialogHeader>
            <AlertDialogTitle>Stop inference?</AlertDialogTitle>
            <AlertDialogDescription className="text-gray-400">
              {status.hil
                ? "The corrections you made are saved first, which takes a few seconds. Then the arm stops."
                : "The follower will hold its current pose. You can launch another run from the job tile."}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel className="bg-gray-800 border-gray-700 text-white hover:bg-gray-700">
              Keep running
            </AlertDialogCancel>
            <AlertDialogAction
              onClick={handleStop}
              className="bg-red-500 hover:bg-red-600 text-white"
            >
              Stop
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
};

export default Inference;
