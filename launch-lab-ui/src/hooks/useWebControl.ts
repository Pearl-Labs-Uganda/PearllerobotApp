import { useCallback, useEffect, useRef, useState } from "react";
import { useApi } from "@/contexts/ApiContext";
import type { JointKey } from "@/lib/controlMethods";

export type Joints = Partial<Record<JointKey, number>>;

export interface ControlState {
  command: Record<JointKey, number>;
  limits: Record<JointKey, [number, number]>;
  speed: number;
  script: { running: boolean; index: number; length: number; loop: boolean };
}

export type ControlMessage =
  | { type: "velocity"; joints: Joints }
  | { type: "target"; joints: Joints }
  | { type: "speed"; value: number }
  | { type: "stop" }
  | { type: "script"; waypoints: { joints: Joints; duration: number }[]; loop: boolean };

/**
 * The live link to the follower for every browser method. The server streams the
 * command state ~10 times a second; held inputs must be re-sent (see `useHeldVelocity`)
 * or the arm stops on its own.
 */
export const useWebControl = () => {
  const { wsBaseUrl } = useApi();
  const wsRef = useRef<WebSocket | null>(null);
  const [connected, setConnected] = useState(false);
  const [state, setState] = useState<ControlState | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let closed = false;
    let retry: ReturnType<typeof setTimeout> | undefined;
    const open = () => {
      const ws = new WebSocket(`${wsBaseUrl}/ws/control`);
      wsRef.current = ws;
      ws.onopen = () => setConnected(true);
      ws.onmessage = (e) => {
        const msg = JSON.parse(e.data);
        if (msg.type === "state") {
          setState(msg as ControlState);
          setError(null);
        } else if (msg.type === "idle") {
          setState(null);
        } else if (msg.type === "error") {
          setError(msg.message);
        }
      };
      ws.onclose = () => {
        setConnected(false);
        if (!closed) retry = setTimeout(open, 1000);
      };
    };
    open();
    return () => {
      closed = true;
      clearTimeout(retry);
      const ws = wsRef.current;
      if (ws && ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ type: "stop" }));
      ws?.close();
    };
  }, [wsBaseUrl]);

  const send = useCallback((msg: ControlMessage) => {
    const ws = wsRef.current;
    if (ws && ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(msg));
  }, []);

  return { connected, state, error, send };
};

/**
 * Turns "these joints are held" into the stream the server expects: sent at once,
 * repeated every 80 ms while held, and a stop when everything is released.
 */
export const useHeldVelocity = (send: (msg: ControlMessage) => void) => {
  const held = useRef<Joints>({});
  const timer = useRef<ReturnType<typeof setInterval> | null>(null);

  const pump = useCallback(() => {
    if (Object.keys(held.current).length) send({ type: "velocity", joints: { ...held.current } });
  }, [send]);

  const update = useCallback(
    (joints: Joints) => {
      const had = Object.keys(held.current).length > 0;
      held.current = Object.fromEntries(Object.entries(joints).filter(([, v]) => v)) as Joints;
      const has = Object.keys(held.current).length > 0;
      if (has) {
        pump();
        if (!timer.current) timer.current = setInterval(pump, 80);
      } else {
        if (timer.current) clearInterval(timer.current);
        timer.current = null;
        if (had) send({ type: "stop" });
      }
    },
    [pump, send]
  );

  useEffect(
    () => () => {
      if (timer.current) clearInterval(timer.current);
    },
    []
  );

  return { held, update };
};
