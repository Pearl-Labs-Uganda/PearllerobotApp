import { useSyncExternalStore } from "react";
import {
  Bot,
  Gamepad2,
  Glasses,
  Hand,
  Keyboard,
  ListOrdered,
  MonitorPlay,
  SlidersHorizontal,
  Smartphone,
  UserRoundCheck,
  type LucideIcon,
} from "lucide-react";

/** Ways to drive the follower. All but "leader" go through the browser controller. */
export type DriveMethod = "leader" | "keyboard" | "gamepad" | "onscreen" | "phone" | "script";

export interface MethodInfo {
  id: DriveMethod;
  name: string;
  /** One line: what you do with it. */
  summary: string;
  icon: LucideIcon;
  /** Needs the leader arm plugged in. */
  needsLeader: boolean;
}

export const DRIVE_METHODS: MethodInfo[] = [
  {
    id: "leader",
    name: "Leader arm",
    summary: "Move the leader by hand. The follower copies it.",
    icon: Bot,
    needsLeader: true,
  },
  {
    id: "keyboard",
    name: "Keyboard",
    summary: "One key pair per joint, shown on screen.",
    icon: Keyboard,
    needsLeader: false,
  },
  {
    id: "gamepad",
    name: "Gamepad",
    summary: "Sticks and triggers. Test each axis first.",
    icon: Gamepad2,
    needsLeader: false,
  },
  {
    id: "onscreen",
    name: "On-screen controls",
    summary: "Sliders and hold buttons. Works with touch.",
    icon: SlidersHorizontal,
    needsLeader: false,
  },
  {
    id: "phone",
    name: "Phone",
    summary: "Scan a code and drive from your phone on the same Wi-Fi.",
    icon: Smartphone,
    needsLeader: false,
  },
  {
    id: "script",
    name: "Scripted moves",
    summary: "Save poses, then play them back at a safe speed.",
    icon: ListOrdered,
    needsLeader: false,
  },
];

/** Methods that live elsewhere or that the SO-101 can't use, shown so nobody goes looking. */
export const OTHER_METHODS: { name: string; summary: string; icon: LucideIcon; where?: string }[] = [
  {
    name: "Corrections while a model runs",
    summary: "Pause the model and fix its moves with the leader arm. Turn it on when you run a model.",
    icon: UserRoundCheck,
    where: "/models",
  },
  {
    name: "Hand-guided",
    summary: "Not for the SO-101: its geared servos shouldn't be forced by hand. Use the leader arm.",
    icon: Hand,
  },
  {
    name: "VR and motion tracking",
    summary: "Needs a headset or tracker and an arm solver. Not built into the SO-101.",
    icon: Glasses,
  },
  {
    name: "Simulation",
    summary: "Recorded in a simulator, then converted. Not run from Launch Lab.",
    icon: MonitorPlay,
  },
];

export const methodInfo = (id: DriveMethod): MethodInfo =>
  DRIVE_METHODS.find((m) => m.id === id) ?? DRIVE_METHODS[0];

export const JOINTS = [
  { key: "shoulder_pan", label: "Shoulder pan", unit: "°" },
  { key: "shoulder_lift", label: "Shoulder lift", unit: "°" },
  { key: "elbow_flex", label: "Elbow", unit: "°" },
  { key: "wrist_flex", label: "Wrist flex", unit: "°" },
  { key: "wrist_roll", label: "Wrist roll", unit: "°" },
  { key: "gripper", label: "Gripper", unit: "%" },
] as const;

export type JointKey = (typeof JOINTS)[number]["key"];

/** Can this arm be driven with this method? Returns the reason it can't, or null. */
export const driveBlocker = (
  method: DriveMethod,
  robot: { leader_port: string; leader_config: string; follower_port: string; follower_config: string; is_clean: boolean } | null
): string | null => {
  if (!robot) return "Choose an arm first";
  if (!robot.follower_port || !robot.follower_config) return "Set up the follower first";
  if (method === "leader" && !robot.is_clean) return "Set up both arms first";
  return null;
};

// ── the chosen method, shared by every screen and kept across visits ─────────

const KEY = "launchLab.driveMethod";
const listeners = new Set<() => void>();

const read = (): DriveMethod => {
  try {
    const v = localStorage.getItem(KEY) as DriveMethod | null;
    return v && DRIVE_METHODS.some((m) => m.id === v) ? v : "leader";
  } catch {
    return "leader";
  }
};

let current: DriveMethod = read();

export const setDriveMethod = (method: DriveMethod) => {
  current = method;
  try {
    localStorage.setItem(KEY, method);
  } catch {
    /* private mode: still works for this visit */
  }
  listeners.forEach((l) => l());
};

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  const onStorage = (e: StorageEvent) => {
    if (e.key === KEY) {
      current = read();
      listener();
    }
  };
  window.addEventListener("storage", onStorage);
  return () => {
    listeners.delete(listener);
    window.removeEventListener("storage", onStorage);
  };
};

export const useDriveMethod = (): [DriveMethod, (m: DriveMethod) => void] => [
  useSyncExternalStore(subscribe, () => current, () => "leader" as DriveMethod),
  setDriveMethod,
];
