// @vitest-environment jsdom
import React, { act } from "react";
import { createRoot, Root } from "react-dom/client";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { useZipDownload } from "./useZipDownload";
import type { PreparedDownload } from "@/lib/downloadsApi";

const toast = vi.hoisted(() => vi.fn());
const api = vi.hoisted(() => ({ baseUrl: "http://localhost:8000", fetchWithHeaders: () => {} }));
vi.mock("@/contexts/ApiContext", () => ({ useApi: () => api }));
vi.mock("@/hooks/use-toast", () => ({ useToast: () => ({ toast }) }));

let hook: ReturnType<typeof useZipDownload>;
const Probe = () => {
  hook = useZipDownload();
  return <span data-busy={hook.busy ? "yes" : "no"} />;
};

let root: Root;
let container: HTMLDivElement;
let clicked: string[];

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  toast.mockReset();
  clicked = [];
  vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (this: HTMLAnchorElement) {
    clicked.push(this.href);
  });
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  act(() => root.render(<Probe />));
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.restoreAllMocks();
});

test("saves the prepared zip from the helper and says so", async () => {
  let finish!: (p: PreparedDownload) => void;
  const prepared = new Promise<PreparedDownload>((resolve) => (finish = resolve));

  let run!: Promise<void>;
  act(() => {
    run = hook.download(() => prepared);
  });
  expect(container.querySelector("span")?.dataset.busy).toBe("yes");

  await act(async () => {
    finish({ url: "/downloads/tok", filename: "pick.zip", size: 3_500_000 });
    await run;
  });

  expect(clicked).toEqual(["http://localhost:8000/downloads/tok"]);
  expect(document.querySelectorAll("a").length).toBe(0); // the temporary link is removed
  expect(toast).toHaveBeenCalledWith(
    expect.objectContaining({ title: "Download started", description: "pick.zip · 3.5 MB" }),
  );
  expect(container.querySelector("span")?.dataset.busy).toBe("no");
});

test("shows why it failed and saves nothing", async () => {
  await act(async () => {
    await hook.download(async () => {
      throw Object.assign(new Error("Download failed: 409"), { detail: "Stop the recording before downloading a dataset" });
    });
  });
  expect(clicked).toEqual([]);
  expect(toast).toHaveBeenCalledWith(
    expect.objectContaining({
      title: "Couldn't download",
      description: "Stop the recording before downloading a dataset",
      variant: "destructive",
    }),
  );
  expect(container.querySelector("span")?.dataset.busy).toBe("no");
});

test("a second press while preparing is ignored", async () => {
  const prepare = vi.fn(() => new Promise<PreparedDownload>(() => {}));
  act(() => {
    void hook.download(prepare);
  });
  act(() => {
    void hook.download(prepare);
  });
  expect(prepare).toHaveBeenCalledTimes(1);
});
