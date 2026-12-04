import { Fetcher, apiRequest } from "./apiClient";
import { CameraRequest } from "./cameraConfig";

export interface StartInferenceRequest {
  follower_port: string;
  follower_config: string;
  policy_ref: string;
  task: string;
  cameras: Record<string, CameraRequest>;
  duration_s: number;
  /** Corrections: pause the model and take over with the leader arm (LeRobot's DAgger mode). */
  hil?: boolean;
  leader_port?: string;
  leader_config?: string;
  corrections_repo_id?: string;
}

export type HilPhase = "autonomous" | "paused" | "correcting";
export type HilCommand = "pause_resume" | "correction" | "upload" | "stop";

export interface InferenceStatus {
  inference_active: boolean;
  started_at: number | null;
  rollout_started_at: number | null;
  elapsed_s: number;
  rollout_elapsed_s: number;
  duration_s: number | null;
  policy_ref: string | null;
  log_path: string | null;
  exited?: boolean;
  exit_code?: number | null;
  hil?: boolean;
  hil_phase?: HilPhase | null;
  corrections_repo_id?: string | null;
}

export async function sendHilCommand(baseUrl: string, fetcher: Fetcher, command: HilCommand): Promise<void> {
  await apiRequest<{ success: boolean }>(baseUrl, fetcher, "/inference/hil", {
    method: "POST",
    body: { command },
    action: "Send correction command",
  });
}

export async function startInference(
  baseUrl: string,
  fetcher: Fetcher,
  request: StartInferenceRequest,
): Promise<{ message: string; log_path: string }> {
  return apiRequest<{ message: string; log_path: string }>(
    baseUrl,
    fetcher,
    "/start-inference",
    { method: "POST", body: request, action: "Start inference" },
  );
}

export async function stopInference(
  baseUrl: string,
  fetcher: Fetcher,
): Promise<{ message: string }> {
  return apiRequest<{ message: string }>(baseUrl, fetcher, "/stop-inference", {
    method: "POST",
    action: "Stop inference",
  });
}

export async function getInferenceStatus(
  baseUrl: string,
  fetcher: Fetcher,
  signal?: AbortSignal,
): Promise<InferenceStatus> {
  return apiRequest<InferenceStatus>(baseUrl, fetcher, "/inference-status", {
    signal,
    action: "Get inference status",
  });
}
