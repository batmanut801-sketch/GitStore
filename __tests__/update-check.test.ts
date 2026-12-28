jest.mock("expo-file-system", () => ({}));
jest.mock("expo-secure-store", () => ({
  getItemAsync: jest.fn(async () => null),
  setItemAsync: jest.fn(async () => undefined),
  deleteItemAsync: jest.fn(async () => undefined),
}));

import { useActivityLog } from "@/lib/activity-log";
import { deviceStorage } from "@/store/deviceStorage";
import { appStorage, useStorageStatus } from "@/store/storage";
import { useAppStore } from "@/store/useAppStore";
import type { IndexedApp, TrackedApp } from "@/store/types";

const app = (id: string, repo: string): IndexedApp => ({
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
});

const tracked = (appId: string, currentVersion: string): TrackedApp => ({
  appId,
  currentVersion,
  latestVersion: currentVersion,
  hasUpdate: false,
  trackedAt: "2026-01-01T00:00:00.000Z",
  currentPublishedAt: "2026-01-01T00:00:00.000Z",
});

const ghRelease = (repo: string, tag: string) => ({
  tag_name: tag,
  name: tag,
  body: "",
  published_at: "2026-12-20T00:00:00Z",
  created_at: "2026-12-20T00:00:00Z",
  html_url: `https://github.com/${repo}/releases/tag/${tag}`,
  draft: false,
  prerelease: false,
  assets: [
    {
      name: "App.ipa",
      size: 1024,
      download_count: 1,
      browser_download_url: `https://github.com/${repo}/releases/download/${tag}/App.ipa`,
    },
  ],
});

const okJson = (data: unknown): Response =>
  ({
    ok: true,
    status: 200,
    headers: { get: () => null },
    json: async () => data,
  }) as unknown as Response;

const mockReleases = (byRepo: Record<string, ReturnType<typeof ghRelease>[]>) => {
  const fetchMock = jest.fn(async (input: string) => {
    const match = /\/repos\/([^/]+\/[^/]+)\/releases/.exec(String(input));
    if (!match) throw new Error(`Unexpected request: ${input}`);
    const releases = byRepo[match[1]];
    if (!releases) return { ok: false, status: 404, headers: { get: () => null }, json: async () => ({}) } as unknown as Response;
    return okJson(releases);
  });
  globalThis.fetch = fetchMock as unknown as typeof fetch;
  return fetchMock;
};

const setFakeStore = (apps: IndexedApp[], rows: TrackedApp[]) => {
  useAppStore.setState({
    apps,
    releases: [],
    tracked: rows,
    checkingUpdates: false,
    updatesError: null,
    checkProgress: { done: 0, total: 0 },
    token: "test-token",
    useToken: true,
  });
};

beforeAll(async () => {
  await useAppStore.persist.rehydrate();
  useStorageStatus.setState({ phase: "ready", saving: false, saveFailed: false });
});

beforeEach(() => {
  useActivityLog.setState({ entries: [] });
  useStorageStatus.setState({ phase: "ready", saving: false, saveFailed: false });
});

afterEach(() => {
  jest.restoreAllMocks();
});

describe("checkUpdates", () => {
  it("marks a newer release as an update and reads only the newest release", async () => {
    const fetchMock = mockReleases({
      "alpha/one": [ghRelease("alpha/one", "v1.1.0"), ghRelease("alpha/one", "v1.0.0")],
      "beta/two": [ghRelease("beta/two", "v2.0.0")],
    });
    setFakeStore(
      [app("alpha-one", "alpha/one"), app("beta-two", "beta/two")],
      [tracked("alpha-one", "v1.0.0"), tracked("beta-two", "v2.0.0")],
    );

    const checked = await useAppStore.getState().checkUpdates();

    expect(checked).toBe(2);
    const state = useAppStore.getState();
    expect(state.checkingUpdates).toBe(false);
    expect(state.tracked.find((t) => t.appId === "alpha-one")).toMatchObject({ latestVersion: "v1.1.0", hasUpdate: true });
    expect(state.tracked.find((t) => t.appId === "beta-two")).toMatchObject({ latestVersion: "v2.0.0", hasUpdate: false });
    expect(state.tracked.every((t) => typeof t.lastCheckedAt === "string")).toBe(true);
    // Fast check: the small release page is requested, and reading stops at the newest release with a file.
    expect(fetchMock.mock.calls.some(([url]) => String(url).includes("/repos/alpha/one/releases?per_page=10"))).toBe(true);
    expect(state.releases.filter((r) => r.appId === "alpha-one")).toHaveLength(1);
    const log = useActivityLog.getState().entries.map((e) => e.text).join("\n");
    expect(log).toContain("alpha/one: update available");
    expect(log).toContain("beta/two: up to date");
  });

  it("batches state updates and coalesces saves for many apps", async () => {
    const count = 24;
    const byRepo: Record<string, ReturnType<typeof ghRelease>[]> = {};
    const apps: IndexedApp[] = [];
    const rows: TrackedApp[] = [];
    for (let i = 0; i < count; i += 1) {
      const id = `app-${i}`;
      const repo = `owner-${i}/repo-${i}`;
      apps.push(app(id, repo));
      rows.push(tracked(id, "v1.0.0"));
      byRepo[repo] = [ghRelease(repo, "v2.0.0")];
    }
    mockReleases(byRepo);
    setFakeStore(apps, rows);

    let stateUpdates = 0;
    const unsubscribe = useAppStore.subscribe(() => {
      stateUpdates += 1;
    });
    const writeSpy = jest.spyOn(deviceStorage, "setItem");

    const checked = await useAppStore.getState().checkUpdates();
    await new Promise((resolve) => setTimeout(resolve, 20));
    unsubscribe();

    expect(checked).toBe(count);
    const state = useAppStore.getState();
    expect(state.checkProgress).toEqual({ done: count, total: count });
    expect(state.tracked).toHaveLength(count);
    expect(state.tracked.every((t) => t.hasUpdate && t.latestVersion === "v2.0.0")).toBe(true);

    // One state update per batch of 8 apps, not one per app.
    expect(stateUpdates).toBeLessThanOrEqual(8);
    // Fewer device writes than state updates, and the last write holds the full result.
    expect(writeSpy.mock.calls.length).toBeLessThanOrEqual(stateUpdates);
    const lastWrite = writeSpy.mock.calls[writeSpy.mock.calls.length - 1];
    const saved = JSON.parse(String(lastWrite[1]));
    expect(saved.state.tracked).toHaveLength(count);
    expect(saved.state.tracked.every((t: TrackedApp) => typeof t.lastCheckedAt === "string")).toBe(true);
  });

  it("appStorage writes only the newest value when many saves arrive at once", async () => {
    const storage = appStorage<{ n: number }>();
    const writeSpy = jest.spyOn(deviceStorage, "setItem");
    const saves: unknown[] = [];
    for (let n = 1; n <= 50; n += 1) {
      saves.push(storage.setItem("update-check-coalesce-test", { state: { n }, version: 0 }));
    }
    await Promise.all(saves);

    expect(writeSpy).toHaveBeenCalledTimes(1);
    const saved = JSON.parse(String(writeSpy.mock.calls[0][1]));
    expect(saved.state.n).toBe(50);
  });
});
