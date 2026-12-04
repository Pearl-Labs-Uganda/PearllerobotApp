import React, { useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import {
  ArrowUpRight,
  Cloud,
  Download,
  HardDrive,
  Loader2,
  LogOut,
  MessageSquare,
  Plus,
  Search,
  Share2,
  Trash2,
} from "lucide-react";
import PageHeader from "@/components/shell/PageHeader";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { useApi } from "@/contexts/ApiContext";
import { useToast } from "@/hooks/use-toast";
import { listLocalDatasets, type DatasetItem } from "@/lib/replayApi";
import { openHubViewer } from "@/lib/hubViewer";
import { isHostedSpace } from "@/lib/isHostedSpace";
import { cn } from "@/lib/utils";
import {
  WEBSITE_URL,
  countDownload,
  createPost,
  createReply,
  explainError,
  explainReadError,
  removeDataset,
  removePost,
  removeReply,
  shareDatasetFile,
  shareHubDataset,
  signIn,
  signOut,
  watchDatasets,
  watchPosts,
  watchReplies,
  watchUser,
  type DatasetMeta,
  type Post,
  type Reply,
  type SharedDataset,
  type User,
} from "@/lib/community";

const LOCAL = !isHostedSpace();
const NAME_RE = /^[A-Za-z0-9._-]+$/;
const HUB_RE = /^[A-Za-z0-9][A-Za-z0-9._-]*\/[A-Za-z0-9][A-Za-z0-9._-]*$/;

const since = (d: Date | null) => {
  if (!d) return "Just now";
  const days = Math.floor((Date.now() - d.getTime()) / 86_400_000);
  if (days < 1) return "Today";
  if (days < 2) return "Yesterday";
  if (days < 30) return `${days} days ago`;
  return d.toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" });
};

const mb = (bytes: number) => (bytes >= 1e9 ? `${(bytes / 1e9).toFixed(1)} GB` : `${Math.max(1, Math.round(bytes / 1e6))} MB`);

const slug = (s: string) =>
  s
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 60) || "shared_dataset";

const Avatar: React.FC<{ name: string; photo: string | null; size?: number }> = ({ name, photo, size = 24 }) =>
  photo ? (
    <img src={photo} alt="" referrerPolicy="no-referrer" className="shrink-0 rounded-full" style={{ width: size, height: size }} />
  ) : (
    <span
      aria-hidden
      className="grid shrink-0 place-items-center rounded-full bg-orange-500/20 font-semibold text-orange-300"
      style={{ width: size, height: size, fontSize: size * 0.45 }}
    >
      {name.slice(0, 1).toUpperCase()}
    </span>
  );

// ── account ─────────────────────────────────────────────────────────────────

const useAccount = () => {
  const [user, setUser] = useState<User | null | undefined>(undefined);
  const [domainBlocked, setDomainBlocked] = useState(false);
  const { toast } = useToast();
  useEffect(() => watchUser(setUser), []);
  const login = async () => {
    try {
      await signIn();
    } catch (e) {
      const msg = explainError(e);
      if (msg === "unauthorized-domain") setDomainBlocked(true);
      else if (msg) toast({ title: "Couldn't sign in", description: msg, variant: "destructive" });
    }
  };
  return { user, login, domainBlocked };
};

const AccountChip: React.FC<{ user: User | null | undefined; onSignIn: () => void }> = ({ user, onSignIn }) => {
  if (user === undefined) return <div className="h-11 w-32 animate-pulse rounded-full bg-white/5" />;
  if (!user)
    return (
      <Button onClick={onSignIn} variant="outline" className="h-11 rounded-full px-5">
        Sign in with Google
      </Button>
    );
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          className="glass-chip flex h-11 items-center gap-2 rounded-full pl-1.5 pr-4 text-sm text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          <Avatar name={user.displayName || "?"} photo={user.photoURL} size={32} />
          <span className="max-w-[10rem] truncate">{user.displayName || "Signed in"}</span>
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DropdownMenuItem onClick={() => signOut()}>
          <LogOut className="mr-2 h-4 w-4" />
          Sign out
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
};

// ── datasets ────────────────────────────────────────────────────────────────

const Stat: React.FC<{ children: React.ReactNode }> = ({ children }) => (
  <span className="rounded-full bg-white/5 px-2.5 py-1 text-xs text-gray-300">{children}</span>
);

const DatasetCard: React.FC<{ item: SharedDataset; user: User | null | undefined }> = ({ item, user }) => {
  const { baseUrl, fetchWithHeaders } = useApi();
  const { toast } = useToast();
  const navigate = useNavigate();
  const [busy, setBusy] = useState(false);
  const mine = user?.uid === item.owner_uid;

  const addToMine = async () => {
    if (!item.download_url) return;
    setBusy(true);
    try {
      const res = await fetchWithHeaders(`${baseUrl}/community/import`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ url: item.download_url, name: slug(item.title) }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.detail || "The download failed.");
      countDownload(item.id);
      toast({ title: "Added to your datasets", description: `Saved as ${data.repo_id}. Open it from Data.` });
      navigate(`/edit-dataset?dataset=${encodeURIComponent(data.repo_id)}`);
    } catch (e) {
      toast({ title: "Couldn't add it", description: e instanceof Error ? e.message : String(e), variant: "destructive" });
    } finally {
      setBusy(false);
    }
  };

  const remove = async () => {
    if (!window.confirm(`Remove "${item.title}" from the community? People who already have it keep their copy.`)) return;
    try {
      await removeDataset(item);
    } catch (e) {
      toast({ title: "Couldn't remove it", description: explainError(e), variant: "destructive" });
    }
  };

  return (
    <li className="glass flex flex-col rounded-3xl p-4">
      <div className="flex items-start justify-between gap-3">
        <h3 className="min-w-0 font-display text-lg font-semibold leading-snug text-white">{item.title}</h3>
        {item.source === "hub" ? (
          <Cloud className="mt-1 h-4 w-4 shrink-0 text-gray-500" aria-label="On Hugging Face" />
        ) : (
          <HardDrive className="mt-1 h-4 w-4 shrink-0 text-gray-500" aria-label="Stored with the community" />
        )}
      </div>
      <div className="mt-1.5 flex items-center gap-2 text-sm text-gray-400">
        <Avatar name={item.owner_name} photo={item.owner_photo} size={20} />
        <span className="truncate">{item.owner_name}</span>
        <span className="shrink-0 text-gray-500">{since(item.created_at)}</span>
      </div>
      {item.task && <p className="mt-3 line-clamp-2 text-sm text-gray-200">{item.task}</p>}
      {item.description && <p className="mt-1.5 line-clamp-3 text-sm text-gray-400">{item.description}</p>}
      <div className="mt-3 flex flex-wrap gap-1.5">
        {item.episodes > 0 && <Stat>{item.episodes} episodes</Stat>}
        {item.fps ? <Stat>{item.fps} fps</Stat> : null}
        {item.cameras?.length > 0 && <Stat>{item.cameras.join(", ")}</Stat>}
        {item.size_bytes > 0 && <Stat>{mb(item.size_bytes)}</Stat>}
        {item.robot_type && item.robot_type !== "unknown" && <Stat>{item.robot_type.replace(/_/g, " ")}</Stat>}
      </div>
      <div className="mt-auto flex items-center justify-between gap-2 pt-4">
        <span className="text-xs text-gray-500">
          {item.downloads} {item.downloads === 1 ? "download" : "downloads"}
        </span>
        <div className="flex items-center gap-1">
          {mine && (
            <Button variant="ghost" size="icon" onClick={remove} aria-label={`Remove ${item.title}`} className="h-9 w-9 text-gray-400 hover:text-red-300">
              <Trash2 className="h-4 w-4" />
            </Button>
          )}
          {item.source === "hub" && item.hub_repo_id ? (
            <Button
              variant="outline"
              className="h-9 rounded-full px-4"
              onClick={() => {
                countDownload(item.id);
                openHubViewer(item.hub_repo_id!, false);
              }}
            >
              Open on Hugging Face
              <ArrowUpRight className="ml-1.5 h-3.5 w-3.5" />
            </Button>
          ) : LOCAL ? (
            <Button onClick={addToMine} disabled={busy} className="h-9 rounded-full bg-orange-500 px-4 font-semibold text-[#002D5B] hover:bg-orange-400">
              {busy ? <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" /> : <Download className="mr-1.5 h-3.5 w-3.5" />}
              {busy ? "Adding…" : "Add to my datasets"}
            </Button>
          ) : (
            <Button asChild variant="outline" className="h-9 rounded-full px-4">
              <a href={item.download_url ?? undefined} onClick={() => countDownload(item.id)}>
                <Download className="mr-1.5 h-3.5 w-3.5" />
                Download
              </a>
            </Button>
          )}
        </div>
      </div>
    </li>
  );
};

interface Summary {
  robot_type: string;
  fps: number | null;
  episodes: number;
  frames: number;
  cameras: string[];
  tasks: string[];
  size_bytes: number;
  shareable: boolean;
  limit_bytes: number;
}

const ShareDialog: React.FC<{ open: boolean; onOpenChange: (o: boolean) => void; user: User }> = ({ open, onOpenChange, user }) => {
  const { baseUrl, fetchWithHeaders } = useApi();
  const { toast } = useToast();
  const [source, setSource] = useState<"local" | "hub">(LOCAL ? "local" : "hub");
  const [local, setLocal] = useState<DatasetItem[]>([]);
  const [repoId, setRepoId] = useState("");
  const [summary, setSummary] = useState<Summary | null>(null);
  const [summaryError, setSummaryError] = useState<string | null>(null);
  const [title, setTitle] = useState("");
  const [task, setTask] = useState("");
  const [description, setDescription] = useState("");
  const [phase, setPhase] = useState<null | "packing" | "uploading" | "listing">(null);
  const [progress, setProgress] = useState(0);

  useEffect(() => {
    if (!open || !LOCAL) return;
    listLocalDatasets(baseUrl, fetchWithHeaders)
      .then(setLocal)
      .catch(() => setLocal([]));
  }, [open, baseUrl, fetchWithHeaders]);

  useEffect(() => {
    setSummary(null);
    setSummaryError(null);
    if (source !== "local" || !repoId) return;
    let cancelled = false;
    fetchWithHeaders(`${baseUrl}/community/dataset-summary?repo_id=${encodeURIComponent(repoId)}`)
      .then(async (r) => {
        const d = await r.json();
        if (!r.ok) throw new Error(d.detail);
        return d as Summary;
      })
      .then((s) => {
        if (cancelled) return;
        setSummary(s);
        setTitle((t) => t || repoId.split("/").pop()!.replace(/[_-]+/g, " "));
        setTask((t) => t || s.tasks[0] || "");
      })
      .catch((e) => !cancelled && setSummaryError(e instanceof Error ? e.message : String(e)));
    return () => {
      cancelled = true;
    };
  }, [source, repoId, baseUrl, fetchWithHeaders]);

  const reset = () => {
    setRepoId("");
    setTitle("");
    setTask("");
    setDescription("");
    setPhase(null);
    setProgress(0);
  };

  const valid =
    title.trim().length > 0 &&
    title.length <= 120 &&
    task.length <= 300 &&
    description.length <= 2000 &&
    (source === "local" ? !!summary?.shareable : HUB_RE.test(repoId.trim()));

  const share = async () => {
    const meta: DatasetMeta = {
      title: title.trim(),
      description: description.trim(),
      task: task.trim(),
      robot_type: summary?.robot_type ?? "so101_follower",
      fps: summary?.fps ?? null,
      episodes: summary?.episodes ?? 0,
      frames: summary?.frames ?? 0,
      cameras: summary?.cameras ?? [],
      size_bytes: summary?.size_bytes ?? 0,
    };
    try {
      if (source === "hub") {
        setPhase("listing");
        await shareHubDataset(user, meta, repoId.trim());
      } else {
        setPhase("packing");
        const res = await fetchWithHeaders(`${baseUrl}/community/package?repo_id=${encodeURIComponent(repoId)}`);
        if (!res.ok) throw new Error((await res.json()).detail || "Couldn't pack the dataset.");
        const zip = await res.blob();
        setPhase("uploading");
        await shareDatasetFile(user, meta, zip, setProgress);
      }
      toast({ title: "Shared with the community", description: `${meta.title} is listed now.` });
      reset();
      onOpenChange(false);
    } catch (e) {
      setPhase(null);
      toast({ title: "Couldn't share it", description: explainError(e), variant: "destructive" });
    }
  };

  const busy = phase !== null;

  return (
    <Dialog open={open} onOpenChange={(o) => !busy && onOpenChange(o)}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-[560px]">
        <DialogHeader>
          <DialogTitle className="font-display text-xl">Share a dataset</DialogTitle>
          <DialogDescription>
            Anyone can see and download what you share. Your Google name and photo show beside it.
          </DialogDescription>
        </DialogHeader>

        <div role="tablist" aria-label="Where the dataset is" className="grid grid-cols-2 gap-1 rounded-full bg-white/5 p-1">
          {(
            [
              ["local", "From this computer"],
              ["hub", "On Hugging Face"],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              role="tab"
              aria-selected={source === id}
              disabled={busy || (id === "local" && !LOCAL)}
              onClick={() => {
                setSource(id);
                setRepoId("");
              }}
              className={cn(
                "h-9 rounded-full text-sm font-medium transition-colors disabled:opacity-40",
                source === id ? "bg-orange-500 text-[#002D5B]" : "text-gray-300 hover:text-white"
              )}
            >
              {label}
            </button>
          ))}
        </div>

        <div className="space-y-4">
          {source === "local" ? (
            <label className="block space-y-1.5">
              <span className="text-sm font-medium text-gray-300">Dataset</span>
              <select
                value={repoId}
                onChange={(e) => setRepoId(e.target.value)}
                disabled={busy}
                className="h-11 w-full rounded-xl border border-white/10 bg-white/5 px-3 text-white"
              >
                <option value="">{local.length ? "Choose one you recorded" : "No datasets on this computer yet"}</option>
                {local.map((d) => (
                  <option key={d.repo_id} value={d.repo_id}>
                    {d.repo_id}
                  </option>
                ))}
              </select>
              {summary && (
                <span className="flex flex-wrap gap-1.5 pt-1">
                  <Stat>{summary.episodes} episodes</Stat>
                  {summary.fps && <Stat>{summary.fps} fps</Stat>}
                  {summary.cameras.length > 0 && <Stat>{summary.cameras.join(", ")}</Stat>}
                  <Stat>{mb(summary.size_bytes)}</Stat>
                </span>
              )}
              {summary && !summary.shareable && (
                <span className="block text-sm text-amber-300">
                  It's {mb(summary.size_bytes)}; shared datasets can be up to {mb(summary.limit_bytes)}. Upload it to
                  Hugging Face from Data and link it instead.
                </span>
              )}
              {summaryError && <span className="block text-sm text-red-300">{summaryError}</span>}
            </label>
          ) : (
            <label className="block space-y-1.5">
              <span className="text-sm font-medium text-gray-300">Hugging Face dataset</span>
              <Input value={repoId} onChange={(e) => setRepoId(e.target.value)} placeholder="your-name/dataset-name" disabled={busy} />
              {repoId && !HUB_RE.test(repoId.trim()) && <span className="block text-sm text-gray-400">Use the form owner/name.</span>}
            </label>
          )}

          <label className="block space-y-1.5">
            <span className="text-sm font-medium text-gray-300">Title</span>
            <Input value={title} onChange={(e) => setTitle(e.target.value)} maxLength={120} placeholder="Pick up the red block" disabled={busy} />
          </label>
          <label className="block space-y-1.5">
            <span className="text-sm font-medium text-gray-300">Task</span>
            <Input value={task} onChange={(e) => setTask(e.target.value)} maxLength={300} placeholder="What the arm does in each episode" disabled={busy} />
          </label>
          <label className="block space-y-1.5">
            <span className="text-sm font-medium text-gray-300">Notes</span>
            <textarea
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              maxLength={2000}
              rows={3}
              placeholder="Set-up, lighting, anything that helps someone train on it"
              disabled={busy}
              className="w-full rounded-xl border border-white/10 bg-white/5 px-3 py-2 text-white placeholder:text-gray-500"
            />
          </label>
        </div>

        {phase && (
          <div className="space-y-1.5" role="status" aria-live="polite">
            <p className="text-sm text-gray-300">
              {phase === "packing" ? "Packing the dataset…" : phase === "uploading" ? `Uploading ${Math.round(progress * 100)}%` : "Listing it…"}
            </p>
            <div className="h-1.5 overflow-hidden rounded-full bg-white/10">
              <div
                className={cn("h-full rounded-full bg-orange-500 transition-[width]", phase !== "uploading" && "w-1/3 animate-pulse")}
                style={phase === "uploading" ? { width: `${Math.max(progress * 100, 3)}%` } : undefined}
              />
            </div>
          </div>
        )}

        <div className="flex justify-end gap-2 pt-2">
          <Button variant="ghost" onClick={() => onOpenChange(false)} disabled={busy} className="rounded-full">
            Cancel
          </Button>
          <Button onClick={share} disabled={!valid || busy} className="rounded-full bg-orange-500 px-6 font-semibold text-[#002D5B] hover:bg-orange-400">
            <Share2 className="mr-2 h-4 w-4" />
            Share
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
};

const DatasetsTab: React.FC<{ user: User | null | undefined; onSignIn: () => void }> = ({ user, onSignIn }) => {
  const [items, setItems] = useState<SharedDataset[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [sharing, setSharing] = useState(false);

  useEffect(() => watchDatasets(setItems, (e) => setError(explainReadError(e))), []);

  const shown = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!items || !q) return items;
    return items.filter((i) => [i.title, i.task, i.description, i.owner_name].some((t) => t?.toLowerCase().includes(q)));
  }, [items, search]);

  return (
    <section aria-label="Shared datasets">
      <div className="mb-4 flex flex-wrap items-center gap-2">
        <label className="glass-chip flex h-11 min-w-0 flex-1 items-center gap-2 rounded-full px-4 sm:max-w-sm">
          <Search className="h-4 w-4 shrink-0 text-gray-400" />
          <span className="sr-only">Search datasets</span>
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search by task or name"
            className="min-w-0 flex-1 bg-transparent text-sm text-white outline-none placeholder:text-gray-500"
          />
        </label>
        <Button
          onClick={() => (user ? setSharing(true) : onSignIn())}
          className="ml-auto h-11 rounded-full bg-orange-500 px-5 font-semibold text-[#002D5B] hover:bg-orange-400"
        >
          <Plus className="mr-1.5 h-4 w-4" />
          Share a dataset
        </Button>
      </div>

      {error ? (
        <div className="glass rounded-[28px] px-6 py-10 text-center text-gray-300">{error}</div>
      ) : shown === null ? (
        <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {[0, 1, 2].map((i) => (
            <li key={i} className="glass h-48 animate-pulse rounded-3xl" />
          ))}
        </ul>
      ) : shown.length === 0 ? (
        <div className="glass rounded-[28px] px-6 py-12 text-center">
          <p className="font-display text-xl font-semibold text-white">{search ? "Nothing matches that" : "No datasets shared yet"}</p>
          <p className="mx-auto mt-2 max-w-md text-gray-400">
            {search ? "Try another word from the task." : "Record a few episodes, then share them here so others can train on them."}
          </p>
        </div>
      ) : (
        <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {shown.map((item) => (
            <DatasetCard key={item.id} item={item} user={user} />
          ))}
        </ul>
      )}
      {user && <ShareDialog open={sharing} onOpenChange={setSharing} user={user} />}
    </section>
  );
};

// ── discussions ─────────────────────────────────────────────────────────────

const Thread: React.FC<{ post: Post; user: User | null | undefined }> = ({ post, user }) => {
  const [replies, setReplies] = useState<Reply[] | null>(null);
  const [text, setText] = useState("");
  const [sending, setSending] = useState(false);
  const { toast } = useToast();

  useEffect(() => watchReplies(post.id, setReplies, () => setReplies([])), [post.id]);

  const send = async () => {
    if (!user || !text.trim()) return;
    setSending(true);
    try {
      await createReply(user, post.id, text);
      setText("");
    } catch (e) {
      toast({ title: "Couldn't reply", description: explainError(e), variant: "destructive" });
    } finally {
      setSending(false);
    }
  };

  return (
    <div className="mt-4 space-y-3 border-t border-white/10 pt-4">
      {replies === null ? (
        <Loader2 className="h-4 w-4 animate-spin text-gray-400" />
      ) : (
        replies.map((r) => (
          <div key={r.id} className="flex gap-3">
            <Avatar name={r.owner_name} photo={r.owner_photo} size={28} />
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-2 text-sm">
                <span className="font-medium text-white">{r.owner_name}</span>
                <span className="text-gray-500">{since(r.created_at)}</span>
                {user?.uid === r.owner_uid && (
                  <button
                    type="button"
                    onClick={() => removeReply(post.id, r.id).catch(() => {})}
                    className="ml-auto text-gray-500 hover:text-red-300"
                    aria-label="Delete reply"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                )}
              </div>
              <p className="whitespace-pre-wrap break-words text-sm text-gray-300">{r.body}</p>
            </div>
          </div>
        ))
      )}
      {user ? (
        <div className="flex items-end gap-2">
          <textarea
            value={text}
            onChange={(e) => setText(e.target.value)}
            maxLength={3000}
            rows={1}
            placeholder="Write a reply"
            onKeyDown={(e) => {
              if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) send();
            }}
            className="min-h-[44px] flex-1 resize-y rounded-2xl border border-white/10 bg-white/5 px-3 py-2.5 text-base text-white placeholder:text-gray-500 sm:text-sm"
          />
          <Button onClick={send} disabled={!text.trim() || sending} className="h-11 rounded-full bg-orange-500 px-5 font-semibold text-[#002D5B] hover:bg-orange-400">
            Reply
          </Button>
        </div>
      ) : (
        <p className="text-sm text-gray-500">Sign in to reply.</p>
      )}
    </div>
  );
};

const DiscussionsTab: React.FC<{ user: User | null | undefined; onSignIn: () => void }> = ({ user, onSignIn }) => {
  const [posts, setPosts] = useState<Post[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const [posting, setPosting] = useState(false);
  const { toast } = useToast();

  useEffect(() => watchPosts(setPosts, (e) => setError(explainReadError(e))), []);

  const post = async () => {
    if (!user) return;
    setPosting(true);
    try {
      const ref = await createPost(user, title, body);
      setTitle("");
      setBody("");
      setOpen(ref.id);
    } catch (e) {
      toast({ title: "Couldn't post", description: explainError(e), variant: "destructive" });
    } finally {
      setPosting(false);
    }
  };

  return (
    <section aria-label="Discussions" className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_22rem] lg:items-start">
      <div className="space-y-3 lg:order-1">
        {error ? (
          <div className="glass rounded-[28px] px-6 py-10 text-center text-gray-300">{error}</div>
        ) : posts === null ? (
          [0, 1].map((i) => <div key={i} className="glass h-28 animate-pulse rounded-3xl" />)
        ) : posts.length === 0 ? (
          <div className="glass rounded-[28px] px-6 py-12 text-center">
            <p className="font-display text-xl font-semibold text-white">No discussions yet</p>
            <p className="mx-auto mt-2 max-w-md text-gray-400">Ask about a set-up, a training run or a dataset. Someone has probably hit it too.</p>
          </div>
        ) : (
          posts.map((p) => {
            const expanded = open === p.id;
            return (
              <article key={p.id} className="glass rounded-3xl p-5">
                <div className="flex items-start gap-3">
                  <Avatar name={p.owner_name} photo={p.owner_photo} size={36} />
                  <div className="min-w-0 flex-1">
                    <h3 className="font-display text-lg font-semibold leading-snug text-white">{p.title}</h3>
                    <p className="text-sm text-gray-400">
                      {p.owner_name} <span className="text-gray-500">{since(p.created_at)}</span>
                    </p>
                  </div>
                  {user?.uid === p.owner_uid && (
                    <Button
                      variant="ghost"
                      size="icon"
                      aria-label="Delete discussion"
                      className="h-9 w-9 text-gray-400 hover:text-red-300"
                      onClick={() => window.confirm("Delete this discussion and its replies?") && removePost(p.id).catch(() => {})}
                    >
                      <Trash2 className="h-4 w-4" />
                    </Button>
                  )}
                </div>
                <p className={cn("mt-3 whitespace-pre-wrap break-words text-gray-300", !expanded && "line-clamp-3")}>{p.body}</p>
                <button
                  type="button"
                  aria-expanded={expanded}
                  onClick={() => setOpen(expanded ? null : p.id)}
                  className="mt-3 inline-flex items-center gap-1.5 rounded-full py-1 text-sm font-medium text-orange-400 hover:text-orange-300"
                >
                  <MessageSquare className="h-4 w-4" />
                  {expanded ? "Hide replies" : p.reply_count ? `${p.reply_count} ${p.reply_count === 1 ? "reply" : "replies"}` : "Reply"}
                </button>
                {expanded && <Thread post={p} user={user} />}
              </article>
            );
          })
        )}
      </div>

      <aside className="glass rounded-3xl p-5 lg:sticky lg:top-24 lg:order-2">
        <h2 className="font-display text-lg font-semibold text-white">Start a discussion</h2>
        {user ? (
          <div className="mt-3 space-y-3">
            <Input value={title} onChange={(e) => setTitle(e.target.value)} maxLength={140} placeholder="What's it about?" />
            <textarea
              value={body}
              onChange={(e) => setBody(e.target.value)}
              maxLength={5000}
              rows={5}
              placeholder="Your arm, what you tried, what happened"
              className="w-full rounded-2xl border border-white/10 bg-white/5 px-3 py-2.5 text-base text-white placeholder:text-gray-500 sm:text-sm"
            />
            <Button
              onClick={post}
              disabled={!title.trim() || !body.trim() || posting}
              className="h-11 w-full rounded-full bg-orange-500 font-semibold text-[#002D5B] hover:bg-orange-400"
            >
              {posting ? "Posting…" : "Post"}
            </Button>
          </div>
        ) : (
          <div className="mt-2 space-y-3">
            <p className="text-sm text-gray-400">Sign in to ask a question or share what worked.</p>
            <Button onClick={onSignIn} variant="outline" className="h-11 w-full rounded-full">
              Sign in with Google
            </Button>
          </div>
        )}
      </aside>
    </section>
  );
};

// ── page ────────────────────────────────────────────────────────────────────

const Community: React.FC = () => {
  const [tab, setTab] = useState<"datasets" | "discussions">("datasets");
  const { user, login, domainBlocked } = useAccount();
  const localhostUrl = `http://localhost:${window.location.port || "8000"}/community`;

  return (
    <div className="lab-page">
      <main className="mx-auto max-w-7xl px-4">
        <PageHeader
          title="Community"
          subtitle="Datasets and questions from people building with Pearl Labs arms. Share what you've recorded and train on what others share."
          actions={<AccountChip user={user} onSignIn={login} />}
        />

        {domainBlocked && (
          <div className="glass mb-4 flex flex-wrap items-center justify-between gap-3 rounded-3xl px-5 py-4" role="alert">
            <p className="text-sm text-gray-300">Google sign-in works when Launch Lab is opened at localhost.</p>
            <Button asChild variant="outline" className="h-10 rounded-full">
              <a href={localhostUrl}>Open the community at localhost</a>
            </Button>
          </div>
        )}

        <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
          <div role="tablist" aria-label="Community" className="glass-chip inline-flex rounded-full p-1">
            {(
              [
                ["datasets", "Datasets"],
                ["discussions", "Discussions"],
              ] as const
            ).map(([id, label]) => (
              <button
                key={id}
                type="button"
                role="tab"
                aria-selected={tab === id}
                onClick={() => setTab(id)}
                className={cn(
                  "h-10 rounded-full px-5 text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                  tab === id ? "bg-orange-500 text-[#002D5B]" : "text-gray-300 hover:text-white"
                )}
              >
                {label}
              </button>
            ))}
          </div>
          <a
            href={WEBSITE_URL}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1 rounded-full px-2 py-1 text-sm text-gray-400 hover:text-orange-400"
          >
            Pearl Labs website
            <ArrowUpRight className="h-3.5 w-3.5" />
          </a>
        </div>

        {tab === "datasets" ? <DatasetsTab user={user} onSignIn={login} /> : <DiscussionsTab user={user} onSignIn={login} />}
      </main>
    </div>
  );
};

export default Community;
