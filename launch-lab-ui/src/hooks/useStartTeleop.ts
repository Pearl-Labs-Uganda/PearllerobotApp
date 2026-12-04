import { useCallback, useState } from "react";
import { useNavigate } from "react-router-dom";
import { useApi } from "@/contexts/ApiContext";
import { useToast } from "@/hooks/use-toast";
import type { RobotRecord } from "@/hooks/useRobots";
import { methodInfo, type DriveMethod } from "@/lib/controlMethods";

/** Start driving the follower (leader arm or a browser method), then open the Drive screen. */
export const useStartTeleop = () => {
  const navigate = useNavigate();
  const { baseUrl, fetchWithHeaders } = useApi();
  const { toast } = useToast();
  const [starting, setStarting] = useState(false);

  const start = useCallback(
    async (robot: RobotRecord, method: DriveMethod = "leader", navigateTo = true) => {
      setStarting(true);
      try {
        const res = await fetchWithHeaders(`${baseUrl}/move-arm`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            leader_port: robot.leader_port,
            follower_port: robot.follower_port,
            leader_config: robot.leader_config,
            follower_config: robot.follower_config,
            method,
          }),
        });
        const data = await res.json();
        if (res.ok && data.success) {
          toast({
            title: method === "leader" ? "Driving" : `Driving with ${methodInfo(method).name.toLowerCase()}`,
            description: method === "leader" ? "The follower now copies the leader." : "Speed starts low. Stop the arm any time.",
          });
          if (navigateTo) navigate("/teleoperation");
          return true;
        } else {
          toast({
            title: "Couldn't start driving",
            description: data.message || "The arms didn't respond.",
            variant: "destructive",
          });
        }
      } catch {
        toast({
          title: "Launch Lab isn't running",
          description: "Start it on this computer, then try again.",
          variant: "destructive",
        });
      } finally {
        setStarting(false);
      }
      return false;
    },
    [baseUrl, fetchWithHeaders, navigate, toast]
  );

  return { start, starting };
};
