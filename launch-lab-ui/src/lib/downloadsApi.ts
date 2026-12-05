import { Fetcher, apiRequest } from "./apiClient";

/** A zip the local helper has built, waiting behind a one-time link. */
export interface PreparedDownload {
  /** Path on the helper, e.g. /downloads/<token>. */
  url: string;
  filename: string;
  size: number;
}

/** Zip a dataset on this computer for saving. */
export const prepareDatasetDownload = (baseUrl: string, fetcher: Fetcher, repoId: string) =>
  apiRequest<PreparedDownload>(baseUrl, fetcher, "/downloads/dataset", {
    method: "POST",
    body: { repo_id: repoId },
    action: "Download",
  });

/** Zip one checkpoint of a training run (its pretrained_model folder) for saving. */
export const prepareCheckpointDownload = (baseUrl: string, fetcher: Fetcher, jobId: string, step: number) =>
  apiRequest<PreparedDownload>(baseUrl, fetcher, "/downloads/checkpoint", {
    method: "POST",
    body: { job_id: jobId, step },
    action: "Download",
  });

/** Let the browser save `href`. The helper answers with an attachment, so the page stays put. */
export function saveFromUrl(href: string): void {
  const link = document.createElement("a");
  link.href = href;
  link.rel = "noopener";
  link.style.display = "none";
  document.body.appendChild(link);
  link.click();
  link.remove();
}

export function formatBytes(bytes: number): string {
  if (bytes < 1000) return `${bytes} B`;
  const units = ["KB", "MB", "GB", "TB"];
  let value = bytes;
  let unit = -1;
  while (value >= 1000 && unit < units.length - 1) {
    value /= 1000;
    unit += 1;
  }
  return `${value >= 100 ? Math.round(value) : value.toFixed(1)} ${units[unit]}`;
}
