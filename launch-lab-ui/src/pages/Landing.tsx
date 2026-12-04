import React, { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { Check, ChevronRight, Lock, Loader2 } from "lucide-react";
import UrdfViewer from "@/components/UrdfViewer";
import Footer from "@/components/Footer";
import UsageInstructionsModal from "@/components/landing/UsageInstructionsModal";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useApi } from "@/contexts/ApiContext";
import { useRobots, type RobotRecord } from "@/hooks/useRobots";
import { useStartTeleop } from "@/hooks/useStartTeleop";
import { listLocalDatasets, type DatasetItem } from "@/lib/replayApi";
import { listJobs, type JobRecord } from "@/lib/jobsApi";
import { isHostedSpace } from "@/lib/isHostedSpace";
import { cn } from "@/lib/utils";
import { motorIdsVerified } from "@/components/calibration/MotorSetupPanel";
import { driveBlocker, methodInfo, useDriveMethod } from "@/lib/controlMethods";

const ON_SPACE = isHostedSpace();

/** What exists on this computer so far, for the loop panel. */
const useLoopProgress = () => {
  const { baseUrl, fetchWithHeaders } = useApi();
  const [progress, setProgress] = useState<{ datasets: number; models: number } | null>(null);
  useEffect(() => {
    let cancelled = false;
    Promise.all([
      listLocalDatasets(baseUrl, fetchWithHeaders).catch((): DatasetItem[] => []),
      listJobs(baseUrl, fetchWithHeaders, 50).catch((): JobRecord[] => []),
    ]).then(([datasets, jobs]) => {
      if (cancelled) return;
      setProgress({
        datasets: datasets.filter((d) => d.source === "local" || d.source === "both").length,
        models: jobs.filter((j) => j.checkpoint_count > 0 || j.state === "done").length,
      });
    });
    return () => {
      cancelled = true;
    };
  }, [baseUrl, fetchWithHeaders]);
  return progress;
};

type StepState = "done" | "next" | "open" | "locked";

interface LoopStep {
  key: string;
  title: string;
  detail: string;
  state: StepState;
  action: () => void;
  tour?: string;
}

const StepMarker: React.FC<{ index: number; state: StepState }> = ({ index, state }) => (
  <span
    className={cn(
      "relative z-10 grid h-8 w-8 shrink-0 place-items-center rounded-full font-display text-sm font-semibold tabular-nums",
      state === "done" && "bg-sky-400/15 text-sky-300",
      state === "next" && "bg-orange-500 text-[#002D5B] shadow-[0_0_0_5px_rgba(239,134,51,0.16)]",
      state === "open" && "border border-white/15 text-gray-200",
      state === "locked" && "border border-dashed border-white/15 text-gray-500"
    )}
  >
    {state === "done" ? <Check className="h-4 w-4" strokeWidth={2.5} /> : index}
  </span>
);

const armLine = (robot: RobotRecord) => {
  const leader = !!robot.leader_config;
  const follower = !!robot.follower_config;
  if (leader && follower) return "Leader and follower calibrated";
  if (leader) return "Leader calibrated, follower to do";
  if (follower) return "Follower calibrated, leader to do";
  return "Neither arm calibrated yet";
};

const Landing = () => {
  const navigate = useNavigate();
  const [showUsageModal, setShowUsageModal] = useState(ON_SPACE);
  const { selectedName, selectedRecord: robot, createRobot, isLoading } = useRobots();
  const { start: startTeleop, starting } = useStartTeleop();
  const progress = useLoopProgress();
  const [draft, setDraft] = useState("");

  const ready = !!robot?.is_clean;
  const [method] = useDriveMethod();
  const canDrive = !driveBlocker(method, robot);
  const hasData = (progress?.datasets ?? 0) > 0;
  const hasModel = (progress?.models ?? 0) > 0;
  const toSetup = (stage?: "ids") =>
    navigate("/calibration", { state: { robot_name: selectedName, ...(stage ? { stage } : {}) } });

  const nextKey = !robot ? "arm" : !ready ? "calibrate" : !hasData ? "record" : !hasModel ? "train" : "run";
  const state = (key: string, done: boolean, unlocked: boolean): StepState =>
    done ? "done" : key === nextKey ? "next" : unlocked ? "open" : "locked";

  const steps: LoopStep[] = [
    {
      key: "ids",
      title: "Motor IDs",
      detail: "Read from the cable, set only if missing",
      state: robot
        ? ready || (motorIdsVerified(robot.name, "teleop") && motorIdsVerified(robot.name, "robot"))
          ? "done"
          : "open"
        : "locked",
      action: () => toSetup("ids"),
    },
    {
      key: "calibrate",
      title: "Calibrate",
      detail: robot ? armLine(robot) : "Teach the app each joint's range",
      state: state("calibrate", ready, !!robot),
      action: () => toSetup(),
    },
    {
      key: "drive",
      title: "Drive",
      detail: method === "leader" ? "Move the leader, the follower copies it" : `With ${methodInfo(method).name.toLowerCase()}`,
      state: canDrive ? "open" : "locked",
      action: () => robot && canDrive && startTeleop(robot, method),
      tour: "robot-teleop",
    },
    {
      key: "record",
      title: "Record",
      detail: hasData ? `${progress?.datasets} dataset${progress?.datasets === 1 ? "" : "s"} on this computer` : "Show the task 10 to 50 times",
      state: state("record", hasData, canDrive),
      action: () => navigate("/data"),
    },
    {
      key: "train",
      title: "Train",
      detail: hasModel ? "Train again with more episodes" : "Turn your episodes into a policy",
      state: state("train", hasModel, hasData),
      action: () => navigate("/training"),
      tour: "training-entry",
    },
    {
      key: "run",
      title: "Run",
      detail: "Let the arm do the task on its own",
      state: state("run", false, hasModel),
      action: () => navigate("/models"),
    },
  ];

  const hero: Record<string, { title: string; body: string; cta: string; go: () => void }> = {
    calibrate: {
      title: `Set up ${selectedName}`,
      body: "Give every motor its ID, then calibrate the leader and the follower so their joints line up.",
      cta: "Open setup",
      go: () => toSetup(),
    },
    record: {
      title: "Record your first dataset",
      body: "Drive the arm through the task while cameras and joints are captured. Each try is one episode.",
      cta: "Record a dataset",
      go: () => navigate("/data"),
    },
    train: {
      title: "Train a policy",
      body: "ACT learns fast from a few dozen episodes. Train on this computer's GPU and watch it here.",
      cta: "Start training",
      go: () => navigate("/training"),
    },
    run: {
      title: "Run your model",
      body: "Pick a trained checkpoint and let the follower attempt the task on its own.",
      cta: "Open models",
      go: () => navigate("/models"),
    },
  };
  const next = hero[nextKey];

  return (
    <div className="lab-page">
      <main className="mx-auto max-w-7xl px-3 pt-3 sm:px-4">
        <div className="grid gap-3 lg:h-[calc(100dvh-10.5rem)] lg:min-h-[36rem] lg:grid-cols-[minmax(0,1.65fr)_minmax(22rem,1fr)]">
          {/* The arm itself is the hero: what the robot is doing right now. */}
          <section
            aria-label="Digital twin of the arm"
            className="glass relative h-[min(68vh,34rem)] overflow-hidden rounded-[32px] lg:h-auto"
          >
            <div
              aria-hidden
              className="absolute inset-0 bg-[radial-gradient(60%_55%_at_50%_78%,rgba(110,170,220,0.20),transparent_70%)] [.light_&]:bg-[radial-gradient(60%_55%_at_50%_78%,rgba(0,45,91,0.10),transparent_70%)]"
            />
            <UrdfViewer showReadout />
            <div className="pointer-events-none absolute right-5 top-4 max-w-[60%] text-right">
              <div className="truncate font-display text-2xl font-semibold tracking-tight text-white sm:text-3xl">
                {selectedName ?? "SO-101"}
              </div>
              <div className="mt-0.5 text-sm text-gray-400">
                {robot ? armLine(robot) : isLoading ? "Loading arms…" : "No arm chosen"}
              </div>
            </div>
          </section>

          <aside aria-label="Your loop" className="glass flex flex-col rounded-[32px] p-5 lg:overflow-y-auto">
            {!robot ? (
              <div>
                <h2 className="font-display text-2xl font-semibold tracking-tight text-white">Name your arm</h2>
                <p className="mt-2 text-[15px] leading-relaxed text-gray-400">
                  A name holds a leader and follower pair: their ports, calibration and cameras.
                </p>
                <form
                  className="mt-4 flex gap-2"
                  onSubmit={async (e) => {
                    e.preventDefault();
                    const name = draft.trim();
                    if (name && (await createRobot(name))) {
                      navigate("/calibration", { state: { robot_name: name, stage: "ids" } });
                    }
                  }}
                >
                  <Input
                    value={draft}
                    onChange={(e) => setDraft(e.target.value)}
                    placeholder="e.g. desk_arm"
                    aria-label="Arm name"
                    className="h-11 rounded-full"
                  />
                  <Button type="submit" disabled={!draft.trim()} className="h-11 shrink-0 px-5">
                    Add arm
                  </Button>
                </form>
              </div>
            ) : (
              next && (
                <div>
                  <h2 className="font-display text-2xl font-semibold tracking-tight text-white">{next.title}</h2>
                  <p className="mt-2 text-[15px] leading-relaxed text-gray-400">{next.body}</p>
                  <Button onClick={next.go} className="mt-4 h-11 px-6">
                    {next.cta}
                  </Button>
                </div>
              )
            )}

            <ol className="relative mt-7 flex-1 space-y-1">
              <span aria-hidden className="absolute bottom-6 left-[1.5625rem] top-6 w-px bg-white/10" />
              {steps.map((step, i) => {
                const locked = step.state === "locked";
                const busy = step.key === "drive" && starting;
                return (
                  <li key={step.key}>
                    <button
                      type="button"
                      onClick={step.action}
                      disabled={locked || busy}
                      data-tour={step.tour}
                      className={cn(
                        "group flex w-full items-center gap-3.5 rounded-2xl px-2.5 py-2.5 text-left transition-colors",
                        "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                        !locked && "hover:bg-white/5",
                        step.state === "next" && "bg-orange-500/[0.07]"
                      )}
                    >
                      <StepMarker index={i + 1} state={step.state} />
                      <span className="min-w-0 flex-1">
                        <span className={cn("block font-medium", locked ? "text-gray-500" : "text-white")}>
                          {step.title}
                        </span>
                        <span className="block truncate text-sm text-gray-400">{step.detail}</span>
                      </span>
                      {busy ? (
                        <Loader2 className="h-4 w-4 animate-spin text-gray-400" />
                      ) : locked ? (
                        <Lock className="h-3.5 w-3.5 text-gray-600" />
                      ) : (
                        <ChevronRight className="h-4 w-4 text-gray-500 transition-transform group-hover:translate-x-0.5 group-hover:text-white" />
                      )}
                    </button>
                  </li>
                );
              })}
            </ol>
          </aside>
        </div>

        <Footer />
      </main>

      <UsageInstructionsModal open={showUsageModal} onOpenChange={setShowUsageModal} dismissible={!ON_SPACE} />
    </div>
  );
};

export default Landing;
