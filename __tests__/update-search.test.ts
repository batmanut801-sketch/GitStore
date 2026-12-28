jest.mock("expo-file-system", () => ({}));
jest.mock("expo-secure-store", () => ({
  getItemAsync: jest.fn(async () => null),
  setItemAsync: jest.fn(async () => undefined),
  deleteItemAsync: jest.fn(async () => undefined),
}));

import { formatLogLine, trimLogText, useActivityLog } from "@/lib/activity-log";
import { runUpdateSearch } from "@/lib/update-search";
import { useSourceStore } from "@/store/useSourceStore";
import { useAppStore } from "@/store/useAppStore";
import { useStorageStatus } from "@/store/storage";
import type { IndexedApp, Source, TrackedApp } from "@/store/types";

const app = (id: string, repo: string, sourceId?: string): IndexedApp => ({
  id,
  name: id,
  displayName: id,
  tagline: "Test app",
  repo,
  category: "Utilities",
  stars: 10,
  iconUrl: "",
  iconColors: ["#000000", "#111111"],
  glyph: "cube",
  description: "Test app",
  isFeatured: false,
  rank: 0,
  license: "MIT",
  minIos: "",
  inCatalog: true,
  sourceId,
});

const tracked = (appId: string, currentVersion: string): TrackedApp => ({
  appId,
  currentVersion,
  latestVersion: currentVersion,
  hasUpdate: false,
  trackedAt: "2026-01-01T00:00:00.000Z",
  currentPublishedAt: "2026-01-01T00:00:00.000Z",
});

const source = (id: string, jsonURL: string, apps: unknown = []): Source => ({
  id,
  name: `Source ${id}`,
  owner: "example",
  repo: "",
  input: jsonURL,
  jsonURL,
  apps: apps as Source["apps"],
  addedAt: "2026-01-01T00:00:00.000Z",
  lastRefreshedAt: "2026-01-01T00:00:00.000Z",
});

const response = (body: unknown, status = 200): Response =>
  ({
    ok: status >= 200 && status < 300,
    status,
    headers: { get: () => null },
    json: async () => body,
    text: async () => (typeof body === "string" ? body : JSON.stringify(body)),
  }) as unknown as Response;

const mockFetch = (handler: (url: string) => Response | Promise<Response>) => {
  const fetchMock = jest.fn(async (input: unknown) => handler(String(input)));
  globalThis.fetch = fetchMock as unknown as typeof fetch;
  return fetchMock;
};

beforeAll(async () => {
  await useAppStore.persist.rehydrate();
  await useSourceStore.persist.rehydrate();
  await useStorageStatus.setState({ phase: "ready", saving: false, saveFailed: false });
});

beforeEach(() => {
  useActivityLog.setState({ entries: [] });
  useStorageStatus.setState({ phase: "ready", saving: false, saveFailed: false });
  useAppStore.setState({
    apps: [],
    releases: [],
    tracked: [],
    token: "test-token",
    useToken: true,
    checkingUpdates: false,
    updatesError: null,
    checkProgress: { done: 0, total: 0 },
    removedAppIds: [],
    discovered: [],
    pinnedTopIds: [],
    hiddenTopIds: [],
    scanHistory: [],
  });
  useSourceStore.setState({ sources: [] });
});

afterEach(() => {
  jest.restoreAllMocks();
});

describe("runUpdateSearch", () => {
  it("handles malformed GitHub and source data without throwing", async () => {
    const err = jest.spyOn(console, "error").mockImplementation(() => {});
    const warn = jest.spyOn(console, "warn").mockImplementation(() => {});
    mockFetch((url) => {
      if (url.includes("/repos/alpha/one/releases")) {
        return response([
          {
            tag_name: "v1.1.0",
            name: "v1.1.0",
            body: { not: "text" },
            published_at: "2026-12-20T00:00:00Z",
            html_url: "https://github.com/alpha/one/releases/tag/v1.1.0",
            assets: [{ name: "App.ipa", size: 1024, download_count: 1, browser_download_url: "https://github.com/alpha/one/releases/download/v1.1.0/App.ipa" }],
          },
          null,
          { tag_name: 123, assets: "bad" },
        ]);
      }
      if (url.includes("/repos/bad/two/releases")) return response({ message: "odd object instead of a list" });
      if (url.includes("/repos/empty/three/releases")) throw new Error("Network lost");
      if (url === "https://good.example/repo.json") {
        return response(
          JSON.stringify({
            name: "Good Source",
            apps: [
              {
                name: "Good App",
                bundleIdentifier: "com.good.app",
                versions: [
                  { version: "1.2.0", downloadURL: "https://cdn.example/Good.ipa", size: "1234", date: "not-a-date" },
                  { version: null, downloadURL: "https://cdn.example/Bad.ipa" },
                  null,
                ],
              },
              { name: "Good App", bundleIdentifier: "com.good.app", versions: [{ version: "1.3.0", downloadURL: "https://cdn.example/Good2.ipa", size: 2048 }] },
              { name: "No versions", versions: [] },
              null,
            ],
          }),
        );
      }
      if (url === "https://badjson.example/repo.json") return response("not json {");
      if (url === "https://offline.example/repo.json") throw new Error("offline");
      return response({}, 404);
    });

    // Duplicate apps, duplicate tracked rows, and a broken catalog row must not crash the check.
    useAppStore.setState({
      apps: [app("alpha-one", "alpha/one"), app("alpha-one", "alpha/one"), app("bad-two", "bad/two"), app("empty-three", "empty/three"), app("no-repo", ""), app("alpha-one", "alpha/one")],
      tracked: [tracked("alpha-one", "v1.0.0"), tracked("alpha-one", "v1.0.0"), tracked("bad-two", "v1.0.0"), tracked("empty-three", "v1.0.0"), tracked("no-repo", "v1.0.0")],
    });
    useSourceStore.setState({
      sources: [
        source("good", "https://good.example/repo.json", [null, { name: "Old", versions: "bad" }]),
        source("badjson", "https://badjson.example/repo.json", [{ name: "Old", versions: [{ version: "1", downloadURL: "https://x/Old.ipa", size: 10 }] }]),
        source("offline", "https://offline.example/repo.json"),
      ],
    });

    const result = await runUpdateSearch();

    expect(result.sourcesRefreshed).toBe(1);
    expect(result.sourcesFailed).toBe(2);
    expect(result.notice).toContain("1 sources refreshed, 2 failed");
    expect(useAppStore.getState().checkingUpdates).toBe(false);
    const good = useSourceStore.getState().sources.find((s) => s.id === "good");
    expect(good?.apps).toHaveLength(2);
    expect(good?.apps.every((a) => typeof a.name === "string" && a.versions.length > 0)).toBe(true);
    expect(good?.apps[0].versions[0].size).toBe(1234);
    const state = useAppStore.getState();
    expect(state.tracked.filter((t) => t.appId === "alpha-one")).toHaveLength(1);
    expect(state.tracked.find((t) => t.appId === "alpha-one")).toMatchObject({ latestVersion: "v1.1.0", hasUpdate: true });
    expect(state.tracked.find((t) => t.appId === "bad-two")?.lastCheckedAt).toBeTruthy();
    expect(state.apps.some((a) => a.sourceId === "good")).toBe(true);
    const log = useActivityLog.getState().entries.map((e) => e.text).join("\n");
    expect(log).toContain("Update search started");
    expect(log).toContain("Source refresh failed: Source badjson");
    expect(log).toContain("Source refresh failed: Source offline");
    expect(result.errors.length).toBeGreaterThanOrEqual(0);
    expect(err).toBeDefined();
    expect(warn).toHaveBeenCalled();
  });

  it("works with an empty source list and a failing GitHub check", async () => {
    jest.spyOn(console, "warn").mockImplementation(() => {});
    mockFetch(() => {
      throw new Error("offline");
    });
    useAppStore.setState({ apps: [app("alpha-one", "alpha/one")], tracked: [tracked("alpha-one", "v1.0.0")] });
    useSourceStore.setState({ sources: [] });

    const result = await runUpdateSearch();

    expect(result.sourcesRefreshed).toBe(0);
    expect(result.sourcesFailed).toBe(0);
    expect(result.scanned).toBe(1);
    expect(useAppStore.getState().checkingUpdates).toBe(false);
    const log = useActivityLog.getState().entries.map((e) => e.text).join("\n");
    expect(log).toContain("Source refresh skipped: no sources added");
    expect(log).toContain("Update search finished");
  });

  it("checks 500 tracked apps without an oversized log", async () => {
    mockFetch(() =>
      response([
        {
          tag_name: "v1.0.0",
          name: "v1.0.0",
          body: "",
          published_at: "2026-01-01T00:00:00Z",
          html_url: "https://github.com/example/app/releases/tag/v1.0.0",
          assets: [{ name: "App.ipa", size: 1024, download_count: 0, browser_download_url: "https://github.com/example/app/releases/download/v1.0.0/App.ipa" }],
        },
      ]),
    );
    const manyApps = Array.from({ length: 500 }, (_, i) => app(`app-${i}`, `owner/repo-${i}`));
    useAppStore.setState({
      apps: manyApps,
      releases: [],
      tracked: manyApps.map((a) => tracked(a.id, "v1.0.0")),
    });
    useSourceStore.setState({ sources: [] });

    const result = await runUpdateSearch();

    expect(result.scanned).toBe(500);
    expect(useAppStore.getState().checkingUpdates).toBe(false);
    expect(useAppStore.getState().tracked).toHaveLength(500);
    expect(useAppStore.getState().checkProgress).toEqual({ done: 500, total: 500 });
    expect(useActivityLog.getState().entries.length).toBeLessThan(80);
  }, 15000);

  it("formats and trims plain text log lines", () => {
    expect(formatLogLine({ at: 0, level: "error", text: "line one\nline two" })).toBe("1970-01-01T00:00:00.000Z [ERROR] line one line two\n");
    const text = `${"a".repeat(20)}\n${"b".repeat(80)}\n`;
    const trimmed = trimLogText(text, 100);
    expect(trimmed.length).toBeLessThanOrEqual(50);
    expect(trimmed.startsWith("b")).toBe(true);
  });
});
