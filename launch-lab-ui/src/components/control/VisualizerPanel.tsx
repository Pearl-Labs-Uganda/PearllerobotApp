import React from "react";
import { Square } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import UrdfViewer from "../UrdfViewer";

interface VisualizerPanelProps {
  onGoBack: () => void;
  className?: string;
  /** Optional content rendered as a column beside the 3D viewer (e.g. a camera panel). */
  rightSlot?: React.ReactNode;
}

/** Drive: the twin follows the follower arm live while you move the leader. */
const VisualizerPanel: React.FC<VisualizerPanelProps> = ({ onGoBack, className, rightSlot }) => {
  return (
    <div className={cn("grid w-full gap-3 lg:grid-cols-[minmax(0,1fr)_24rem]", className)}>
      <section
        aria-label="Live arm"
        className="glass relative min-h-[60vh] overflow-hidden rounded-[32px] lg:min-h-0"
      >
        <div
          aria-hidden
          className="absolute inset-0 bg-[radial-gradient(60%_55%_at_50%_78%,rgba(239,134,51,0.14),transparent_70%)]"
        />
        <UrdfViewer showReadout />
        <div className="absolute right-4 top-4">
          <Button onClick={onGoBack} variant="outline" className="h-10 rounded-full px-4">
            <Square className="mr-2 h-3.5 w-3.5 fill-current" />
            Stop driving
          </Button>
        </div>
      </section>
      {rightSlot && <div className="flex min-h-0 flex-col">{rightSlot}</div>}
    </div>
  );
};

export default VisualizerPanel;
