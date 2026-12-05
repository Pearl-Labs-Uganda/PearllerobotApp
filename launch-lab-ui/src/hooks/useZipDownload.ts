import { useCallback, useRef, useState } from "react";
import { useApi } from "@/contexts/ApiContext";
import { useToast } from "@/hooks/use-toast";
import { PreparedDownload, formatBytes, saveFromUrl } from "@/lib/downloadsApi";

/**
 * Download a zip the helper builds on request: `busy` while it's being packed (a
 * big dataset takes a few seconds), then the browser saves it. Errors become a toast.
 */
export function useZipDownload() {
  const { baseUrl } = useApi();
  const { toast } = useToast();
  const [busy, setBusy] = useState(false);
  const running = useRef(false);

  const download = useCallback(
    async (prepare: () => Promise<PreparedDownload>) => {
      if (running.current) return;
      running.current = true;
      setBusy(true);
      try {
        const prepared = await prepare();
        saveFromUrl(`${baseUrl}${prepared.url}`);
        toast({ title: "Download started", description: `${prepared.filename} · ${formatBytes(prepared.size)}` });
      } catch (error) {
        const detail = (error as { detail?: string | null }).detail;
        toast({
          title: "Couldn't download",
          description: detail || (error instanceof Error ? error.message : String(error)),
          variant: "destructive",
        });
      } finally {
        running.current = false;
        setBusy(false);
      }
    },
    [baseUrl, toast],
  );

  return { busy, download };
}
