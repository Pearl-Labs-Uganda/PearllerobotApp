import { useState, useEffect, useRef, useCallback } from "react";
import { useLocation } from "react-router-dom";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Switch } from "@/components/ui/switch";
import {
  CheckCircle,
  AlertCircle,
  Play,
  Square,
  Circle,
  ShieldQuestion,
  ChevronRight,
} from "lucide-react";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible";
import { useToast } from "@/hooks/use-toast";
import PageHeader from "@/components/shell/PageHeader";
import UrdfViewer from "@/components/UrdfViewer";
import MotorSetupPanel, { MOTOR_LABELS, motorIdsVerified } from "@/components/calibration/MotorSetupPanel";
import { useRobots } from "@/hooks/useRobots";
import type { MotorFocusState } from "@/lib/urdfViewerHelpers";
import PortDetectionButton from "@/components/ui/PortDetectionButton";
import PortDetectionModal from "@/components/ui/PortDetectionModal";
import { useApi } from "@/contexts/ApiContext";
import { isMotorRangeComplete } from "@/lib/calibrationTargets";
import CameraConfiguration from "@/components/recording/CameraConfiguration";
import { CameraConfig, loadCameraConfigs, cameraConfigurationError } from "@/lib/cameraConfig";

const DISCONTINUITY_ERROR_PREFIX = "Motor discontinuity detected";

interface CalibrationStatus {
  calibration_active: boolean;
  status: string; // "idle", "connecting", "recording", "completed", "error", "stopping"
  device_type: string | null;
  error: string | null;
  message: string;
  step: number;
  total_steps: number;
  current_positions: Record<string, number> | null;
  recorded_ranges: Record<
    string,
    { min: number; max: number; current: number }
  > | null;
}

interface CalibrationRequest {
  device_type: string; // "robot" or "teleop"
  port: string;
  config_file: string;
  robot_name: string | null;
}

interface RobotRecord {
  name: string;
  leader_port: string;
  follower_port: string;
  leader_config: string;
  follower_config: string;
  cameras: CameraConfig[];
  is_clean: boolean;
}

const Calibration = () => {
  const location = useLocation();
  const navState = location.state as { robot_name?: string; stage?: "ids" | "calibrate" } | null;
  const { selectedName } = useRobots();
  // Opened from the dock or a link without state: set up the arm chosen in the top bar.
  const robotName = navState?.robot_name ?? selectedName ?? null;
  const [stage, setStage] = useState<"ids" | "calibrate">(navState?.stage ?? "calibrate");
  const [motorFocus, setMotorFocus] = useState<Record<string, MotorFocusState> | null>(null);
  const [motorSetupActive, setMotorSetupActive] = useState(false);
  const [showDemo, setShowDemo] = useState(false);
  const { toast } = useToast();
  const { baseUrl, fetchWithHeaders } = useApi();

  const consoleRef = useRef<HTMLDivElement>(null);
  const demoVideoRef = useRef<HTMLDivElement>(null);

  const [deviceType, setDeviceType] = useState<string>("teleop");
  const [port, setPort] = useState<string>("");
  const [robot, setRobot] = useState<RobotRecord | null>(null);
  const [cameras, setCameras] = useState<CameraConfig[]>([]);
  // Off by default so merely opening the calibration page never grabs a camera.
  // The user explicitly starts a scan, which is when cameras are turned on,
  // enumerated, and the browser permission prompt is requested.
  const [camerasActive, setCamerasActive] = useState(false);
  const cameraSaveTimerRef = useRef<NodeJS.Timeout | null>(null);

  const fetchRobot = useCallback(async (): Promise<RobotRecord | null> => {
    if (!robotName) return null;
    try {
      const res = await fetchWithHeaders(
        `${baseUrl}/robots/${encodeURIComponent(robotName)}`
      );
      if (!res.ok) return null;
      const data = await res.json();
      const r = (data.robot as RobotRecord | null) ?? null;
      setRobot(r);
      return r;
    } catch (e) {
      console.error("Failed to load robot record:", e);
      return null;
    }
  }, [robotName, baseUrl, fetchWithHeaders]);

  // Initial fetch + form prefill on arrival.
  useEffect(() => {
    if (!robotName) return;
    let cancelled = false;
    (async () => {
      const r = await fetchRobot();
      if (!r || cancelled) return;
      // Default to the first incomplete side in the checklist (leader, then follower).
      const defaultDevice = !r.leader_config
        ? "teleop"
        : !r.follower_config
        ? "robot"
        : "teleop";
      setDeviceType(defaultDevice);
      setPort(
        defaultDevice === "teleop"
          ? r.leader_port || ""
          : r.follower_port || ""
      );
      // A brand-new arm starts at motor IDs; one with any calibration starts at Calibrate.
      if (
        !navState?.stage &&
        !r.leader_config &&
        !r.follower_config &&
        !(motorIdsVerified(r.name, "teleop") && motorIdsVerified(r.name, "robot"))
      ) {
        setStage("ids");
      }
      const loaded = loadCameraConfigs(r.cameras ?? []);
      setCameras(loaded);
      const cameraError = cameraConfigurationError(loaded);
      if (cameraError) toast({ title: "Invalid camera rotation", description: cameraError, variant: "destructive" });
    })();
    return () => {
      cancelled = true;
    };
  }, [robotName, fetchRobot, toast]);

  // Persist camera changes back to the robot record (debounced).
  const handleCamerasChange = (next: CameraConfig[]) => {
    const normalized = loadCameraConfigs(next);
    setCameras(normalized);
    if (!robotName || cameraConfigurationError(normalized)) return;
    if (cameraSaveTimerRef.current) {
      clearTimeout(cameraSaveTimerRef.current);
    }
    cameraSaveTimerRef.current = setTimeout(async () => {
      try {
        await fetchWithHeaders(
          `${baseUrl}/robots/${encodeURIComponent(robotName)}`,
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ cameras: normalized }),
          }
        );
      } catch (e) {
        console.error("Failed to save cameras to robot record:", e);
      }
    }, 500);
  };

  useEffect(() => {
    return () => {
      if (cameraSaveTimerRef.current) {
        clearTimeout(cameraSaveTimerRef.current);
      }
    };
  }, []);

  const [showPortDetection, setShowPortDetection] = useState(false);
  const [detectionRobotType, setDetectionRobotType] = useState<
    "leader" | "follower"
  >("leader");

  const [calibrationStatus, setCalibrationStatus] = useState<CalibrationStatus>(
    {
      calibration_active: false,
      status: "idle",
      device_type: null,
      error: null,
      message: "",
      step: 0,
      total_steps: 1,
      current_positions: null,
      recorded_ranges: null,
    }
  );
  const [isPolling, setIsPolling] = useState(false);

  // Mirror calibration_active into a ref so the unmount cleanup below can read
  // the latest value without re-firing on every status change.
  const calibrationActiveRef = useRef(false);
  useEffect(() => {
    calibrationActiveRef.current = calibrationStatus.calibration_active;
  }, [calibrationStatus.calibration_active]);

  // If the user leaves this page (back arrow, browser back, programmatic nav)
  // while calibration is running, the backend singleton stays active and the
  // next Start request fails with "Calibration already active". Stop it on
  // unmount as a catch-all.
  useEffect(() => {
    return () => {
      if (calibrationActiveRef.current) {
        fetchWithHeaders(`${baseUrl}/stop-calibration`, { method: "POST" }).catch(
          (e) => console.error("Failed to stop calibration on unmount:", e)
        );
      }
    };
  }, [baseUrl, fetchWithHeaders]);

  const pollStatus = async () => {
    try {
      const response = await fetchWithHeaders(`${baseUrl}/calibration-status`);
      if (response.ok) {
        const status = await response.json();
        setCalibrationStatus(status);

        if (
          !status.calibration_active &&
          (status.status === "completed" ||
            status.status === "error" ||
            status.status === "idle")
        ) {
          setIsPolling(false);
        }
      }
    } catch (error) {
      console.error("Error polling status:", error);
    }
  };

  const handleStartCalibration = async () => {
    if (!robotName) {
      toast({
        title: "No robot selected",
        description: "Open Calibration from a robot's gear icon on the Landing page.",
        variant: "destructive",
      });
      return;
    }
    if (!port) {
      toast({
        title: "Missing port",
        description: "Set the device's serial port before starting.",
        variant: "destructive",
      });
      return;
    }

    const request: CalibrationRequest = {
      device_type: deviceType,
      port: port,
      config_file: robotName,
      robot_name: robotName,
    };

    // Optimistically mark as active so the unmount cleanup will fire even if
    // the user navigates away before the backend reports calibration_active=true.
    // Reverted below if the start request fails.
    calibrationActiveRef.current = true;

    try {
      const response = await fetchWithHeaders(`${baseUrl}/start-calibration`, {
        method: "POST",
        body: JSON.stringify(request),
      });

      const result = await response.json();

      if (result.success) {
        toast({
          title: "Calibration Started",
          description: `Calibration started for ${deviceType}`,
        });
        setIsPolling(true);
      } else {
        calibrationActiveRef.current = false;
        toast({
          title: "Calibration Failed",
          description: result.message || "Failed to start calibration",
          variant: "destructive",
        });
      }
    } catch (error) {
      calibrationActiveRef.current = false;
      console.error("Error starting calibration:", error);
      toast({
        title: "Error",
        description: "Failed to start calibration",
        variant: "destructive",
      });
    }
  };

  const handleStopCalibration = async () => {
    try {
      const response = await fetchWithHeaders(`${baseUrl}/stop-calibration`, {
        method: "POST",
      });

      const result = await response.json();

      if (result.success) {
        // The 200ms polling interval will pick up the stopped state.
        toast({
          title: "Calibration Stopped",
          description: "Calibration has been stopped",
        });
      } else {
        toast({
          title: "Error",
          description: result.message || "Failed to stop calibration",
          variant: "destructive",
        });
      }
    } catch (error) {
      console.error("Error stopping calibration:", error);
      toast({
        title: "Error",
        description: "Failed to stop calibration",
        variant: "destructive",
      });
    }
  };

  const handleCompleteStep = async () => {
    if (!calibrationStatus.calibration_active) return;

    try {
      const response = await fetchWithHeaders(
        `${baseUrl}/complete-calibration-step`,
        { method: "POST" }
      );

      const data = await response.json();

      if (data.success) {
        toast({
          title: "Step Completed",
          description: data.message,
        });
      } else {
        toast({
          title: "Step Failed",
          description: data.message || "Could not complete step",
          variant: "destructive",
        });
      }
    } catch (error) {
      console.error("Error completing step:", error);
      toast({
        title: "Error",
        description: "Could not complete calibration step",
        variant: "destructive",
      });
    }
  };

  useEffect(() => {
    if (
      calibrationStatus.status === "error" &&
      calibrationStatus.error?.startsWith(DISCONTINUITY_ERROR_PREFIX)
    ) {
      demoVideoRef.current?.scrollIntoView({
        behavior: "smooth",
        block: "center",
      });
    }
  }, [calibrationStatus.status, calibrationStatus.error]);

  useEffect(() => {
    if (!isPolling) return;
    // Single stable interval. Reads calibration_active from the ref each tick so
    // the interval doesn't tear down/recreate on every status change.
    pollStatus();
    const interval = setInterval(() => {
      pollStatus();
    }, 200);
    return () => clearInterval(interval);
    // pollStatus is stable enough — it only reads via fetchWithHeaders + setState.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isPolling]);

  // Load default port when device type changes (skip when arriving from a tile —
  // the robot-record prefill above wins)
  useEffect(() => {
    const loadDefaultPort = async () => {
      if (!deviceType) return;
      if (robotName) return;

      try {
        const robotType = deviceType === "robot" ? "follower" : "leader";
        const response = await fetchWithHeaders(
          `${baseUrl}/robot-port/${robotType}`
        );
        const data = await response.json();
        if (data.status === "success") {
          const portToUse = data.saved_port || data.default_port;
          if (portToUse) {
            setPort(portToUse);
          }
        }
      } catch (error) {
        console.error("Error loading default port:", error);
      }
    };

    loadDefaultPort();
  }, [deviceType, robotName, baseUrl, fetchWithHeaders]);

  const handleDeviceTypeChange = (next: string) => {
    setDeviceType(next);
    if (!robot) return;
    setPort(
      next === "teleop" ? robot.leader_port || "" : robot.follower_port || ""
    );
  };

  // Refresh the robot record when a calibration completes so the checklist
  // flips to ✓ for the side that was just saved, and advance Device Type to
  // the next still-incomplete side (or stay on the current side if both done).
  useEffect(() => {
    if (calibrationStatus.status !== "completed") return;
    (async () => {
      const r = await fetchRobot();
      if (!r) return;
      const nextDevice = !r.leader_config
        ? "teleop"
        : !r.follower_config
        ? "robot"
        : "teleop";
      setDeviceType(nextDevice);
      setPort(
        nextDevice === "teleop"
          ? r.leader_port || ""
          : r.follower_port || ""
      );
    })();
  }, [calibrationStatus.status, fetchRobot]);

  const handlePortDetection = () => {
    const robotType = deviceType === "robot" ? "follower" : "leader";
    setDetectionRobotType(robotType);
    setShowPortDetection(true);
  };

  // Write the port for the current side straight into the robot record, so a
  // re-detected USB port (which shuffles on reboot/reconnect) sticks without
  // needing a full re-calibration. Mirrors the camera write-back above.
  const persistPort = useCallback(
    async (nextPort: string) => {
      if (!robotName || !nextPort) return;
      const field = deviceType === "robot" ? "follower_port" : "leader_port";
      // Skip redundant writes when the value already matches the record.
      if (robot && robot[field] === nextPort) return;
      try {
        const res = await fetchWithHeaders(
          `${baseUrl}/robots/${encodeURIComponent(robotName)}`,
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ [field]: nextPort }),
          }
        );
        const data = res.ok ? await res.json() : null;
        // A 200 without a record means the backend skipped the write.
        if (!data?.robot) throw new Error(`HTTP ${res.status}, no robot record`);
        setRobot(data.robot);
        toast({ title: "Port saved", description: nextPort });
      } catch (e) {
        console.error("Failed to save port to robot record:", e);
        toast({
          title: "Failed to save port",
          description: "Could not save the port to this robot.",
          variant: "destructive",
        });
      }
    },
    [robotName, deviceType, robot, baseUrl, fetchWithHeaders, toast]
  );

  // Calibration files already on disk. Linking one to this robot skips
  // calibrating again.
  const [existingConfigs, setExistingConfigs] = useState<string[]>([]);
  useEffect(() => {
    let cancelled = false;
    fetchWithHeaders(`${baseUrl}/calibration-configs/${deviceType}`)
      .then((r) => r.json())
      .then((d) => {
        if (cancelled) return;
        const files: string[] = d.success
          ? d.configs.map((c: { filename: string }) => c.filename)
          : [];
        setExistingConfigs(files.sort());
      })
      .catch(() => !cancelled && setExistingConfigs([]));
    return () => {
      cancelled = true;
    };
    // Re-list when a calibration ends, so a newly written file shows up.
  }, [deviceType, baseUrl, fetchWithHeaders, calibrationStatus.calibration_active]);

  const configField = deviceType === "robot" ? "follower_config" : "leader_config";

  const linkExistingConfig = async (filename: string) => {
    if (!robotName) return;
    const portField = deviceType === "robot" ? "follower_port" : "leader_port";
    try {
      const res = await fetchWithHeaders(
        `${baseUrl}/robots/${encodeURIComponent(robotName)}`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            [configField]: filename,
            ...(port ? { [portField]: port } : {}),
          }),
        }
      );
      const data = await res.json();
      if (!res.ok || !data.robot) throw new Error(data.message || `HTTP ${res.status}`);
      setRobot(data.robot);
      toast({
        title: "Calibration linked",
        description: `${deviceType === "robot" ? "Follower" : "Leader"} now uses ${filename}.`,
      });
    } catch (e) {
      toast({
        title: "Could not link calibration",
        description: e instanceof Error ? e.message : String(e),
        variant: "destructive",
      });
    }
  };

  const handlePortDetected = (detectedPort: string) => {
    setPort(detectedPort);
    persistPort(detectedPort);
  };

  const armName = deviceType === "robot" ? "follower" : "leader";
  const sessionBusy = calibrationStatus.calibration_active || motorSetupActive;
  const ranges = calibrationStatus.recorded_ranges ?? {};
  const rangeEntries = Object.entries(ranges);
  const allRangesComplete =
    rangeEntries.length > 0 &&
    rangeEntries.every(([motor, range]) =>
      isMotorRangeComplete(calibrationStatus.device_type, motor, range.max - range.min)
    );

  return (
    <div className="lab-page">
      <main className="mx-auto max-w-7xl px-4">
        <PageHeader
          title={robotName ? `Set up ${robotName}` : "Setup"}
          subtitle="Each arm needs this once: give its motors their IDs, then calibrate it. Do the leader arm, then the follower."
          actions={
            <div role="group" aria-label="Arm" className="glass-chip flex rounded-full p-1">
              {(["teleop", "robot"] as const).map((value) => {
                const selected = deviceType === value;
                const done = robot ? !!robot[value === "teleop" ? "leader_config" : "follower_config"] : false;
                return (
                  <button
                    key={value}
                    type="button"
                    aria-pressed={selected}
                    disabled={sessionBusy}
                    onClick={() => handleDeviceTypeChange(value)}
                    className={`flex h-10 items-center gap-2 rounded-full px-4 text-sm font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-60 ${
                      selected ? "bg-orange-500 text-[#002D5B]" : "text-gray-300 hover:text-white"
                    }`}
                  >
                    {done ? <CheckCircle className="h-4 w-4" /> : <Circle className="h-4 w-4 opacity-60" />}
                    {value === "teleop" ? "Leader" : "Follower"}
                  </button>
                );
              })}
            </div>
          }
        />

        {!robotName && (
          <Alert className="mb-4 rounded-2xl border-orange-500/40 bg-orange-500/10 text-orange-100">
            <AlertCircle className="h-4 w-4" />
            <AlertDescription>
              Choose or name an arm in the top bar first. Each arm keeps its own ports, calibration and cameras.
            </AlertDescription>
          </Alert>
        )}

        <div className="grid gap-3 lg:grid-cols-[minmax(0,1.2fr)_minmax(24rem,1fr)]">
          <section
            aria-label="Arm model"
            className="glass relative h-[22rem] overflow-hidden rounded-[32px] sm:h-[28rem] lg:sticky lg:top-20 lg:h-[calc(100dvh-19rem)] lg:min-h-[26rem]"
          >
            <div
              aria-hidden
              className="absolute inset-0 bg-[radial-gradient(60%_55%_at_50%_78%,rgba(110,170,220,0.18),transparent_70%)] [.light_&]:bg-[radial-gradient(60%_55%_at_50%_78%,rgba(0,45,91,0.10),transparent_70%)]"
            />
            <UrdfViewer live={false} showStatus={false} motorFocus={stage === "ids" ? motorFocus : null} />
            <div className="pointer-events-none absolute left-4 top-4">
              <div className="font-display text-xl font-semibold tracking-tight text-white">
                {deviceType === "robot" ? "Follower arm" : "Leader arm"}
              </div>
              <div className="text-sm text-gray-400">{port || "No port chosen"}</div>
            </div>
            {stage === "ids" && motorFocus && (
              <div className="glass-chip pointer-events-none absolute bottom-4 left-4 flex items-center gap-4 rounded-full px-4 py-2 text-xs text-gray-300">
                {Object.values(motorFocus).includes("current") && (
                  <span className="flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded-full bg-orange-500" />Plug in now</span>
                )}
                <span className="flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded-full bg-sky-400" />ID set</span>
                {Object.values(motorFocus).includes("pending") && (
                  <span className="flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded-full bg-[#16294A] ring-1 ring-white/30" />Needs its ID</span>
                )}
                {Object.values(motorFocus).includes("error") && (
                  <span className="flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded-full bg-red-500" />Not found</span>
                )}
              </div>
            )}
          </section>

          <section aria-label="Setup steps" className="glass rounded-[32px] p-5">
            <div className="space-y-2">
              <Label htmlFor="port" className="text-sm text-gray-300">
                {deviceType === "robot" ? "Follower" : "Leader"} port
              </Label>
              <div className="flex gap-2">
                <Input
                  id="port"
                  value={port}
                  onChange={(e) => setPort(e.target.value)}
                  onBlur={(e) => persistPort(e.target.value)}
                  placeholder={navigator.platform.startsWith("Win") ? "COM3" : "/dev/tty.usbmodem…"}
                  disabled={sessionBusy}
                  className="h-11 flex-1 rounded-full"
                />
                <PortDetectionButton
                  onClick={handlePortDetection}
                  robotType={deviceType === "robot" ? "follower" : "leader"}
                  className="h-11 rounded-full"
                />
              </div>
            </div>

            <div role="tablist" aria-label="Setup step" className="mt-5 grid grid-cols-2 gap-1 rounded-full bg-gray-950/30 p-1">
              {([
                ["ids", "1", "Motor IDs"],
                ["calibrate", "2", "Calibrate"],
              ] as const).map(([value, num, label]) => (
                <button
                  key={value}
                  role="tab"
                  type="button"
                  aria-selected={stage === value}
                  disabled={sessionBusy && stage !== value}
                  onClick={() => setStage(value)}
                  className={`flex h-10 items-center justify-center gap-2 rounded-full text-sm font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-50 ${
                    stage === value ? "bg-white/10 text-white" : "text-gray-400 hover:text-white"
                  }`}
                >
                  <span className="font-display tabular-nums text-gray-500">{num}</span>
                  {label}
                </button>
              ))}
            </div>

            <div className="mt-5">
              {stage === "ids" ? (
                <MotorSetupPanel
                  robotName={robotName ?? undefined}
                  deviceType={deviceType === "robot" ? "robot" : "teleop"}
                  port={port}
                  blocked={calibrationStatus.calibration_active || !robotName}
                  onFocusChange={setMotorFocus}
                  onActiveChange={setMotorSetupActive}
                  onFinished={() => setStage("calibrate")}
                />
              ) : (
                <div className="space-y-5">
                  {calibrationStatus.status === "idle" || !calibrationStatus.calibration_active ? (
                    calibrationStatus.status !== "completed" && calibrationStatus.status !== "error" && (
                      <p className="text-[15px] leading-relaxed text-gray-400">
                        Put the {armName} arm in the middle of its range, every joint halfway, then start. You'll move
                        each joint through its full range and save.
                      </p>
                    )
                  ) : null}

                  <div className="flex items-center gap-2 text-sm" aria-live="polite">
                    <span
                      className={`h-2 w-2 rounded-full ${
                        calibrationStatus.status === "recording"
                          ? "bg-orange-500 animate-pulse"
                          : calibrationStatus.status === "completed"
                            ? "bg-sky-400"
                            : calibrationStatus.status === "error"
                              ? "bg-red-500"
                              : calibrationStatus.status === "connecting"
                                ? "bg-orange-300 animate-pulse"
                                : "bg-gray-500"
                      }`}
                    />
                    <span className="text-gray-300">
                      {calibrationStatus.status === "recording"
                        ? "Move each joint end to end"
                        : calibrationStatus.status === "connecting"
                          ? "Connecting to the arm…"
                          : calibrationStatus.status === "completed"
                            ? "Calibration saved"
                            : calibrationStatus.status === "error"
                              ? "Calibration stopped"
                              : calibrationStatus.status === "stopping"
                                ? "Stopping…"
                                : "Not started"}
                    </span>
                  </div>

                  {calibrationStatus.status === "recording" && rangeEntries.length > 0 && (
                    <ul className="space-y-3">
                      {rangeEntries.map(([motor, range]) => {
                        const done = isMotorRangeComplete(calibrationStatus.device_type, motor, range.max - range.min);
                        const pct = (v: number) => `${Math.max(0, Math.min(100, (v / 4095) * 100))}%`;
                        return (
                          <li key={motor}>
                            <div className="mb-1.5 flex items-center justify-between text-sm">
                              <span className="flex items-center gap-1.5 font-medium text-white">
                                {MOTOR_LABELS[motor] ?? motor}
                                {done && <CheckCircle className="h-4 w-4 text-sky-400" aria-label="Range complete" />}
                              </span>
                              <span className="font-display text-xs tabular-nums text-gray-400">
                                {range.min} to {range.max}
                              </span>
                            </div>
                            <div className="relative h-2.5 rounded-full bg-white/[0.06]">
                              <div
                                className={`absolute inset-y-0 rounded-full ${done ? "bg-sky-400/70" : "bg-orange-500/70"}`}
                                style={{ left: pct(range.min), width: `calc(${pct(range.max)} - ${pct(range.min)})` }}
                              />
                              <div
                                className="absolute -top-1 h-[18px] w-1 -translate-x-1/2 rounded-full bg-white shadow"
                                style={{ left: pct(range.current) }}
                              />
                            </div>
                          </li>
                        );
                      })}
                    </ul>
                  )}

                  {calibrationStatus.status === "error" &&
                    calibrationStatus.error &&
                    (calibrationStatus.error.startsWith(DISCONTINUITY_ERROR_PREFIX) ? (
                      <p role="alert" className="rounded-2xl bg-red-500/10 px-4 py-3 text-sm leading-relaxed text-red-200">
                        <strong className="block font-semibold">A joint wrapped past its end.</strong>
                        Start again with every joint in the middle of its range, as in the video below.
                      </p>
                    ) : (
                      <p role="alert" className="rounded-2xl bg-red-500/10 px-4 py-3 text-sm leading-relaxed text-red-200">
                        {calibrationStatus.error}
                      </p>
                    ))}

                  {calibrationStatus.status === "recording" ? (
                    <div className="flex gap-2">
                      <Button
                        onClick={handleCompleteStep}
                        disabled={!calibrationStatus.calibration_active}
                        className={`h-11 flex-1 ${allRangesComplete ? "" : "bg-orange-500/80"}`}
                      >
                        <CheckCircle className="mr-2 h-4 w-4" />
                        {allRangesComplete ? "Save calibration" : "Save anyway"}
                      </Button>
                      <Button variant="outline" className="h-11" onClick={handleStopCalibration}>
                        <Square className="mr-1.5 h-3.5 w-3.5" />
                        Cancel
                      </Button>
                    </div>
                  ) : !calibrationStatus.calibration_active ? (
                    <Button
                      onClick={handleStartCalibration}
                      className="h-11 w-full"
                      disabled={!robotName || !deviceType || !port || motorSetupActive}
                      data-tour="calibration-start"
                    >
                      <Play className="mr-2 h-4 w-4" />
                      {calibrationStatus.status === "completed" ? "Calibrate again" : `Calibrate the ${armName}`}
                    </Button>
                  ) : (
                    <Button onClick={handleStopCalibration} variant="outline" className="h-11 w-full">
                      <Square className="mr-1.5 h-3.5 w-3.5" />
                      Cancel calibration
                    </Button>
                  )}

                  {!calibrationStatus.calibration_active && existingConfigs.length > 0 && (
                    <Collapsible>
                      <CollapsibleTrigger className="group flex items-center gap-1.5 text-sm text-gray-400 transition-colors hover:text-white">
                        <ChevronRight className="h-3.5 w-3.5 transition-transform group-data-[state=open]:rotate-90" />
                        Use a calibration file you already have
                      </CollapsibleTrigger>
                      <CollapsibleContent className="space-y-2 pt-2">
                        <Select
                          value={robot && existingConfigs.includes(robot[configField]) ? robot[configField] : ""}
                          onValueChange={linkExistingConfig}
                          disabled={!robotName}
                        >
                          <SelectTrigger aria-label="Select an existing calibration file" className="h-11 rounded-full">
                            <SelectValue placeholder="Calibration files on this computer" />
                          </SelectTrigger>
                          <SelectContent>
                            {existingConfigs.map((file) => (
                              <SelectItem key={file} value={file}>
                                {file.replace(/\.json$/, "")}
                              </SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                      </CollapsibleContent>
                    </Collapsible>
                  )}

                  <Collapsible
                    open={showDemo || calibrationStatus.error?.startsWith(DISCONTINUITY_ERROR_PREFIX)}
                    onOpenChange={setShowDemo}
                  >
                    <CollapsibleTrigger className="group flex items-center gap-1.5 text-sm text-gray-400 transition-colors hover:text-white">
                      <ChevronRight className="h-3.5 w-3.5 transition-transform group-data-[state=open]:rotate-90" />
                      Watch the starting pose and range sweep
                    </CollapsibleTrigger>
                    <CollapsibleContent className="pt-3">
                      <div ref={demoVideoRef} className="overflow-hidden rounded-2xl bg-screen">
                        <video className="h-auto w-full" controls preload="metadata" muted>
                          <source
                            src="https://huggingface.co/datasets/huggingface/documentation-images/resolve/main/lerobot/calibrate_so101_2.mp4"
                            type="video/mp4"
                          />
                        </video>
                      </div>
                    </CollapsibleContent>
                  </Collapsible>
                </div>
              )}
            </div>

            {robot && (
              <dl className="mt-6 grid grid-cols-2 gap-2 border-t border-white/10 pt-4 text-sm">
                {([
                  ["Leader", robot.leader_config],
                  ["Follower", robot.follower_config],
                ] as const).map(([label, file]) => (
                  <div key={label} className="flex min-w-0 items-center gap-2">
                    {file ? <CheckCircle className="h-4 w-4 shrink-0 text-sky-400" /> : <Circle className="h-4 w-4 shrink-0 text-gray-500" />}
                    <div className="min-w-0">
                      <dt className={file ? "text-white" : "text-gray-400"}>{label}</dt>
                      <dd className="truncate text-xs text-gray-500">{file || "Not calibrated"}</dd>
                    </div>
                  </div>
                ))}
              </dl>
            )}
          </section>
        </div>

        {robotName && (
          <section className="glass mt-3 rounded-[32px] p-5" data-tour="calibration-cameras">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="font-display text-xl font-semibold tracking-tight text-white">Cameras</h2>
                <p className="text-sm text-gray-400">
                  {cameras.length > 0
                    ? `${cameras.length} camera${cameras.length === 1 ? "" : "s"} saved with ${robotName}, used when you record.`
                    : "Add cameras if the task needs sight. They're saved with this arm."}
                </p>
              </div>
              <div className="flex items-center gap-2">
                <Label htmlFor="cameras-toggle" className="cursor-pointer text-sm text-gray-400">
                  {camerasActive ? "Scanning" : "Off"}
                </Label>
                <Switch
                  id="cameras-toggle"
                  checked={camerasActive}
                  onCheckedChange={setCamerasActive}
                  aria-label="Turn cameras on or off"
                />
              </div>
            </div>
            {camerasActive ? (
              <div className="mt-4">
                <CameraConfiguration cameras={cameras} onCamerasChange={handleCamerasChange} />
              </div>
            ) : (
              <p className="mt-4 flex items-start gap-2 text-sm text-gray-500">
                <ShieldQuestion className="mt-0.5 h-4 w-4 shrink-0" />
                Turning cameras on lists connected devices and shows previews. Your browser will ask for camera access.
                Nothing is recorded here.
              </p>
            )}
          </section>
        )}
      </main>

      <PortDetectionModal
        open={showPortDetection}
        onOpenChange={setShowPortDetection}
        robotType={detectionRobotType}
        onPortDetected={handlePortDetected}
      />
    </div>
  );
};

export default Calibration;
