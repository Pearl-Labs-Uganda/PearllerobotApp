import React, { useState } from "react";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Terminal, ExternalLink, Copy, Check } from "lucide-react";

const ONE_LINERS = {
  unix: "curl -fsSL https://pearllelab.web.app/install.sh | bash",
  windows: "irm https://pearllelab.web.app/install.ps1 | iex",
} as const;
type Platform = keyof typeof ONE_LINERS;
const LOCAL_URL = "http://localhost:8000/";

const detectPlatform = (): Platform =>
  typeof navigator !== "undefined" && /Win/i.test(navigator.userAgent) ? "windows" : "unix";

interface UsageInstructionsModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  dismissible?: boolean;
}

const UsageInstructionsModal: React.FC<UsageInstructionsModalProps> = ({
  open,
  onOpenChange,
  dismissible = true,
}) => {
  const [copied, setCopied] = useState(false);
  const [platform, setPlatform] = useState<Platform>(detectPlatform);
  const ONE_LINER = ONE_LINERS[platform];

  const blockClose = (e: Event) => {
    if (!dismissible) e.preventDefault();
  };

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(ONE_LINER);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch (err) {
      console.warn("Clipboard write failed:", err);
    }
  };

  return (
    <Dialog
      open={open}
      onOpenChange={dismissible ? onOpenChange : () => undefined}
    >
      <DialogContent
        className="bg-gray-900 border-gray-700 text-gray-300 sm:max-w-xl"
        hideClose={!dismissible}
        onEscapeKeyDown={blockClose}
        onPointerDownOutside={blockClose}
        onInteractOutside={blockClose}
      >
        <DialogHeader className="text-center sm:text-center min-w-0">
          <DialogTitle className="text-white flex items-center justify-center gap-2 text-xl">
            <Terminal className="w-6 h-6" />
            Set up Launch Lab
          </DialogTitle>
          <DialogDescription>
            Launch Lab runs on the computer your arms are plugged into. Copy the
            command, then paste it into {platform === "windows" ? "PowerShell" : "a terminal"}.
            The first run downloads a few GB.
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-4 py-2 min-w-0">
          <div role="tablist" aria-label="Operating system" className="mx-auto grid w-full max-w-xs grid-cols-2 gap-1 rounded-full border border-white/10 bg-gray-950 p-1">
            {(["unix", "windows"] as const).map((key) => (
              <button
                key={key}
                type="button"
                role="tab"
                aria-selected={platform === key}
                onClick={() => setPlatform(key)}
                className={`h-9 rounded-full text-sm font-semibold transition-colors ${
                  platform === key ? "bg-gray-700 text-orange-400 shadow-lift" : "text-gray-400 hover:text-white"
                }`}
              >
                {key === "unix" ? "macOS / Linux" : "Windows"}
              </button>
            ))}
          </div>
          <button
            type="button"
            onClick={handleCopy}
            aria-label="Copy command to clipboard"
            className="group relative w-full bg-screen rounded-xl border border-white/10 hover:border-orange-500/50 text-left transition-colors cursor-pointer"
          >
            <pre className="p-4 pr-12 text-xs sm:text-sm overflow-x-auto whitespace-pre-wrap break-all">
              <code className="text-[#F6AE7A]">{ONE_LINER}</code>
            </pre>
            <span className="absolute right-2 top-2 flex items-center gap-1 px-2 py-1 rounded-full text-xs text-[#B4C2D4] group-hover:text-white bg-white/10">
              {copied ? (
                <>
                  <Check className="w-3.5 h-3.5 text-green-400" />
                  Copied
                </>
              ) : (
                <>
                  <Copy className="w-3.5 h-3.5" />
                  Copy
                </>
              )}
            </span>
          </button>
          <p className="text-gray-400 text-sm text-center">
            When it finishes, Launch Lab opens in your browser. After that, open it
            any time by typing{" "}
            <code className="text-[#F6AE7A]">PearllerobotApp</code> in{" "}
            {platform === "windows" ? "PowerShell" : "a terminal"}. Already running?
          </p>
          <Button asChild className="w-full">
            <a href={LOCAL_URL} target="_blank" rel="noopener noreferrer">
              <ExternalLink className="w-4 h-4 mr-2" />
              Open Launch Lab
            </a>
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
};

export default UsageInstructionsModal;
