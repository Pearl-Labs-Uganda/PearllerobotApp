import React from "react";
import { useNavigate } from "react-router-dom";
import { ChevronsUpDown, Cloud, HardDrive, Lock, Plus, RefreshCw } from "lucide-react";
import PageHeader from "@/components/shell/PageHeader";
import DatasetPicker from "@/components/landing/DatasetPicker";
import RecordingModal from "@/components/landing/RecordingModal";
import { Button } from "@/components/ui/button";
import { useRobots } from "@/hooks/useRobots";
import { useDatasets } from "@/hooks/useDatasets";
import { useRecording } from "@/hooks/useRecording";
import { DatasetItem } from "@/lib/replayApi";
import { openHubViewer } from "@/lib/hubViewer";
import { cn } from "@/lib/utils";
import { driveBlocker, useDriveMethod } from "@/lib/controlMethods";

const since = (iso: string | null) => {
  if (!iso) return null;
  const days = Math.floor((Date.now() - new Date(iso).getTime()) / 86_400_000);
  if (Number.isNaN(days)) return null;
  if (days < 1) return "Today";
  if (days < 2) return "Yesterday";
  if (days < 30) return `${days} days ago`;
  return new Date(iso).toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" });
};

const SOURCE: Record<DatasetItem["source"], { label: string; icon: React.ElementType }> = {
  local: { label: "This computer", icon: HardDrive },
  hub: { label: "Hugging Face", icon: Cloud },
  both: { label: "Here and on the Hub", icon: Cloud },
};

/** Datasets: record new ones, open the ones you have. leLab kept this in one combobox. */
const Data = () => {
  const navigate = useNavigate();
  const { selectedRecord } = useRobots();
  const { datasets, loading, refresh } = useDatasets();
  const recording = useRecording(selectedRecord);
  const [method] = useDriveMethod();
  const blocker = driveBlocker(method, selectedRecord);

  const open = (item: DatasetItem) => {
    // Files on disk open in the local episode browser; Hub-only datasets have no
    // local videos, so they open in the Hub's dataset viewer.
    if (item.source === "local" || item.source === "both") {
      navigate(`/edit-dataset?dataset=${encodeURIComponent(item.repo_id)}`);
      return;
    }
    openHubViewer(item.repo_id, item.private);
  };

  return (
    <div className="lab-page">
      <main className="mx-auto max-w-7xl px-4">
        <PageHeader
          title="Datasets"
          subtitle="A dataset is a set of episodes, each one recorded try at your task. Record new episodes with the arm, then browse, trim and upload them."
          actions={
            <div data-tour="dataset-picker" className="flex flex-wrap items-center justify-end gap-2">
              {blocker && <span className="text-sm text-gray-400">{blocker} to record</span>}
              <DatasetPicker
                datasets={datasets}
                loading={loading}
                onPickExisting={open}
                onOpenCustom={(repoId) => openHubViewer(repoId, true)}
                onCreateNew={recording.openForNew}
              >
                <Button className="h-11 px-5" disabled={!!blocker}>
                  <Plus className="mr-1.5 h-4 w-4" />
                  Record new
                  <ChevronsUpDown className="ml-2 h-4 w-4 opacity-60" />
                </Button>
              </DatasetPicker>
              <Button variant="ghost" size="icon" onClick={refresh} aria-label="Refresh datasets" className="h-11 w-11">
                <RefreshCw className={cn("h-4 w-4", loading && "animate-spin")} />
              </Button>
            </div>
          }
        />

        {loading && datasets.length === 0 ? (
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {[0, 1, 2].map((i) => (
              <div key={i} className="glass h-28 animate-pulse rounded-3xl" />
            ))}
          </div>
        ) : datasets.length === 0 ? (
          <div className="glass rounded-[28px] px-6 py-12 text-center">
            <p className="font-display text-xl font-semibold text-white">No datasets yet</p>
            <p className="mx-auto mt-2 max-w-md text-gray-400">
              Press Record new, give the dataset a name, and drive the arm through your task a few times.
            </p>
          </div>
        ) : (
          <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {datasets.map((item) => {
              const [owner, name] = item.repo_id.includes("/") ? item.repo_id.split("/", 2) : ["", item.repo_id];
              const source = SOURCE[item.source];
              const when = since(item.last_modified);
              return (
                <li key={item.repo_id}>
                  <button
                    type="button"
                    onClick={() => open(item)}
                    className="glass group flex h-full w-full flex-col rounded-3xl p-4 text-left transition-transform duration-200 ease-out hover:-translate-y-0.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  >
                    <span className="flex items-start justify-between gap-3">
                      <span className="min-w-0">
                        <span className="block truncate font-display text-lg font-semibold text-white">{name}</span>
                        {owner && <span className="block truncate text-sm text-gray-400">{owner}</span>}
                      </span>
                      {item.private && <Lock className="mt-1 h-4 w-4 shrink-0 text-gray-500" aria-label="Private" />}
                    </span>
                    <span className="mt-auto flex items-center justify-between gap-2 pt-5 text-xs text-gray-400">
                      <span className="inline-flex items-center gap-1.5">
                        <source.icon className="h-3.5 w-3.5" />
                        {source.label}
                      </span>
                      {when && <span>{when}</span>}
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </main>
      <RecordingModal {...recording.modalProps} />
    </div>
  );
};

export default Data;
