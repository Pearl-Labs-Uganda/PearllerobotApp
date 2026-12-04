import React, { useCallback, useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import VisualizerPanel from "@/components/control/VisualizerPanel";
import TeleopCameraPanel from "@/components/control/TeleopCameraPanel";
import ControlDeck from "@/components/control/ControlDeck";
import { useToast } from "@/hooks/use-toast";
import { useApi } from "@/contexts/ApiContext";
import { useRobots } from "@/hooks/useRobots";
import { useStartTeleop } from "@/hooks/useStartTeleop";
import { driveBlocker, useDriveMethod, type DriveMethod } from "@/lib/controlMethods";

const TeleoperationPage = () => {
  const navigate = useNavigate();
  const { toast } = useToast();
  const { baseUrl, fetchWithHeaders } = useApi();
  const { selectedName, selectedRecord } = useRobots();
  const { start } = useStartTeleop();
  const [method] = useDriveMethod();
  // The method this session was started with; changes when the dock's Method button switches it.
  const [sessionMethod, setSessionMethod] = useState<DriveMethod | null>(null);

  // Stop teleoperation exactly once, however the user leaves, so the back
  // button, an in-app link, and the unmount safety net can't double-stop or
  // double-toast.
  const stoppedRef = useRef(false);
  const stopTeleoperation = useCallback(async () => {
    if (stoppedRef.current) return;
    stoppedRef.current = true;
    try {
      const res = await fetchWithHeaders(`${baseUrl}/stop-teleoperation`, {
        method: "POST",
      });
      const data = await res.json();
      if (data?.success) {
        toast({
          title: "Teleoperation stopped",
          description: "The arm was disconnected cleanly.",
        });
      }
    } catch {
      /* best-effort */
    }
  }, [baseUrl, fetchWithHeaders, toast]);

  // Cover every exit path so a session can't keep running and block the next
  // start with "already active":
  //   - the back button awaits stopTeleoperation() then navigates (below);
  //   - any other in-app navigation unmounts this component → stop via cleanup;
  //   - a browser-level leave (URL change, reload, tab close) never runs React
  //     cleanup, so `pagehide` fires a keepalive stop that survives the unload
  //     and stashes a flag the next page reads to confirm the clean disconnect.
  //     It uses a bare fetch (no JSON Content-Type) so the request stays a CORS
  //     "simple request" and isn't dropped to a preflight mid-unload.
  useEffect(() => {
    const handlePageHide = () => {
      try {
        sessionStorage.setItem("lelab:teleop-stopped", "1");
      } catch {
        /* sessionStorage may be unavailable; the stop below still runs */
      }
      fetch(`${baseUrl}/stop-teleoperation`, {
        method: "POST",
        keepalive: true,
      }).catch(() => {});
    };
    window.addEventListener("pagehide", handlePageHide);

    return () => {
      window.removeEventListener("pagehide", handlePageHide);
      stopTeleoperation();
    };
  }, [baseUrl, stopTeleoperation]);

  // Learn which method the running session uses.
  useEffect(() => {
    fetchWithHeaders(`${baseUrl}/teleoperation-status`)
      .then((r) => r.json())
      .then((d) => setSessionMethod((d?.method as DriveMethod) ?? "leader"))
      .catch(() => setSessionMethod("leader"));
  }, [baseUrl, fetchWithHeaders]);

  // Picking another method in the dock restarts the session with it, on this screen.
  const switching = useRef(false);
  useEffect(() => {
    if (!sessionMethod || method === sessionMethod || switching.current || !selectedRecord) return;
    if (driveBlocker(method, selectedRecord)) return;
    switching.current = true;
    (async () => {
      try {
        await fetchWithHeaders(`${baseUrl}/stop-teleoperation`, { method: "POST" });
        stoppedRef.current = false;
        if (await start(selectedRecord, method, false)) setSessionMethod(method);
        else navigate("/");
      } finally {
        switching.current = false;
      }
    })();
  }, [method, sessionMethod, selectedRecord, baseUrl, fetchWithHeaders, start, navigate]);

  const handleGoBack = async () => {
    await stopTeleoperation();
    navigate("/");
  };

  return (
    <div className="lab-page">
      <main className="mx-auto max-w-7xl px-3 pt-3 sm:px-4">
        <VisualizerPanel
          onGoBack={handleGoBack}
          className="lg:h-[calc(100dvh-10.5rem)] lg:min-h-[32rem]"
          rightSlot={
            sessionMethod && sessionMethod !== "leader" ? (
              <ControlDeck method={sessionMethod} robotName={selectedName} className="h-full" />
            ) : (
              <TeleopCameraPanel />
            )
          }
        />
      </main>
    </div>
  );
};

export default TeleoperationPage;
