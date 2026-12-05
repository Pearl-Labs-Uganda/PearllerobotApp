// @vitest-environment jsdom
import React, { act } from "react";
import { createRoot, Root } from "react-dom/client";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import JobCard from "./JobCard";
import type { JobRecord } from "@/lib/jobsApi";
import type { JobCheckpoint } from "@/lib/checkpointsApi";

const backend = vi.hoisted(() => ({
  checkpoints: [] as JobCheckpoint[],
  prepared: [] as { jobId: string; step: number }[],
}));
const download = vi.hoisted(() => vi.fn(async (prepare: () => Promise<unknown>) => void (await prepare())));

// One object for every render: a new fetcher each time would re-run the card's checkpoint loading forever.
const api = vi.hoisted(() => ({ baseUrl: "http://localhost:8000", fetchWithHeaders: () => {} }));
vi.mock("@/contexts/ApiContext", () => ({ useApi: () => api }));
vi.mock("@/lib/checkpointsApi", () => ({
  listJobCheckpoints: async () => backend.checkpoints,
}));
vi.mock("@/lib/downloadsApi", () => ({
  prepareCheckpointDownload: async (_b: string, _f: unknown, jobId: string, step: number) => {
    backend.prepared.push({ jobId, step });
    return { url: "/downloads/t", filename: "m.zip", size: 1 };
  },
}));
const zip = vi.hoisted(() => ({ busy: false }));
vi.mock("@/hooks/useZipDownload", () => ({ useZipDownload: () => ({ busy: zip.busy, download }) }));

const job = (over: Partial<JobRecord>): JobRecord =>
  ({
    id: "job-1",
    name: "act pick",
    state: "done",
    config: { dataset_repo_id: "me/pick", policy_type: "act" },
    output_dir: "/runs/job-1",
    started_at: 0,
    ended_at: 10,
    exit_code: 0,
    error_message: null,
    metrics: { current_step: 0, total_steps: 0 },
    runner: "local",
    hf_job_id: null,
    hf_flavor: null,
    hf_repo_id: null,
    hf_job_url: null,
    checkpoint_count: 1,
    ...over,
  }) as JobRecord;

let root: Root;
let container: HTMLDivElement;

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  backend.prepared = [];
  download.mockClear();
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

const render = async (j: JobRecord) => {
  await act(async () => {
    root.render(
      <MemoryRouter>
        <JobCard job={j} onStop={() => {}} onDelete={() => {}} onPlay={() => {}} />
      </MemoryRouter>,
    );
  });
};

test("downloads the checkpoint picked in the dropdown", async () => {
  backend.checkpoints = [
    { step: 1000, source: "local", ref: "/runs/job-1/checkpoints/001000/pretrained_model" },
    { step: 2000, source: "local", ref: "/runs/job-1/checkpoints/002000/pretrained_model" },
  ];
  await render(job({}));
  const button = container.querySelector<HTMLButtonElement>('button[aria-label="Download this checkpoint"]');
  expect(button).not.toBeNull();
  await act(async () => button!.click());
  expect(download).toHaveBeenCalledTimes(1);
  expect(backend.prepared).toEqual([{ jobId: "job-1", step: 2000 }]); // the latest is preselected
});

test("a checkpoint stored on Hugging Face links to the model's page there", async () => {
  backend.checkpoints = [{ step: 5000, source: "hub", ref: "me/policy@checkpoints/005000" }];
  await render(job({ runner: "hf_cloud", hf_repo_id: "me/policy", hf_job_url: "https://huggingface.co/jobs/x" }));
  expect(container.querySelector('button[aria-label="Download this checkpoint"]')).toBeNull();
  const link = container.querySelector<HTMLAnchorElement>('a[aria-label="Download from Hugging Face"]');
  expect(link?.href).toBe("https://huggingface.co/me/policy/tree/main");
});

test("no download while a run has no checkpoints yet", async () => {
  backend.checkpoints = [];
  await render(job({ state: "running", checkpoint_count: 0 }));
  expect(container.querySelector('[aria-label="Download this checkpoint"]')).toBeNull();
});
