/**
 * Pearl Labs community on Firebase (project "pearllelab"): sign-in with Google,
 * shared datasets (Firestore listing + zip in Cloud Storage) and discussions.
 *
 * The web config below is public by design: Firebase identifies the project with it;
 * what people may read and write is enforced by firestore.rules and storage.rules.
 */
import { getApp, getApps, initializeApp } from "firebase/app";
import {
  GoogleAuthProvider,
  getAuth,
  onAuthStateChanged,
  signInWithPopup,
  signInWithRedirect,
  signOut as fbSignOut,
  type User,
} from "firebase/auth";
import {
  Timestamp,
  addDoc,
  collection,
  deleteDoc,
  doc,
  getFirestore,
  increment,
  limit,
  onSnapshot,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
} from "firebase/firestore";
import { deleteObject, getDownloadURL, getStorage, ref, uploadBytesResumable } from "firebase/storage";

const firebaseConfig = {
  apiKey: "AIzaSyBRWYKZKHtDNO7evaTsbMS8Xn7y5VxyhjU",
  authDomain: "pearllelab.firebaseapp.com",
  projectId: "pearllelab",
  storageBucket: "pearllelab.firebasestorage.app",
  messagingSenderId: "876402772916",
  appId: "1:876402772916:web:2b658e06be7d5c2bb600e1",
};

export { WEBSITE as WEBSITE_URL } from "@/lib/site";

const app = getApps().length ? getApp() : initializeApp(firebaseConfig);
const auth = getAuth(app);
const db = getFirestore(app);
const storage = getStorage(app);

export type { User };

export interface Author {
  owner_uid: string;
  owner_name: string;
  owner_photo: string | null;
}

export interface SharedDataset extends Author {
  id: string;
  title: string;
  description: string;
  task: string;
  robot_type: string;
  fps: number | null;
  episodes: number;
  frames: number;
  cameras: string[];
  size_bytes: number;
  source: "storage" | "hub";
  file_path: string | null;
  download_url: string | null;
  hub_repo_id: string | null;
  downloads: number;
  created_at: Date | null;
}

export interface Post extends Author {
  id: string;
  title: string;
  body: string;
  reply_count: number;
  created_at: Date | null;
}

export interface Reply extends Author {
  id: string;
  body: string;
  created_at: Date | null;
}

// ── sign-in ─────────────────────────────────────────────────────────────────

export const watchUser = (cb: (user: User | null) => void) => onAuthStateChanged(auth, cb);

export const signIn = async () => {
  const provider = new GoogleAuthProvider();
  provider.setCustomParameters({ prompt: "select_account" });
  try {
    await signInWithPopup(auth, provider);
  } catch (e) {
    const code = (e as { code?: string }).code;
    if (code === "auth/popup-blocked") return signInWithRedirect(auth, provider);
    throw e;
  }
};

export const signOut = () => fbSignOut(auth);

/** Plain words for the Firebase errors people actually hit. */
export const explainError = (e: unknown): string => {
  const code = (e as { code?: string })?.code ?? "";
  if (code === "auth/unauthorized-domain") return "unauthorized-domain";
  if (code === "auth/popup-closed-by-user" || code === "auth/cancelled-popup-request") return "";
  if (code === "auth/operation-not-allowed" || code === "auth/configuration-not-found")
    return "Google sign-in isn't switched on for the community yet.";
  if (code === "storage/unknown" || code === "storage/bucket-not-found" || code === "storage/project-not-found")
    return "Dataset storage isn't switched on for the community yet. Link a Hugging Face dataset instead.";
  if (code === "permission-denied" || code === "storage/unauthorized")
    return "The community didn't accept that. Sign in again, or check the size and fields.";
  if (code === "unavailable") return "Can't reach the community. Check the internet connection.";
  return e instanceof Error ? e.message : String(e);
};

/** For lists that fail to load: almost always the rules or the network. */
export const explainReadError = (e: unknown): string => {
  const code = (e as { code?: string })?.code ?? "";
  if (code === "permission-denied") return "The community isn't open yet: its access rules haven't been published.";
  if (code === "unavailable") return "Can't reach the community. Check the internet connection.";
  return explainError(e);
};

const author = (user: User): Author => ({
  owner_uid: user.uid,
  owner_name: user.displayName || "Pearl Labs member",
  owner_photo: user.photoURL ?? null,
});

const toDate = (v: unknown): Date | null => (v instanceof Timestamp ? v.toDate() : null);

// ── datasets ────────────────────────────────────────────────────────────────

export const watchDatasets = (cb: (items: SharedDataset[]) => void, onError: (e: unknown) => void) =>
  onSnapshot(
    query(collection(db, "datasets"), orderBy("created_at", "desc"), limit(100)),
    (snap) =>
      cb(
        snap.docs.map((d) => {
          const v = d.data();
          return { ...(v as Omit<SharedDataset, "id" | "created_at">), id: d.id, created_at: toDate(v.created_at) };
        })
      ),
    onError
  );

export interface DatasetMeta {
  title: string;
  description: string;
  task: string;
  robot_type: string;
  fps: number | null;
  episodes: number;
  frames: number;
  cameras: string[];
  size_bytes: number;
}

/** Upload a zipped dataset, then list it. `onProgress` gets 0..1. */
export const shareDatasetFile = async (
  user: User,
  meta: DatasetMeta,
  zip: Blob,
  onProgress: (p: number) => void
): Promise<string> => {
  const docRef = doc(collection(db, "datasets"));
  const filePath = `datasets/${user.uid}/${docRef.id}.zip`;
  const fileRef = ref(storage, filePath);
  await new Promise<void>((resolve, reject) => {
    const task = uploadBytesResumable(fileRef, zip, { contentType: "application/zip" });
    task.on("state_changed", (s) => onProgress(s.totalBytes ? s.bytesTransferred / s.totalBytes : 0), reject, () => resolve());
  });
  const url = await getDownloadURL(fileRef);
  try {
    await setDoc(docRef, {
      ...meta,
      ...author(user),
      source: "storage",
      file_path: filePath,
      download_url: url,
      hub_repo_id: null,
      downloads: 0,
      created_at: serverTimestamp(),
    });
  } catch (e) {
    await deleteObject(fileRef).catch(() => {});
    throw e;
  }
  return docRef.id;
};

/** List a dataset that already lives on the Hugging Face Hub. */
export const shareHubDataset = async (user: User, meta: DatasetMeta, hubRepoId: string): Promise<string> => {
  const docRef = await addDoc(collection(db, "datasets"), {
    ...meta,
    ...author(user),
    source: "hub",
    file_path: null,
    download_url: null,
    hub_repo_id: hubRepoId,
    downloads: 0,
    created_at: serverTimestamp(),
  });
  return docRef.id;
};

export const countDownload = (id: string) => updateDoc(doc(db, "datasets", id), { downloads: increment(1) }).catch(() => {});

export const removeDataset = async (item: SharedDataset) => {
  if (item.file_path) await deleteObject(ref(storage, item.file_path)).catch(() => {});
  await deleteDoc(doc(db, "datasets", item.id));
};

// ── discussions ─────────────────────────────────────────────────────────────

export const watchPosts = (cb: (items: Post[]) => void, onError: (e: unknown) => void) =>
  onSnapshot(
    query(collection(db, "posts"), orderBy("created_at", "desc"), limit(100)),
    (snap) =>
      cb(
        snap.docs.map((d) => {
          const v = d.data();
          return { ...(v as Omit<Post, "id" | "created_at">), id: d.id, created_at: toDate(v.created_at) };
        })
      ),
    onError
  );

export const createPost = (user: User, title: string, body: string) =>
  addDoc(collection(db, "posts"), {
    ...author(user),
    title: title.trim(),
    body: body.trim(),
    reply_count: 0,
    created_at: serverTimestamp(),
  });

export const removePost = (id: string) => deleteDoc(doc(db, "posts", id));

export const watchReplies = (postId: string, cb: (items: Reply[]) => void, onError: (e: unknown) => void) =>
  onSnapshot(
    query(collection(db, "posts", postId, "replies"), orderBy("created_at", "asc"), limit(200)),
    (snap) =>
      cb(
        snap.docs.map((d) => {
          const v = d.data();
          return { ...(v as Omit<Reply, "id" | "created_at">), id: d.id, created_at: toDate(v.created_at) };
        })
      ),
    onError
  );

export const createReply = async (user: User, postId: string, body: string) => {
  await addDoc(collection(db, "posts", postId, "replies"), {
    ...author(user),
    body: body.trim(),
    created_at: serverTimestamp(),
  });
  await updateDoc(doc(db, "posts", postId), { reply_count: increment(1) }).catch(() => {});
};

export const removeReply = async (postId: string, replyId: string) => {
  await deleteDoc(doc(db, "posts", postId, "replies", replyId));
  await updateDoc(doc(db, "posts", postId), { reply_count: increment(-1) }).catch(() => {});
};
