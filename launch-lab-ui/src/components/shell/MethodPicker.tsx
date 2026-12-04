import React, { useState } from "react";
import { useNavigate } from "react-router-dom";
import { Check, ChevronRight } from "lucide-react";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { DRIVE_METHODS, OTHER_METHODS, driveBlocker, methodInfo, useDriveMethod } from "@/lib/controlMethods";
import { useRobots } from "@/hooks/useRobots";
import { cn } from "@/lib/utils";

/**
 * The dock's Method button: how Drive and recording move the follower.
 * Opens a glass sheet above the dock; choosing a method takes effect at once,
 * including on a Drive session that's already running.
 */
const MethodPicker: React.FC<{ itemClass: (active: boolean) => string }> = ({ itemClass }) => {
  const [open, setOpen] = useState(false);
  const [method, setMethod] = useDriveMethod();
  const { selectedRecord } = useRobots();
  const navigate = useNavigate();
  const current = methodInfo(method);
  const Icon = current.icon;

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button type="button" aria-label={`Control method: ${current.name}`} className={itemClass(open)}>
          <Icon className="h-5 w-5" strokeWidth={open ? 2.4 : 2} />
          <span>Method</span>
        </button>
      </PopoverTrigger>
      <PopoverContent
        side="top"
        align="end"
        sideOffset={14}
        collisionPadding={12}
        className="w-[min(24rem,calc(100vw-1.5rem))] rounded-[28px] p-2"
      >
        <div className="px-3 pb-2 pt-2">
          <h2 className="font-display text-base font-semibold tracking-tight text-white">How to drive the arm</h2>
          <p className="text-xs text-gray-400">Used by Drive and when you record. Everything you record keeps the same format.</p>
        </div>
        <div role="radiogroup" aria-label="Control method" className="max-h-[min(60vh,28rem)] space-y-0.5 overflow-y-auto">
          {DRIVE_METHODS.map((m) => {
            const MIcon = m.icon;
            const selected = m.id === method;
            const blocker = driveBlocker(m.id, selectedRecord);
            return (
              <button
                key={m.id}
                type="button"
                role="radio"
                aria-checked={selected}
                onClick={() => {
                  setMethod(m.id);
                  setOpen(false);
                }}
                className={cn(
                  "grid w-full grid-cols-[auto_1fr_auto] items-center gap-3 rounded-[20px] px-3 py-2.5 text-left transition-colors",
                  "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                  selected ? "bg-orange-500/15" : "hover:bg-white/5"
                )}
              >
                <span
                  className={cn(
                    "grid h-9 w-9 place-items-center rounded-full",
                    selected ? "bg-orange-500 text-[#002D5B]" : "bg-white/5 text-gray-300"
                  )}
                >
                  <MIcon className="h-[18px] w-[18px]" />
                </span>
                <span className="min-w-0">
                  <span className="block text-sm font-medium text-white">{m.name}</span>
                  <span className="block text-xs leading-snug text-gray-400">{blocker && selectedRecord ? blocker : m.summary}</span>
                </span>
                {selected ? <Check className="h-4 w-4 text-orange-400" /> : <span className="w-4" />}
              </button>
            );
          })}

          <div className="mx-3 my-2 h-px bg-white/10" />
          {OTHER_METHODS.map((m) => {
            const MIcon = m.icon;
            const content = (
              <>
                <span className="grid h-9 w-9 place-items-center rounded-full bg-white/5 text-gray-500">
                  <MIcon className="h-[18px] w-[18px]" />
                </span>
                <span className="min-w-0">
                  <span className={cn("block text-sm font-medium", m.where ? "text-white" : "text-gray-400")}>{m.name}</span>
                  <span className="block text-xs leading-snug text-gray-500">{m.summary}</span>
                </span>
                {m.where ? <ChevronRight className="h-4 w-4 text-gray-400" /> : <span className="w-4" />}
              </>
            );
            return m.where ? (
              <button
                key={m.name}
                type="button"
                onClick={() => {
                  setOpen(false);
                  navigate(m.where!);
                }}
                className="grid w-full grid-cols-[auto_1fr_auto] items-center gap-3 rounded-[20px] px-3 py-2.5 text-left hover:bg-white/5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                {content}
              </button>
            ) : (
              <div key={m.name} className="grid grid-cols-[auto_1fr_auto] items-center gap-3 px-3 py-2.5">
                {content}
              </div>
            );
          })}
        </div>
      </PopoverContent>
    </Popover>
  );
};

export default MethodPicker;
