import { File, FileMode, Paths } from "expo-file-system";
import { getAppFolder } from "@/lib/app-folder";
import { fetch } from "expo/fetch";
import { Sha256, sha256Hex } from "@/lib/sha256";
import { create } from "zustand";

export type JobStatus = "starting" | "downloading" | "done" | "error" | "cancelled";

export interface DownloadJob {
  id: string;
  appId: string;
  url: string;
  fileName: string;
  status: JobStatus;
  total: number | null;
  received: number;
  /** Bytes per second, averaged over the last second or so. */
  speed: number;
  pieces: number;
  activePieces: number;
  rangeSupported: boolean;
  savedUri?: string;
  error?: string;
  /** Size expected from the release record. */
  expectedSize?: number;
  /** SHA-256 from the release record, without the "sha256:" prefix. */
  sha256?: string;
  /** What was checked before the file was saved. */
  check?: "size" | "sha256";
}

export interface DownloadSettings {
  pieces: number;
  /** KB/s across all pieces together; 0 is unlimited. */
  speedLimitKbps: number;
}

export interface DownloadMeta {
  expectedSize?: number;
  sha256?: string;
}

export const MAX_PIECES = 16;

interface JobsState {
  jobs: DownloadJob[];
  patch: (id: string, p: Partial<DownloadJob>) => void;
  add: (job: DownloadJob) => void;
  remove: (id: string) => void;
}

export const useDownloads = create<JobsState>((set) => ({
  jobs: [],
  patch: (id, p) => set((s) => ({ jobs: s.jobs.map((j) => (j.id === id ? { ...j, ...p } : j)) })),
  add: (job) => set((s) => ({ jobs: [job, ...s.jobs] })),
  remove: (id) => set((s) => ({ jobs: s.jobs.filter((j) => j.id !== id) })),
}));

const controllers = new Map<string, AbortController>();

export const cancelDownload = (id: string): void => controllers.get(id)?.abort();

/** Splits [0,total) into n contiguous inclusive byte ranges. */
export const splitRanges = (total: number, n: number): [number, number][] => {
  const count = Math.max(1, Math.min(n, total));
  const size = Math.ceil(total / count);
  const out: [number, number][] = [];
  for (let start = 0; start < total; start += size) out.push([start, Math.min(total - 1, start + size - 1)]);
  return out;
};

export const safeFileName = (name: string, url: string): string => {
  const fromUrl = decodeURIComponent(url.split("?")[0].split("/").pop() ?? "");
  const base = (name || fromUrl || "download").replace(/[^\w.-]+/g, "_");
  return base.length > 0 ? base : "download";
};

const shortHash = (value: string): string => {
  let h = 2166136261;
  for (let i = 0; i < value.length; i += 1) {
    h ^= value.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0).toString(16).padStart(8, "0");
};

/** Partial file name for one download; kept so the next try can resume. */
export const partFileName = (fileName: string, url: string): string => `${fileName}.${shortHash(url)}.part`;

const positiveSize = (n: number | undefined): number | undefined =>
  typeof n === "number" && Number.isFinite(n) && n > 0 ? Math.floor(n) : undefined;

const normalizeSha = (s: string | undefined): string => (s ?? "").trim().toLowerCase().replace(/^sha256:/, "").split(/\s+/)[0] ?? "";

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

const concatChunks = (chunks: Uint8Array[][]): Uint8Array => {
  const all: Uint8Array[] = [];
  for (const list of chunks) for (const c of list) all.push(c);
  let length = 0;
  for (const c of all) length += c.length;
  const out = new Uint8Array(length);
  let offset = 0;
  for (const c of all) {
    out.set(c, offset);
    offset += c.length;
  }
  return out;
};

async function sha256File(file: File): Promise<string> {
  const hasher = new Sha256();
  const handle = file.open(FileMode.ReadOnly);
  try {
    let remaining = file.size;
    while (remaining > 0) {
      const chunk = handle.readBytes(Math.min(256 * 1024, remaining));
      if (!chunk || chunk.length === 0) break;
      hasher.update(chunk);
      remaining -= chunk.length;
    }
  } finally {
    try {
      handle.close();
    } catch (e) {
      console.warn("Close failed", e);
    }
  }
  return hasher.digestHex();
}

interface Probe {
  total: number | null;
  ranges: boolean;
}

const probe = async (url: string, signal: AbortSignal): Promise<Probe> => {
  try {
    const res = await fetch(url, { headers: { Range: "bytes=0-0" }, signal });
    const cr = res.headers.get("content-range");
    const total = cr ? Number(cr.split("/")[1]) : Number(res.headers.get("content-length"));
    try { await res.body?.cancel(); } catch { /* body already closed */ }
    if (res.status === 206 && Number.isFinite(total) && total > 0) return { total, ranges: true };
    return { total: Number.isFinite(total) && total > 0 && res.status === 200 ? total : null, ranges: false };
  } catch (error) {
    if (signal.aborted) throw error;
    console.warn("Range probe failed", error);
    return { total: null, ranges: false };
  }
};

const errorPatch = (ctrl: AbortController, error: unknown): Partial<DownloadJob> => {
  const message = error instanceof Error && error.message ? error.message : "Download failed";
  return {
    activePieces: 0,
    speed: 0,
    ...(ctrl.signal.aborted
      ? { status: "cancelled" as const }
      : {
          status: "error" as const,
          error:
            process.env.EXPO_OS === "web" && /failed to fetch|network/i.test(message)
              ? "The browser blocked this download. Use Open in browser instead."
              : message,
        }),
  };
};

function launch(
  id: string,
  url: string,
  fileName: string,
  ctrl: AbortController,
  getSettings: () => DownloadSettings,
  meta: DownloadMeta,
): void {
  const { patch } = useDownloads.getState();
  void run(id, url, fileName, ctrl, getSettings, meta)
    .catch((error) => {
      console.error("Download failed", error);
      patch(id, errorPatch(ctrl, error));
    })
    .finally(() => controllers.delete(id));
}

/** Starts a download of any file type. Settings are read live so the speed limit can change mid-download. */
export function startDownload(
  appId: string,
  url: string,
  name: string,
  getSettings: () => DownloadSettings,
  meta: DownloadMeta = {},
): string {
  const id = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
  const fileName = safeFileName(name, url);
  const ctrl = new AbortController();
  controllers.set(id, ctrl);
  useDownloads.getState().add({
    id,
    appId,
    url,
    fileName,
    status: "starting",
    total: null,
    received: 0,
    speed: 0,
    pieces: 1,
    activePieces: 0,
    rangeSupported: false,
    expectedSize: positiveSize(meta.expectedSize),
    sha256: normalizeSha(meta.sha256) || undefined,
  });
  launch(id, url, fileName, ctrl, getSettings, meta);
  return id;
}

/** Starts a failed or cancelled download again. A saved partial file resumes from its last byte. */
export function retryDownload(id: string, getSettings: () => DownloadSettings): void {
  const job = useDownloads.getState().jobs.find((j) => j.id === id);
  if (!job || controllers.has(id) || job.status === "starting" || job.status === "downloading") return;
  const ctrl = new AbortController();
  controllers.set(id, ctrl);
  useDownloads.getState().patch(id, {
    status: "starting",
    speed: 0,
    pieces: 1,
    activePieces: 0,
    rangeSupported: false,
    error: undefined,
    savedUri: undefined,
    check: undefined,
  });
  launch(id, job.url, job.fileName, ctrl, getSettings, { expectedSize: job.expectedSize, sha256: job.sha256 });
}

async function run(
  id: string,
  url: string,
  fileName: string,
  ctrl: AbortController,
  getSettings: () => DownloadSettings,
  meta: DownloadMeta,
) {
  const { patch } = useDownloads.getState();
  const isWeb = process.env.EXPO_OS === "web";
  const expectedSize = positiveSize(meta.expectedSize);
  const sha = normalizeSha(meta.sha256);
  const pr = await probe(url, ctrl.signal);
  const wanted = Math.max(1, Math.min(MAX_PIECES, Math.floor(getSettings().pieces) || 1));
  const total = pr.total ?? expectedSize ?? null;
  const part = isWeb ? null : new File(getAppFolder(), partFileName(fileName, url));
  const target = isWeb ? null : new File(getAppFolder(), fileName);

  let resumeFrom = 0;
  if (part && part.exists) {
    if (pr.ranges && pr.total && part.size > 0 && part.size < pr.total) resumeFrom = part.size;
    else {
      try { part.delete(); } catch (e) { console.warn("Cleanup failed", e); }
    }
  }
  const multi = resumeFrom === 0 && pr.ranges && pr.total && wanted > 1 ? splitRanges(pr.total, wanted) : null;

  const attempt = async (ranges: [number, number][] | null, offset: number): Promise<{ received: number; check?: "size" | "sha256"; savedUri?: string }> => {
    // Own controller so a failed piece stops its siblings without looking like a user cancel.
    const inner = new AbortController();
    const onUserAbort = () => inner.abort();
    ctrl.signal.addEventListener("abort", onUserAbort);
    const count = ranges?.length ?? 1;
    patch(id, { status: "downloading", total, pieces: count, rangeSupported: !!ranges || offset > 0, activePieces: count, received: offset, speed: 0 });

    let received = offset;
    let open = count;
    const startedAt = Date.now();
    let lastTick = startedAt;
    let lastBytes = offset;
    const report = () => {
      const now = Date.now();
      if (now - lastTick < 250) return;
      patch(id, { received, speed: ((received - lastBytes) / (now - lastTick)) * 1000 });
      lastTick = now;
      lastBytes = received;
    };
    const throttle = async () => {
      const limit = getSettings().speedLimitKbps;
      if (!(limit > 0)) return;
      const due = (received / (limit * 1024)) * 1000;
      const wait = due - (Date.now() - startedAt);
      if (wait > 5) await sleep(Math.min(wait, 2000));
    };

    let handle: ReturnType<File["open"]> | null = null;
    const webChunks: Uint8Array[][] = [];
    try {
      if (!isWeb && part) {
        if (offset === 0) {
          if (part.exists) part.delete();
          part.create();
        }
        handle = part.open();
        if (offset > 0) handle.offset = offset;
      }

      const pull = async (index: number, range: [number, number] | null) => {
        const start = range ? range[0] : offset;
        const headers: Record<string, string> = {};
        if (range) headers.Range = `bytes=${range[0]}-${range[1]}`;
        else if (offset > 0) headers.Range = `bytes=${offset}-${(pr.total ?? 0) - 1}`;
        const res = await fetch(url, { headers, signal: inner.signal });
        if (!res.ok) throw new Error(`Server answered ${res.status}`);
        if (range && res.status !== 206) throw new Error("Server ignored the byte range");
        if (!range && offset > 0) {
          if (res.status !== 206) throw new Error("Server ignored the byte range");
          const cr = res.headers.get("content-range");
          const first = cr ? Number(cr.replace(/^bytes\s+/i, "").split("-")[0]) : offset;
          if (Number.isFinite(first) && first !== offset) throw new Error("Server sent the wrong byte range");
        }
        const reader = res.body?.getReader();
        if (!reader) throw new Error("Streaming is not available here");
        let pos = start;
        if (isWeb) webChunks[index] = [];
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          if (!value || value.length === 0) continue;
          if (handle) {
            handle.offset = pos;
            handle.writeBytes(value);
          } else {
            webChunks[index].push(value);
          }
          pos += value.length;
          received += value.length;
          report();
          await throttle();
        }
        if (range && pos !== range[1] + 1) throw new Error("Download ended early");
        if (!range && pr.total && pos !== pr.total) throw new Error("Download ended early");
        open -= 1;
        patch(id, { activePieces: open });
      };

      try {
        await Promise.all((ranges ?? [null]).map((r, i) => pull(i, r)));
      } catch (error) {
        inner.abort();
        throw error;
      }
      if (received === 0) throw new Error("The server sent an empty file");
      try { handle?.close(); } catch (e) { console.warn("Close failed", e); }
      handle = null;

      const failCheck = (message: string): never => {
        if (!isWeb && part?.exists) {
          try { part.delete(); } catch (e) { console.warn("Cleanup failed", e); }
        }
        throw new Error(message);
      };

      let check: "size" | "sha256" | undefined;
      if (isWeb) {
        const bytes = concatChunks(webChunks);
        if (expectedSize && bytes.length !== expectedSize) failCheck(`File size check failed: expected ${expectedSize} bytes, got ${bytes.length}.`);
        if (pr.total && bytes.length !== pr.total) failCheck(`File size check failed: expected ${pr.total} bytes, got ${bytes.length}.`);
        if (sha) {
          const got = sha256Hex(bytes);
          if (got !== sha) failCheck("SHA-256 check failed. The file is damaged or was changed.");
          check = "sha256";
        } else if (expectedSize || pr.total) check = "size";
        const blob = new Blob([bytes as BlobPart], { type: "application/octet-stream" });
        return { received: bytes.length, check, savedUri: URL.createObjectURL(blob) };
      }

      if (!part || !target) throw new Error("Storage is not available");
      const size = part.size;
      if (expectedSize && size !== expectedSize) failCheck(`File size check failed: expected ${expectedSize} bytes, got ${size}.`);
      if (pr.total && size !== pr.total) failCheck(`File size check failed: expected ${pr.total} bytes, got ${size}.`);
      if (sha) {
        const got = await sha256File(part);
        if (got !== sha) failCheck("SHA-256 check failed. The file is damaged or was changed.");
        check = "sha256";
      } else if (expectedSize || pr.total) check = "size";
      if (target.exists) target.delete();
      part.rename(fileName);
      return { received: size, check, savedUri: target.uri };
    } catch (error) {
      try { handle?.close(); } catch (e) { console.warn("Close failed", e); }
      // A failed segmented part has holes, so it cannot be resumed. Keep single-stream parts.
      if (part?.exists && ranges) {
        try { part.delete(); } catch (e) { console.warn("Cleanup failed", e); }
      }
      throw error;
    } finally {
      ctrl.signal.removeEventListener("abort", onUserAbort);
    }
  };

  let result: { received: number; check?: "size" | "sha256"; savedUri?: string };
  if (resumeFrom > 0) {
    try {
      result = await attempt(null, resumeFrom);
    } catch (error) {
      if (ctrl.signal.aborted || !part?.exists) throw error;
      console.warn("Resume failed, starting over", error);
      try { part.delete(); } catch (e) { console.warn("Cleanup failed", e); }
      result = await attempt(null, 0);
    }
  } else {
    try {
      result = await attempt(multi, 0);
    } catch (error) {
      if (ctrl.signal.aborted || !multi) throw error;
      console.warn("Piece download failed, retrying as one piece", error);
      result = await attempt(null, 0);
    }
  }
  patch(id, {
    status: "done",
    received: result.received,
    total: total ?? result.received,
    speed: 0,
    activePieces: 0,
    savedUri: result.savedUri,
    check: result.check,
  });
}

/** Web: saves a finished blob through the browser's download. Native: opens the share sheet for the saved file. */
export async function saveOrShareDownload(uri: string, fileName: string): Promise<string> {
  if (process.env.EXPO_OS === "web") {
    const a = document.createElement("a");
    a.href = uri;
    a.download = fileName;
    document.body.appendChild(a);
    a.click();
    a.remove();
    return "Saved to your browser's downloads.";
  }
  const Sharing = await import("expo-sharing");
  if (!(await Sharing.isAvailableAsync())) return "Saved in the GitStore folder of the Files app.";
  const fileUri = /^[a-z][a-z0-9+.-]*:\/\//i.test(uri) ? uri : `file://${uri}`;
  const source = new File(fileUri);
  if (!source.exists) throw new Error("The file is no longer on this device. Download it again.");
  // Share a copy from the cache: the share sheet reads it reliably, unlike the shared Files folder.
  let shareUri = source.uri;
  try {
    const copy = new File(Paths.cache, fileName);
    if (copy.exists) copy.delete();
    source.copy(copy);
    shareUri = copy.uri;
  } catch (e) {
    console.warn("Could not stage file for sharing", e);
  }
  await Sharing.shareAsync(shareUri, { dialogTitle: `Share ${fileName}`, mimeType: "application/octet-stream", UTI: "public.data" });
  return "";
}

/** Deletes the downloaded file and any partial file, then removes its entry from the list. */
export function deleteDownload(id: string): void {
  const job = useDownloads.getState().jobs.find((j) => j.id === id);
  if (job) {
    if (job.savedUri) {
      if (process.env.EXPO_OS === "web") {
        try { URL.revokeObjectURL(job.savedUri); } catch (e) { console.warn("Revoke failed", e); }
      } else {
        try {
          const f = new File(job.savedUri);
          if (f.exists) f.delete();
        } catch (e) {
          console.warn("Delete file failed", e);
          throw new Error("Could not delete the file from storage.");
        }
      }
    }
    if (process.env.EXPO_OS !== "web") {
      try {
        const part = new File(getAppFolder(), partFileName(job.fileName, job.url));
        if (part.exists) part.delete();
      } catch (e) {
        console.warn("Delete partial file failed", e);
      }
    }
  }
  useDownloads.getState().remove(id);
}

export const formatBytes = (n: number): string => {
  if (n >= 1048576) return `${(n / 1048576).toFixed(1)} MB`;
  if (n >= 1024) return `${Math.round(n / 1024)} KB`;
  return `${Math.round(n)} B`;
};
