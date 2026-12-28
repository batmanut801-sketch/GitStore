import { File, FileMode, Paths } from "expo-file-system";
import { addLog } from "@/lib/activity-log";
import { getAppFolder } from "@/lib/app-folder";
import { fetch } from "expo/fetch";
import { Sha256, sha256Hex } from "@/lib/sha256";
import { deviceStorage } from "@/store/deviceStorage";
import { create } from "zustand";
import { persist, type PersistStorage, type StorageValue } from "zustand/middleware";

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

/** Jobs stopped by an app restart show as cancelled so Retry can resume their saved bytes. */
export const restoreDownloadJobs = (jobs: DownloadJob[]): DownloadJob[] =>
  jobs
    .filter((job) => job && typeof job === "object" && typeof job.id === "string" && typeof job.url === "string" && typeof job.fileName === "string")
    .map((job) => {
      const base = { ...job, speed: 0, activePieces: 0 };
      if (job.status === "starting" || job.status === "downloading") {
        return { ...base, status: "cancelled" as const, error: undefined };
      }
      if (job.status === "cancelled" || job.status === "error") return base;
      if (job.status === "done") {
        return process.env.EXPO_OS === "web" ? { ...base, savedUri: undefined } : base;
      }
      return { ...base, status: "error" as const, error: job.error ?? "Download stopped." };
    });

let saveTimer: ReturnType<typeof setTimeout> | null = null;
let pendingSave: { name: string; data: string } | null = null;
let savedStatus = "";

/** Saves the job list through deviceStorage. Status changes save at once; progress saves are batched. */
const downloadStorage: PersistStorage<JobsState> = {
  async getItem(name): Promise<StorageValue<JobsState> | null> {
    const raw = await deviceStorage.getItem(name);
    if (raw === null) return null;
    const saved: unknown = JSON.parse(raw);
    if (!saved || typeof saved !== "object" || !("state" in saved)) return null;
    return saved as StorageValue<JobsState>;
  },
  setItem(name, value) {
    const data = JSON.stringify(value);
    const status = value.state.jobs.map((j) => `${j.id}:${j.status}:${j.error ?? ""}`).join("|");
    pendingSave = { name, data };
    if (status !== savedStatus) {
      savedStatus = status;
      if (saveTimer) {
        clearTimeout(saveTimer);
        saveTimer = null;
      }
      const payload = pendingSave;
      pendingSave = null;
      return deviceStorage.setItem(payload.name, payload.data);
    }
    if (!saveTimer) {
      saveTimer = setTimeout(() => {
        saveTimer = null;
        const payload = pendingSave;
        pendingSave = null;
        if (payload) void deviceStorage.setItem(payload.name, payload.data).catch((e) => console.warn("Could not save downloads", e));
      }, 750);
    }
  },
  removeItem(name) {
    if (saveTimer) {
      clearTimeout(saveTimer);
      saveTimer = null;
    }
    pendingSave = null;
    return deviceStorage.removeItem(name);
  },
};

export const useDownloads = create<JobsState>()(
  persist(
    (set) => ({
      jobs: [],
      patch: (id, p) => set((s) => ({ jobs: s.jobs.map((j) => (j.id === id ? { ...j, ...p } : j)) })),
      add: (job) => set((s) => ({ jobs: [job, ...s.jobs] })),
      remove: (id) => set((s) => ({ jobs: s.jobs.filter((j) => j.id !== id) })),
    }),
    {
      name: "downloads-storage",
      storage: downloadStorage,
      partialize: (s) => ({ jobs: s.jobs }) as JobsState,
      merge: (persisted, current) => {
        const savedJobs = (persisted as { jobs?: unknown } | undefined)?.jobs;
        if (!Array.isArray(savedJobs)) return current;
        const restored = restoreDownloadJobs(savedJobs as DownloadJob[]);
        if (restored.length === 0) return current;
        const ids = new Set(restored.map((j) => j.id));
        return { ...current, jobs: [...current.jobs.filter((j) => !ids.has(j.id)), ...restored] };
      },
    },
  ),
);

const controllers = new Map<string, AbortController>();

export const cancelDownload = (id: string): void => {
  const controller = controllers.get(id);
  if (!controller) return;
  const job = useDownloads.getState().jobs.find((j) => j.id === id);
  addLog("info", `Download cancelled: ${job?.fileName ?? id}.`);
  controller.abort();
};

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

/** One saved piece of a multi-piece download; kept so Retry can continue it. */
export const segmentFileName = (fileName: string, url: string, index: number): string =>
  `${partFileName(fileName, url)}.${index}`;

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
      if (!ctrl.signal.aborted) {
        console.error("Download failed", error);
        addLog("error", `Download failed: ${fileName} — ${error instanceof Error ? error.message : "unknown error"}`);
      }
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
  addLog("info", `Download started: ${fileName}.`);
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

/** Starts a failed or cancelled download again. Saved bytes resume from where they stopped. */
export function retryDownload(id: string, getSettings: () => DownloadSettings): void {
  const job = useDownloads.getState().jobs.find((j) => j.id === id);
  if (!job || controllers.has(id) || job.status === "starting" || job.status === "downloading") return;
  addLog("info", `Download retry: ${job.fileName}.`);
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
  const folder = isWeb ? null : getAppFolder();
  const part = folder ? new File(folder, partFileName(fileName, url)) : null;
  const target = folder ? new File(folder, fileName) : null;

  const segmentFile = (index: number): File => {
    if (!folder) throw new Error("Storage is not available");
    return new File(folder, segmentFileName(fileName, url, index));
  };
  const removeSegments = () => {
    if (isWeb) return;
    for (let i = 0; i < MAX_PIECES; i += 1) {
      try {
        const f = segmentFile(i);
        if (f.exists) f.delete();
      } catch (e) {
        console.warn("Delete partial piece failed", e);
      }
    }
  };

  // Find pieces saved by an earlier multi-piece try. Each piece file holds bytes from its range start.
  let savedIndices: number[] = [];
  if (!isWeb) {
    for (let i = 0; i < MAX_PIECES; i += 1) {
      if (segmentFile(i).exists) savedIndices.push(i);
    }
  }
  let segmentRanges: [number, number][] | null = null;
  let savedBytes = 0;
  if (savedIndices.length > 0) {
    const contiguous = savedIndices.every((index, pos) => index === pos);
    if (!contiguous) {
      removeSegments();
      savedIndices = [];
    } else if (pr.total === null) {
      throw new Error("Could not get the file size to resume this download.");
    } else if (!pr.ranges) {
      // The server no longer sends byte ranges, so saved pieces cannot be continued.
      removeSegments();
      savedIndices = [];
    } else {
      const candidate = splitRanges(pr.total, savedIndices.length);
      const fits = candidate.length === savedIndices.length && candidate.every((range, i) => {
        const length = range[1] - range[0] + 1;
        const size = segmentFile(i).size;
        return size >= 0 && size <= length;
      });
      if (fits) {
        segmentRanges = candidate;
        savedBytes = savedIndices.reduce((sum, i) => sum + segmentFile(i).size, 0);
      } else {
        removeSegments();
        savedIndices = [];
      }
    }
  }

  let resumeFrom = 0;
  if (segmentRanges) {
    if (part?.exists) {
      try { part.delete(); } catch (e) { console.warn("Cleanup failed", e); }
    }
  } else if (part && part.exists) {
    if (pr.ranges && pr.total && part.size > 0 && part.size < pr.total) resumeFrom = part.size;
    else {
      try { part.delete(); } catch (e) { console.warn("Cleanup failed", e); }
    }
  }

  let freshSegments: [number, number][] | null = null;
  if (!segmentRanges && resumeFrom === 0 && pr.ranges && pr.total && wanted > 1) {
    freshSegments = splitRanges(pr.total, wanted);
    removeSegments();
    for (let i = 0; i < freshSegments.length; i += 1) {
      const f = segmentFile(i);
      if (!f.exists) f.create();
    }
  }
  const plan = segmentRanges ?? freshSegments;

  const attempt = async (
    ranges: [number, number][] | null,
    offset: number,
    segmented: boolean,
  ): Promise<{ received: number; check?: "size" | "sha256"; savedUri?: string }> => {
    // Own controller so a failed piece stops its siblings without looking like a user cancel.
    const inner = new AbortController();
    const onUserAbort = () => inner.abort();
    ctrl.signal.addEventListener("abort", onUserAbort);
    const count = ranges?.length ?? 1;
    let active = count;
    if (segmented && ranges) {
      active = ranges.filter((range, i) => {
        const length = range[1] - range[0] + 1;
        return segmentFile(i).size < length;
      }).length;
    }
    patch(id, {
      status: "downloading",
      total,
      pieces: count,
      rangeSupported: segmented || offset > 0,
      activePieces: active,
      received: offset,
      speed: 0,
    });

    let received = offset;
    let open = active;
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
      if (!isWeb && part && !segmented) {
        if (offset === 0) {
          if (part.exists) part.delete();
          part.create();
        }
        handle = part.open();
        if (offset > 0) handle.offset = offset;
      }

      const pullSegment = async (index: number, range: [number, number]) => {
        const seg = segmentFile(index);
        const length = range[1] - range[0] + 1;
        const saved = seg.size;
        if (saved >= length) return;
        const from = range[0] + saved;
        const res = await fetch(url, { headers: { Range: `bytes=${from}-${range[1]}` }, signal: inner.signal });
        if (!res.ok) throw new Error(`Server answered ${res.status}`);
        if (res.status !== 206) throw new Error("Server ignored the byte range");
        const cr = res.headers.get("content-range");
        const first = cr ? Number(cr.replace(/^bytes\s+/i, "").split("-")[0]) : from;
        if (Number.isFinite(first) && first !== from) throw new Error("Server sent the wrong byte range");
        const reader = res.body?.getReader();
        if (!reader) throw new Error("Streaming is not available here");
        let pos = from;
        const segHandle = seg.open();
        try {
          segHandle.offset = saved;
          for (;;) {
            const { done, value } = await reader.read();
            if (inner.signal.aborted) throw new Error("Download stopped");
            if (done) break;
            if (!value || value.length === 0) continue;
            segHandle.offset = pos - range[0];
            segHandle.writeBytes(value);
            pos += value.length;
            received += value.length;
            report();
            await throttle();
            if (inner.signal.aborted) throw new Error("Download stopped");
          }
        } finally {
          try { segHandle.close(); } catch (e) { console.warn("Close failed", e); }
        }
        if (pos !== range[1] + 1) throw new Error("Download ended early");
        if (seg.size !== length) throw new Error("Saved piece size is wrong");
        open -= 1;
        patch(id, { activePieces: open });
      };

      const pullSingle = async () => {
        const start = offset;
        const headers: Record<string, string> = {};
        if (offset > 0) headers.Range = `bytes=${offset}-${(pr.total ?? 0) - 1}`;
        const res = await fetch(url, { headers, signal: inner.signal });
        if (!res.ok) throw new Error(`Server answered ${res.status}`);
        if (offset > 0) {
          if (res.status !== 206) throw new Error("Server ignored the byte range");
          const cr = res.headers.get("content-range");
          const first = cr ? Number(cr.replace(/^bytes\s+/i, "").split("-")[0]) : offset;
          if (Number.isFinite(first) && first !== offset) throw new Error("Server sent the wrong byte range");
        }
        const reader = res.body?.getReader();
        if (!reader) throw new Error("Streaming is not available here");
        let pos = start;
        if (isWeb) webChunks[0] = [];
        for (;;) {
          const { done, value } = await reader.read();
          if (inner.signal.aborted) throw new Error("Download stopped");
          if (done) break;
          if (!value || value.length === 0) continue;
          if (handle) {
            handle.offset = pos;
            handle.writeBytes(value);
          } else {
            webChunks[0].push(value);
          }
          pos += value.length;
          received += value.length;
          report();
          await throttle();
          if (inner.signal.aborted) throw new Error("Download stopped");
        }
        if (pr.total && pos !== pr.total) throw new Error("Download ended early");
        open -= 1;
        patch(id, { activePieces: open });
      };

      try {
        if (segmented && ranges) await Promise.all(ranges.map((range, i) => pullSegment(i, range)));
        else await pullSingle();
      } catch (error) {
        inner.abort();
        throw error;
      }
      if (received === 0) throw new Error("The server sent an empty file");
      try { handle?.close(); } catch (e) { console.warn("Close failed", e); }
      handle = null;

      if (segmented && ranges && !isWeb && part) {
        // Join finished pieces into the partial file. Pieces stay until the final file is saved.
        if (part.exists) part.delete();
        part.create();
        const out = part.open();
        let outOffset = 0;
        try {
          for (let i = 0; i < ranges.length; i += 1) {
            const range = ranges[i];
            const length = range[1] - range[0] + 1;
            const seg = segmentFile(i);
            if (seg.size !== length) throw new Error("A download piece is incomplete");
            const input = seg.open(FileMode.ReadOnly);
            try {
              let remaining = seg.size;
              while (remaining > 0) {
                const chunk = input.readBytes(Math.min(256 * 1024, remaining));
                if (!chunk || chunk.length === 0) throw new Error("Could not read a download piece");
                out.offset = outOffset;
                out.writeBytes(chunk);
                outOffset += chunk.length;
                remaining -= chunk.length;
              }
            } finally {
              try { input.close(); } catch (e) { console.warn("Close failed", e); }
            }
          }
        } catch (error) {
          try { out.close(); } catch (e) { console.warn("Close failed", e); }
          try { if (part.exists) part.delete(); } catch (e) { console.warn("Cleanup failed", e); }
          throw error;
        }
        out.close();
      }

      const failCheck = (message: string): never => {
        if (!isWeb) {
          if (part?.exists) {
            try { part.delete(); } catch (e) { console.warn("Cleanup failed", e); }
          }
          removeSegments();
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
      if (segmented) removeSegments();
      return { received: size, check, savedUri: target.uri };
    } catch (error) {
      try { handle?.close(); } catch (e) { console.warn("Close failed", e); }
      // Keep single-stream parts and saved pieces. Remove only a half-joined partial file.
      if (part?.exists && segmented) {
        try { part.delete(); } catch (e) { console.warn("Cleanup failed", e); }
      }
      throw error;
    } finally {
      ctrl.signal.removeEventListener("abort", onUserAbort);
    }
  };

  let result: { received: number; check?: "size" | "sha256"; savedUri?: string };
  if (plan) {
    result = await attempt(plan, savedBytes, true);
  } else if (resumeFrom > 0) {
    try {
      result = await attempt(null, resumeFrom, false);
    } catch (error) {
      if (ctrl.signal.aborted || !part?.exists) throw error;
      console.warn("Resume failed, starting over", error);
      try { part.delete(); } catch (e) { console.warn("Cleanup failed", e); }
      result = await attempt(null, 0, false);
    }
  } else {
    result = await attempt(null, 0, false);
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
  addLog("ok", `Download finished: ${fileName}${result.check === "sha256" ? " (SHA-256 OK)" : result.check === "size" ? " (size OK)" : ""}.`);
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

/** Deletes the downloaded file and any partial file or saved pieces, then removes its entry from the list. */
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
        const folder = getAppFolder();
        const part = new File(folder, partFileName(job.fileName, job.url));
        if (part.exists) part.delete();
        for (let i = 0; i < MAX_PIECES; i += 1) {
          const seg = new File(folder, segmentFileName(job.fileName, job.url, i));
          if (seg.exists) seg.delete();
        }
      } catch (e) {
        console.warn("Delete partial file failed", e);
      }
    }
  }
  if (job) addLog("info", `Download removed: ${job.fileName}.`);
  useDownloads.getState().remove(id);
}

export const formatBytes = (n: number): string => {
  if (n >= 1048576) return `${(n / 1048576).toFixed(1)} MB`;
  if (n >= 1024) return `${Math.round(n / 1024)} KB`;
  return `${Math.round(n)} B`;
};
