import React, { useCallback, useEffect, useRef, useState } from "react";
import { AlertCircle, Check, Loader2, RefreshCw, Square } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useApi } from "@/contexts/ApiContext";
import { useToast } from "@/hooks/use-toast";
import type { MotorFocusState } from "@/lib/urdfViewerHelpers";
import { cn } from "@/lib/utils";

export const MOTOR_LABELS: Record<string, string> = {
  shoulder_pan: "Shoulder pan",
  shoulder_lift: "Shoulder lift",
  elbow_flex: "Elbow",
  wrist_flex: "Wrist flex",
  wrist_roll: "Wrist roll",
  gripper: "Gripper",
};

// LeRobot's order and IDs for both SO-101 arms, shown before a session starts.
const PREVIEW = [
  { name: "gripper", id: 6 },
  { name: "wrist_roll", id: 5 },
  { name: "wrist_flex", id: 4 },
  { name: "elbow_flex", id: 3 },
  { name: "shoulder_lift", id: 2 },
  { name: "shoulder_pan", id: 1 },
];

interface MotorRow {
  name: string;
  id: number;
  state: "pending" | "working" | "done" | "error";
  error: string | null;
}

interface MotorSetupStatus {
  active: boolean;
  status: "idle" | "ready" | "working" | "done" | "error";
  device_type: string | null;
  port: string | null;
  motors: MotorRow[];
  current_index: number;
  message: string;
  error: string | null;
}

interface ScanResult {
  port: string;
  device_type: string;
  motors: { name: string; id: number; found: boolean }[];
  all_found: boolean;
  message: string;
}

const verifiedKey = (robot: string, deviceType: string) => `launchLab.motorIds.${robot}.${deviceType}`;

/** True once this arm's IDs were confirmed (scanned or set) on this computer. */
export const motorIdsVerified = (robot: string | null, deviceType: "teleop" | "robot") => {
  if (!robot) return false;
  try {
    return localStorage.getItem(verifiedKey(robot, deviceType)) === "ok";
  } catch {
    return false;
  }
};

const markVerified = (robot: string | undefined, deviceType: string) => {
  if (!robot) return;
  try {
    localStorage.setItem(verifiedKey(robot, deviceType), "ok");
  } catch {
    // Storage unavailable: the scan simply runs again next time.
  }
};

interface MotorSetupPanelProps {
  robotName?: string;
  deviceType: "teleop" | "robot";
  port: string;
  /** Another session (calibration) holds the arm. */
  blocked?: boolean;
  /** Per-motor state for the 3D twin's X-ray view; null when no session runs. */
  onFocusChange?: (focus: Record<string, MotorFocusState> | null) => void;
  onActiveChange?: (active: boolean) => void;
  onFinished?: () => void;
}

/**
 * Motor ID setup, one motor per step (what `lerobot-setup-motors` does on the command
 * line). Each servo ships as ID 1, so it has to be programmed alone on the cable.
 */
const MotorSetupPanel: React.FC<MotorSetupPanelProps> = ({
  robotName,
  deviceType,
  port,
  blocked = false,
  onFocusChange,
  onActiveChange,
  onFinished,
}) => {
  const { baseUrl, fetchWithHeaders } = useApi();
  const { toast } = useToast();
  const [status, setStatus] = useState<MotorSetupStatus | null>(null);
  const [busy, setBusy] = useState(false);
  const activeRef = useRef(false);
  const armName = deviceType === "teleop" ? "leader" : "follower";
  const [scan, setScan] = useState<ScanResult | null>(null);
  const [scanning, setScanning] = useState(false);
  const [scanError, setScanError] = useState<string | null>(null);

  const runScan = useCallback(async () => {
    if (!port.trim()) return;
    setScanning(true);
    setScanError(null);
    try {
      const res = await fetchWithHeaders(`${baseUrl}/motor-setup/scan`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ device_type: deviceType, port }),
      });
      const data = await res.json();
      if (data.success) {
        setScan(data);
        if (data.all_found) markVerified(robotName, deviceType);
      } else {
        setScan(null);
        setScanError(data.message);
      }
    } catch {
      setScanError("Launch Lab isn't responding. Check that it's still running.");
    } finally {
      setScanning(false);
    }
  }, [baseUrl, fetchWithHeaders, deviceType, port, robotName]);

  const poll = useCallback(async () => {
    try {
      const res = await fetchWithHeaders(`${baseUrl}/motor-setup-status`);
      if (res.ok) setStatus(await res.json());
    } catch {
      // The server being briefly unreachable is shown by the next successful poll.
    }
  }, [baseUrl, fetchWithHeaders]);

  useEffect(() => {
    poll();
  }, [poll]);

  const active = !!status?.active;

  // Read the IDs already on the cable whenever the arm or its port changes, so an
  // arm set up before (here or with lerobot-setup-motors) shows as done right away.
  const scanFor = scan && scan.port === port && scan.device_type === deviceType ? scan : null;
  useEffect(() => {
    setScan(null);
    setScanError(null);
    if (active || blocked || !port.trim()) return;
    const id = setTimeout(runScan, 500);
    return () => clearTimeout(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [port, deviceType, blocked]);

  useEffect(() => {
    activeRef.current = active;
    onActiveChange?.(active);
    if (!active) return;
    const id = setInterval(poll, 400);
    return () => clearInterval(id);
  }, [active, poll, onActiveChange]);

  // Close the port if the user leaves mid-way, as the CLI does on Ctrl+C.
  useEffect(
    () => () => {
      if (activeRef.current) fetchWithHeaders(`${baseUrl}/stop-motor-setup`, { method: "POST" }).catch(() => {});
    },
    [baseUrl, fetchWithHeaders]
  );

  const motors: MotorRow[] = active
    ? status!.motors
    : PREVIEW.map((m) => {
        const found = scanFor?.motors.find((x) => x.name === m.name)?.found;
        return { ...m, state: found ? ("done" as const) : ("pending" as const), error: null };
      });
  const currentIndex = active ? status!.current_index : -1;
  const finished = status?.status === "done";

  const showFocus = active || !!scanFor;
  const focusKey = showFocus ? JSON.stringify(motors.map((m) => m.state)) + currentIndex : "";
  useEffect(() => {
    if (!onFocusChange) return;
    if (!showFocus) {
      onFocusChange(null);
      return;
    }
    const focus: Record<string, MotorFocusState> = {};
    motors.forEach((m, i) => {
      focus[m.name] = m.state === "done" ? "done" : m.state === "error" ? "error" : i === currentIndex ? "current" : "pending";
    });
    onFocusChange(focus);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focusKey, showFocus]);

  useEffect(() => {
    if (status?.status === "done") markVerified(robotName, deviceType);
  }, [status?.status, robotName, deviceType]);

  const call = async (path: string, body?: unknown) => {
    setBusy(true);
    try {
      const res = await fetchWithHeaders(`${baseUrl}${path}`, {
        method: "POST",
        headers: body ? { "Content-Type": "application/json" } : undefined,
        body: body ? JSON.stringify(body) : undefined,
      });
      const data = await res.json();
      if (!data.success) toast({ title: "Motor setup", description: data.message, variant: "destructive" });
      await poll();
      return !!data.success;
    } catch {
      toast({ title: "Launch Lab isn't responding", description: "Check that it's still running.", variant: "destructive" });
      return false;
    } finally {
      setBusy(false);
    }
  };

  const current = active && currentIndex < motors.length ? motors[currentIndex] : null;
  const working = status?.status === "working";

  return (
    <div className="space-y-5">
      {!active && (
        <div className="flex items-start justify-between gap-3">
          <p className="text-[15px] leading-relaxed text-gray-400" aria-live="polite">
            {scanning
              ? `Reading the motor IDs on ${port}…`
              : scanFor
                ? scanFor.message
                : scanError
                  ? scanError
                  : port
                    ? "Launch Lab reads the IDs already on the cable. New servos all answer to ID 1 and need setting, one at a time, gripper first."
                    : "Choose the port and Launch Lab reads the IDs already on the cable. New servos all answer to ID 1 and need setting, one at a time."}
          </p>
          {port && !scanning && !blocked && (
            <Button variant="ghost" size="sm" onClick={runScan} className="shrink-0 rounded-full text-gray-400 hover:text-white">
              <RefreshCw className="mr-1.5 h-3.5 w-3.5" />
              Check
            </Button>
          )}
          {scanning && <Loader2 className="mt-1 h-4 w-4 shrink-0 animate-spin text-orange-400" />}
        </div>
      )}

      <ol className="space-y-1" aria-label={`Motors on the ${armName} arm`}>
        {motors.map((m, i) => {
          const isCurrent = i === currentIndex && !finished;
          return (
            <li
              key={m.name}
              aria-current={isCurrent ? "step" : undefined}
              className={cn(
                "flex items-center gap-3 rounded-2xl px-3 py-2.5 transition-colors",
                isCurrent && "bg-orange-500/10 ring-1 ring-orange-500/40",
                m.state === "error" && "bg-red-500/10 ring-1 ring-red-500/40"
              )}
            >
              <span
                className={cn(
                  "grid h-8 w-8 shrink-0 place-items-center rounded-full font-display text-sm font-semibold tabular-nums",
                  m.state === "done" ? "bg-sky-400/15 text-sky-300" : isCurrent ? "bg-orange-500 text-[#002D5B]" : "border border-white/15 text-gray-400"
                )}
                aria-label={`ID ${m.id}`}
              >
                {m.state === "done" ? <Check className="h-4 w-4" strokeWidth={2.5} /> : m.id}
              </span>
              <span className="min-w-0 flex-1">
                <span className={cn("block font-medium", m.state === "pending" && !isCurrent ? "text-gray-300" : "text-white")}>
                  {MOTOR_LABELS[m.name] ?? m.name}
                </span>
                <span className="block text-sm text-gray-400">
                  {m.state === "done"
                    ? active
                      ? `Set to ID ${m.id}`
                      : `Answers at ID ${m.id}`
                    : m.state === "working"
                      ? "Writing ID and baud rate…"
                      : m.state === "error"
                        ? "Not found on the cable"
                        : isCurrent
                          ? "Plug in this motor only"
                          : scanFor
                            ? `Not answering, needs ID ${m.id}`
                            : `Becomes ID ${m.id}`}
                </span>
              </span>
              {m.state === "working" && <Loader2 className="h-4 w-4 animate-spin text-orange-400" />}
              {m.state === "error" && <AlertCircle className="h-4 w-4 text-red-400" />}
            </li>
          );
        })}
      </ol>

      {status?.status === "error" && status.error && (
        <p role="alert" className="rounded-2xl bg-red-500/10 px-4 py-3 text-sm leading-relaxed text-red-200">
          {status.error}
        </p>
      )}

      {finished ? (
        <div className="space-y-3">
          <p className="text-[15px] leading-relaxed text-gray-300">
            Every motor on the {armName} arm has its ID. Daisy-chain all six back together, then calibrate.
          </p>
          <div className="flex gap-2">
            <Button
              className="h-11 flex-1"
              onClick={async () => {
                await call("/stop-motor-setup");
                onFinished?.();
              }}
            >
              Calibrate the {armName}
            </Button>
          </div>
        </div>
      ) : active && current ? (
        <div className="flex gap-2">
          <Button className="h-11 flex-1" disabled={busy || working} onClick={() => call("/motor-setup/next")}>
            {working ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : null}
            {working
              ? `Setting ${MOTOR_LABELS[current.name]}…`
              : status?.status === "error"
                ? `Try ${MOTOR_LABELS[current.name]} again`
                : `Set ${MOTOR_LABELS[current.name]} to ID ${current.id}`}
          </Button>
          <Button variant="outline" className="h-11" disabled={busy || working} onClick={() => call("/stop-motor-setup")}>
            <Square className="mr-1.5 h-3.5 w-3.5" />
            Stop
          </Button>
        </div>
      ) : scanFor?.all_found ? (
        <Button className="h-11 w-full" onClick={() => onFinished?.()}>
          Calibrate the {armName}
        </Button>
      ) : (
        <Button
          className="h-11 w-full"
          disabled={busy || blocked || !port || scanning}
          onClick={() =>
            call("/start-motor-setup", {
              device_type: deviceType,
              port,
              already_set: scanFor?.motors.filter((m) => m.found).map((m) => m.name) ?? [],
            })
          }
        >
          {busy ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : null}
          {(() => {
            const missing = scanFor ? scanFor.motors.filter((m) => !m.found) : [];
            if (missing.length > 0 && missing.length < 6) {
              return `Set the ${missing.length} missing motor${missing.length === 1 ? "" : "s"}`;
            }
            return "Start with the gripper";
          })()}
        </Button>
      )}
      {!active && !port && <p className="text-sm text-gray-400">Choose the {armName} arm's port above first.</p>}
    </div>
  );
};

export default MotorSetupPanel;
