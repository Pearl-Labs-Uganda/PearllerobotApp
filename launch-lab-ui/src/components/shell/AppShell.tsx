import React from "react";
import { Link, NavLink, Outlet, useLocation, useNavigate } from "react-router-dom";
import { Boxes, Database, Gamepad2, House, Loader2, Sparkles, Users, Wrench, type LucideIcon } from "lucide-react";
import { LogoMark } from "@/components/Logo";
import ThemeToggle from "@/components/chrome/ThemeToggle";
import HfAuthChip from "@/components/landing/HfAuthChip";
import TourLauncher from "@/components/onboarding/TourLauncher";
import RobotSwitcher from "./RobotSwitcher";
import MethodPicker from "./MethodPicker";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { useRobots } from "@/hooks/useRobots";
import { useStartTeleop } from "@/hooks/useStartTeleop";
import { driveBlocker, methodInfo, useDriveMethod } from "@/lib/controlMethods";
import { cn } from "@/lib/utils";

/** Screens that run a live session with their own controls: no bars to wander off with. */
const FOCUS_ROUTES = ["/recording", "/inference"];

const TopBar: React.FC = () => (
  <div className="sticky top-0 z-40 px-3 pt-3">
    <header className="glass mx-auto grid h-14 max-w-7xl grid-cols-[auto_1fr_auto] items-center gap-2 rounded-full pl-2 pr-2">
      <Link
        to="/"
        className="flex items-center gap-2.5 rounded-full pr-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        <LogoMark className="h-10 w-10" />
        <span className="hidden font-display text-[15px] font-semibold tracking-tight text-white sm:block">
          Launch Lab
        </span>
      </Link>
      <div className="flex min-w-0 justify-center">
        <RobotSwitcher />
      </div>
      <div className="flex items-center gap-1">
        <Tooltip>
          <TooltipTrigger asChild>
            <NavLink
              to="/community"
              aria-label="Community"
              className={({ isActive }) =>
                cn(
                  "grid h-10 w-10 place-items-center rounded-full transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                  isActive ? "bg-orange-500 text-[#002D5B]" : "text-gray-300 hover:bg-white/5 hover:text-white"
                )
              }
            >
              <Users className="h-[18px] w-[18px]" />
            </NavLink>
          </TooltipTrigger>
          <TooltipContent side="bottom">Community: shared datasets and discussions</TooltipContent>
        </Tooltip>
        <TourLauncher variant="inline" />
        <div className="hidden sm:block">
          <HfAuthChip />
        </div>
        <ThemeToggle />
      </div>
    </header>
  </div>
);

interface DockItem {
  label: string;
  icon: LucideIcon;
  to?: string;
  match?: string[];
}

const ITEMS: DockItem[] = [
  { label: "Bench", icon: House, to: "/", match: ["/"] },
  { label: "Setup", icon: Wrench, to: "/calibration", match: ["/calibration"] },
  { label: "Drive", icon: Gamepad2, match: ["/teleoperation"] },
  { label: "Data", icon: Database, to: "/data", match: ["/data", "/edit-dataset", "/upload"] },
  { label: "Train", icon: Sparkles, to: "/training", match: ["/training"] },
  { label: "Models", icon: Boxes, to: "/models", match: ["/models"] },
];

const itemClass = (active: boolean, disabled = false) =>
  cn(
    "group relative flex h-14 min-w-[2.75rem] flex-1 flex-col items-center justify-center gap-0.5 rounded-full px-1 text-[11px] font-medium transition-[background-color,color,transform] duration-200 ease-out sm:min-w-[4.5rem] sm:flex-none sm:px-4",
    "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring active:scale-95",
    active ? "bg-orange-500 text-[#002D5B]" : "text-gray-300 hover:bg-white/5 hover:text-white",
    disabled && "cursor-not-allowed opacity-40 hover:bg-transparent hover:text-gray-300 active:scale-100"
  );

/** Floating glass dock: the workflow, left to right, on every screen. */
const Dock: React.FC = () => {
  const { pathname } = useLocation();
  const navigate = useNavigate();
  const { selectedName, selectedRecord } = useRobots();
  const { start, starting } = useStartTeleop();
  const [method] = useDriveMethod();
  const isActive = (item: DockItem) =>
    !!item.match?.some((m) => (m === "/" ? pathname === "/" : pathname.startsWith(m)));

  const blocker = driveBlocker(method, selectedRecord);
  const canDrive = !blocker;
  const driveHint = blocker ?? (method === "leader" ? "Move the leader, the follower copies it" : `Drive with ${methodInfo(method).name.toLowerCase()}`);

  return (
    <nav
      aria-label="Workflow"
      className="pointer-events-none fixed inset-x-0 bottom-0 z-40 flex justify-center px-3"
      style={{ paddingBottom: "max(0.75rem, env(safe-area-inset-bottom))" }}
    >
      <div className="glass pointer-events-auto flex w-full max-w-xl items-center gap-1 rounded-full p-1.5 sm:w-auto">
        {ITEMS.map((item) => {
          const active = isActive(item);
          const Icon = item.label === "Drive" && starting ? Loader2 : item.icon;
          const content = (
            <>
              <Icon className={cn("h-5 w-5", item.label === "Drive" && starting && "animate-spin")} strokeWidth={active ? 2.4 : 2} />
              <span>{item.label}</span>
            </>
          );
          if (item.label === "Drive") {
            return (
              <Tooltip key={item.label}>
                <TooltipTrigger asChild>
                  <button
                    type="button"
                    aria-disabled={!canDrive || starting}
                    aria-current={active ? "page" : undefined}
                    className={itemClass(active, !canDrive)}
                    onClick={() => {
                      if (active || starting) return;
                      if (selectedRecord && canDrive) start(selectedRecord, method);
                      else if (selectedName) navigate("/calibration", { state: { robot_name: selectedName } });
                    }}
                  >
                    {content}
                  </button>
                </TooltipTrigger>
                <TooltipContent side="top">{driveHint}</TooltipContent>
              </Tooltip>
            );
          }
          const state = item.to === "/calibration" && selectedName ? { robot_name: selectedName } : undefined;
          return (
            <NavLink
              key={item.label}
              to={item.to!}
              state={state}
              end={item.to === "/"}
              aria-current={active ? "page" : undefined}
              className={itemClass(active)}
            >
              {content}
            </NavLink>
          );
        })}
        <span aria-hidden className="mx-0.5 h-8 w-px shrink-0 bg-white/10" />
        <MethodPicker itemClass={(open) => itemClass(open)} />
      </div>
    </nav>
  );
};

/**
 * Every screen: brand and arm on top, the workflow dock at the bottom, the page in
 * between, padded so the dock never covers the end of a page.
 */
const AppShell: React.FC = () => {
  const { pathname } = useLocation();
  const focus = FOCUS_ROUTES.some((r) => pathname.startsWith(r));
  return (
    <>
      {!focus && <TopBar />}
      <div className={focus ? "pt-3" : "pb-28"}>
        <Outlet />
      </div>
      {!focus && <Dock />}
    </>
  );
};

export default AppShell;
