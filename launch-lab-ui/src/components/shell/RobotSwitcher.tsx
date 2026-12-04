import React, { useState } from "react";
import { useNavigate } from "react-router-dom";
import { Check, ChevronDown, Plus, SlidersHorizontal, Trash2 } from "lucide-react";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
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
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useRobots } from "@/hooks/useRobots";
import { cn } from "@/lib/utils";

/** Status dot: sky when both arms are calibrated, an orange ring when work is left. */
export const ReadyDot: React.FC<{ ready: boolean | null; className?: string }> = ({ ready, className }) => (
  <span
    aria-hidden
    className={cn(
      "inline-block h-2.5 w-2.5 shrink-0 rounded-full",
      ready === null && "border border-dashed border-gray-500",
      ready === true && "bg-sky-400",
      ready === false && "border-2 border-orange-500",
      className
    )}
  />
);

/**
 * The arm you are working with, always in reach. Replaces leLab's robot tile: pick,
 * name a new arm, open its setup, or remove it, from the top bar on every screen.
 */
const RobotSwitcher: React.FC = () => {
  const navigate = useNavigate();
  const { records, selectedName, selectedRecord, availableNames, isLoading, selectRobot, createRobot, deleteRobot } =
    useRobots();
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState("");
  const [confirmDelete, setConfirmDelete] = useState(false);

  const trimmed = draft.trim();
  const exists = availableNames.some((n) => n.toLowerCase() === trimmed.toLowerCase());

  const create = async () => {
    if (!trimmed || exists) return;
    if (await createRobot(trimmed)) {
      setDraft("");
      setOpen(false);
      navigate("/calibration", { state: { robot_name: trimmed } });
    }
  };

  return (
    <>
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger asChild>
          <button
            type="button"
            data-tour="robot-selector"
            aria-label={selectedName ? `Arm: ${selectedName}. Change arm` : "Choose an arm"}
            className="flex h-10 min-w-0 max-w-[15rem] items-center gap-2.5 rounded-full border border-white/10 bg-gray-950/30 pl-3.5 pr-2.5 text-sm transition-colors hover:bg-gray-950/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <ReadyDot ready={selectedRecord ? selectedRecord.is_clean : null} />
            <span className={cn("truncate font-medium", selectedName ? "text-white" : "text-gray-400")}>
              {isLoading && !selectedName ? "Loading arms…" : selectedName ?? "Choose an arm"}
            </span>
            <ChevronDown className="h-4 w-4 shrink-0 text-gray-400" />
          </button>
        </PopoverTrigger>
        <PopoverContent align="center" sideOffset={10} className="w-[min(22rem,calc(100vw-1.5rem))] rounded-3xl p-2">
          <div className="px-2.5 pb-1.5 pt-2 text-xs text-gray-400">Arms on this computer</div>
          <ul className="max-h-64 overflow-y-auto">
            {availableNames.length === 0 && (
              <li className="px-2.5 py-3 text-sm text-gray-400">No arms yet. Name your first one below.</li>
            )}
            {availableNames.map((name) => {
              const record = records[name];
              return (
                <li key={name}>
                  <button
                    type="button"
                    onClick={() => {
                      selectRobot(name);
                      setOpen(false);
                    }}
                    className="flex w-full items-center gap-3 rounded-2xl px-2.5 py-2.5 text-left text-sm hover:bg-white/5"
                  >
                    <ReadyDot ready={record?.is_clean ?? null} />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate font-medium text-white">{name}</span>
                      <span className="block text-xs text-gray-400">
                        {record?.is_clean ? "Ready to drive" : "Needs setup"}
                      </span>
                    </span>
                    {name === selectedName && <Check className="h-4 w-4 text-orange-400" />}
                  </button>
                </li>
              );
            })}
          </ul>

          <form
            className="mt-1 flex items-center gap-2 border-t border-white/10 px-1 pt-2.5"
            onSubmit={(e) => {
              e.preventDefault();
              create();
            }}
          >
            <Input
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              placeholder="Name a new arm"
              aria-label="New arm name"
              className="h-10 rounded-full"
            />
            <Button type="submit" size="sm" disabled={!trimmed || exists} className="h-10 shrink-0 px-4">
              <Plus className="mr-1 h-4 w-4" />
              Add
            </Button>
          </form>
          {exists && trimmed && <p className="px-3 pt-1.5 text-xs text-gray-400">That name is taken.</p>}

          {selectedName && (
            <div className="mt-2 flex gap-2 border-t border-white/10 px-1 pt-2.5">
              <Button
                variant="ghost"
                size="sm"
                data-tour="robot-configure"
                className="flex-1 justify-start"
                onClick={() => {
                  setOpen(false);
                  navigate("/calibration", { state: { robot_name: selectedName } });
                }}
              >
                <SlidersHorizontal className="mr-2 h-4 w-4" />
                Set up {selectedName}
              </Button>
              <Button
                variant="ghost"
                size="icon"
                aria-label={`Remove ${selectedName}`}
                className="text-gray-400 hover:text-red-400"
                onClick={() => {
                  setOpen(false);
                  setConfirmDelete(true);
                }}
              >
                <Trash2 className="h-4 w-4" />
              </Button>
            </div>
          )}
        </PopoverContent>
      </Popover>

      <AlertDialog open={confirmDelete} onOpenChange={setConfirmDelete}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Remove {selectedName}?</AlertDialogTitle>
            <AlertDialogDescription>
              This forgets the arm's ports and cameras. Calibration files and datasets stay on this computer.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Keep it</AlertDialogCancel>
            <AlertDialogAction
              className="bg-red-600 text-white hover:bg-red-700"
              onClick={() => selectedName && deleteRobot(selectedName)}
            >
              Remove arm
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
};

export default RobotSwitcher;
