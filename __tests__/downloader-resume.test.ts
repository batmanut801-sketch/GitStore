const stored = new Map<string, Uint8Array>();

class MockFile {
  uri: string;

  constructor(parent: { uri: string } | string, name?: string) {
    const base = typeof parent === "string" ? parent : parent.uri;
    this.uri = name === undefined ? base : `${base}/${name}`;
  }

  get exists(): boolean {
    return stored.has(this.uri);
  }

  get size(): number {
    return stored.get(this.uri)?.length ?? 0;
  }

  create(): void {
    stored.set(this.uri, new Uint8Array());
  }

  delete(): void {
    stored.delete(this.uri);
  }

  rename(name: string): void {
    const dir = this.uri.slice(0, this.uri.lastIndexOf("/"));
    const value = stored.get(this.uri) ?? new Uint8Array();
    stored.delete(this.uri);
    stored.set(`${dir}/${name}`, value);
  }

  open(): MockHandle {
    return new MockHandle(this.uri);
  }
}

class MockHandle {
  offset = 0;
  private uri: string;

  constructor(uri: string) {
    this.uri = uri;
  }

  writeBytes(bytes: Uint8Array): void {
    const old = stored.get(this.uri) ?? new Uint8Array();
    const end = this.offset + bytes.length;
    const next = new Uint8Array(Math.max(old.length, end));
    next.set(old);
    next.set(bytes, this.offset);
    stored.set(this.uri, next);
    this.offset += bytes.length;
  }

  readBytes(n: number): Uint8Array {
    const old = stored.get(this.uri) ?? new Uint8Array();
    const chunk = old.slice(this.offset, this.offset + n);
    this.offset += chunk.length;
    return chunk;
  }

  close(): void {}
}

jest.mock("expo-file-system", () => ({
  File: MockFile,
  FileMode: { ReadOnly: "readonly" },
  Paths: { cache: "/cache" },
}));
jest.mock("@/lib/app-folder", () => ({ getAppFolder: () => ({ uri: "/folder" }) }));
jest.mock("expo/fetch", () => ({ fetch: jest.fn() }));

import { fetch } from "expo/fetch";

const bytes = new TextEncoder().encode("ABCDEFGHIJKL"); // 12 bytes, 3 pieces of 4
const requested: string[] = [];

const rangeResponse = (range: string, slow: boolean, signal?: AbortSignal) => {
  const match = /bytes=(\d+)-(\d+)/.exec(range);
  const start = Number(match?.[1] ?? 0);
  const end = Math.min(Number(match?.[2] ?? bytes.length - 1), bytes.length - 1);
  const headers = { get: (key: string) => (key.toLowerCase() === "content-range" ? `bytes ${start}-${end}/${bytes.length}` : null) };
  return {
    ok: true,
    status: 206,
    headers,
    body: {
      cancel: async () => {},
      getReader: () => {
        let sent = 0;
        return {
          read: async () => {
            if (slow) {
              if (signal?.aborted) throw new Error("Aborted");
              if (sent === 0) {
                sent = 1;
                return { done: false, value: bytes.slice(start, Math.min(start + 2, end + 1)) };
              }
              await new Promise((_, reject) => {
                if (signal?.aborted) reject(new Error("Aborted"));
                else signal?.addEventListener("abort", () => reject(new Error("Aborted")), { once: true });
              });
            }
            const value = bytes.slice(start + sent, end + 1);
            sent = end - start + 1;
            if (value.length === 0) return { done: true, value: undefined };
            return { done: false, value };
          },
        };
      },
    },
  };
};

const waitFor = async (check: () => boolean, label: string) => {
  for (let i = 0; i < 200; i += 1) {
    if (check()) return;
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  throw new Error(`Timed out waiting for ${label}`);
};

const { cancelDownload, partFileName, retryDownload, segmentFileName, startDownload, useDownloads } = require("@/lib/downloader") as typeof import("@/lib/downloader");

beforeEach(() => {
  stored.clear();
  requested.length = 0;
});

const probeResponse = () => ({
  ok: true,
  status: 206,
  headers: { get: (key: string) => (key.toLowerCase() === "content-range" ? `bytes 0-0/${bytes.length}` : null) },
  body: { cancel: async () => {} },
});

test("failed multi-piece download keeps pieces and resumes on Retry", async () => {
  let streamCalls = 0;
  (fetch as jest.Mock).mockImplementation(async (_url: string, opts: { headers?: Record<string, string> }) => {
    const range = opts.headers?.Range ?? "";
    if (range === "bytes=0-0") return probeResponse();
    requested.push(range);
    const call = streamCalls;
    streamCalls += 1;
    if (call === 1) {
      const match = /bytes=(\d+)-(\d+)/.exec(range);
      const start = Number(match?.[1] ?? 0);
      let reads = 0;
      return {
        ok: true,
        status: 206,
        headers: { get: (key: string) => (key.toLowerCase() === "content-range" ? `bytes ${start}-${match?.[2]}/${bytes.length}` : null) },
        body: {
          getReader: () => ({
            read: async () => {
              reads += 1;
              if (reads === 1) return { done: false, value: bytes.slice(start, start + 2) };
              throw new Error("Network lost");
            },
          }),
        },
      };
    }
    return rangeResponse(range, false);
  });

  const settings = () => ({ pieces: 2, speedLimitKbps: 0 });
  const id = startDownload("app", "https://example.com/file.bin", "file.bin", settings, { expectedSize: bytes.length });
  const job = () => useDownloads.getState().jobs.find((j) => j.id === id);

  await waitFor(() => job()?.status === "error", "piece failure");
  const seg = (i: number) => new MockFile("/folder", segmentFileName("file.bin", "https://example.com/file.bin", i));
  expect(seg(0).size).toBe(6);
  expect(seg(1).size).toBe(2);

  requested.length = 0;
  retryDownload(id, settings);
  await waitFor(() => job()?.status === "done", "resumed download");

  // Piece 0 was complete, so only the rest of piece 1 was requested.
  expect(requested).toEqual(["bytes=8-11"]);
  const finalFile = new MockFile("/folder", "file.bin");
  expect(Array.from(stored.get(finalFile.uri) ?? [])).toEqual(Array.from(bytes));
  expect(seg(0).exists).toBe(false);
  expect(seg(1).exists).toBe(false);
});

test("cancelled multi-piece download keeps pieces and resumes on Retry", async () => {
  let streamCalls = 0;
  (fetch as jest.Mock).mockImplementation(async (_url: string, opts: { headers?: Record<string, string>; signal?: AbortSignal }) => {
    const range = opts.headers?.Range ?? "";
    if (range === "bytes=0-0") return probeResponse();
    requested.push(range);
    const call = streamCalls;
    streamCalls += 1;
    return rangeResponse(range, call < 3, opts.signal);
  });

  const id = startDownload(
    "app",
    "https://example.com/file.bin",
    "file.bin",
    () => ({ pieces: 3, speedLimitKbps: 0 }),
    { expectedSize: bytes.length },
  );
  const job = () => useDownloads.getState().jobs.find((j) => j.id === id);

  const savedSize = (index: number) => stored.get(`/folder/${segmentFileName("file.bin", "https://example.com/file.bin", index)}`)?.length ?? 0;
  await waitFor(() => [0, 1, 2].every((i) => savedSize(i) >= 2), "first bytes of all pieces");
  cancelDownload(id);
  await waitFor(() => job()?.status === "cancelled", "cancel");
  for (let i = 0; i < 3; i += 1) {
    const seg = new MockFile("/folder", segmentFileName("file.bin", "https://example.com/file.bin", i));
    expect(seg.size).toBe(2);
  }

  requested.length = 0;
  retryDownload(id, () => ({ pieces: 3, speedLimitKbps: 0 }));
  await waitFor(() => job()?.status === "done", "resumed download");

  // Every piece asked only for the bytes it had not saved yet.
  expect(requested).toEqual(["bytes=2-3", "bytes=6-7", "bytes=10-11"]);
  const finalFile = new MockFile("/folder", "file.bin");
  expect(finalFile.exists).toBe(true);
  expect(Array.from(stored.get(finalFile.uri) ?? [])).toEqual(Array.from(bytes));
  expect(new MockFile("/folder", partFileName("file.bin", "https://example.com/file.bin")).exists).toBe(false);
  for (let i = 0; i < 3; i += 1) {
    expect(new MockFile("/folder", segmentFileName("file.bin", "https://example.com/file.bin", i)).exists).toBe(false);
  }
});
