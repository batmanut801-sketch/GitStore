jest.mock("expo-document-picker", () => ({}));
jest.mock("expo-file-system", () => ({}));
jest.mock("expo-sharing", () => ({}));
jest.mock("expo-secure-store", () => ({
  getItemAsync: jest.fn(async () => null),
  setItemAsync: jest.fn(async () => undefined),
  deleteItemAsync: jest.fn(async () => undefined),
}));
jest.mock("@/lib/sources", () => ({
  refreshSourceData: jest.fn(),
  resolveSourceInput: jest.fn(),
}));

import { refreshSourceData } from "@/lib/sources";
import { sourceCardId, sourceCardsFor } from "@/lib/source-cards";
import { refreshStaleSources, syncSourceCards, useSourceStore } from "@/store/useSourceStore";
import { useAppStore } from "@/store/useAppStore";
import type { Source } from "@/store/types";

const mockRefresh = refreshSourceData as jest.MockedFunction<typeof refreshSourceData>;

const version = (patch: Partial<Source["apps"][number]["versions"][number]> = {}) => ({
  version: "1.0.0",
  date: "2026-12-20T12:18:06Z",
  downloadURL: "https://example.com/apps/demo-1.0.0.ipa",
  size: 5370356,
  sha256: "abc123",
  buildVersion: "1",
  releaseChannel: "release",
  localizedDescription: "First release",
  ...patch,
});

const makeSource = (id: string, appId: string, appName: string): Source => ({
  id,
  name: `Source ${id}`,
  owner: "example",
  repo: `example/${id}`,
  input: `example/${id}`,
  jsonURL: `https://example.com/${id}/repo.json`,
  addedAt: "2026-12-27T10:00:00Z",
  lastRefreshedAt: "2026-12-27T10:00:00Z",
  apps: [
    {
      id: appId,
      name: appName,
      bundleIdentifier: `com.example.${appId}`,
      bundleIdentifiers: [`com.example.${appId}`],
      developerName: "Demo Dev",
      description: "A demo app.",
      subtitle: "Demo subtitle",
      category: "Utilities",
      iconURL: "https://example.com/icon.png",
      githubURL: "",
      versions: [version()],
    },
  ],
});

const SOURCE = makeSource("source-abc", "demo-app", "Demo App");
const OTHER = makeSource("source-xyz", "other-app", "Other App");
const CARD_ID = sourceCardId(SOURCE.id, "demo-app");
const OTHER_CARD_ID = sourceCardId(OTHER.id, "other-app");

const emptyAppState = () => ({
  apps: [],
  releases: [],
  tracked: [],
  removedAppIds: [],
  discovered: [],
  pinnedTopIds: [],
  hiddenTopIds: [],
  scanHistory: [],
  customCategories: [],
  customSuggestedSearches: [],
  scanError: null,
  updatesError: null,
});

beforeEach(() => {
  jest.clearAllMocks();
  useSourceStore.setState({ sources: [] });
  useAppStore.setState(emptyAppState());
});

describe("refreshAllSources", () => {
  it("refreshes every source, updates cards, and flags a newer version", async () => {
    useSourceStore.setState({ sources: [SOURCE] });
    syncSourceCards();
    const cards = sourceCardsFor(SOURCE);
    useAppStore.setState({
      apps: cards.apps,
      releases: cards.releases,
      tracked: [
        {
          appId: CARD_ID,
          currentVersion: "1.0.0",
          latestVersion: "1.0.0",
          hasUpdate: false,
          trackedAt: "2026-12-27T10:00:00Z",
          currentPublishedAt: "2026-12-20T12:18:06Z",
        },
      ],
    });
    const updated: Source = {
      ...SOURCE,
      lastRefreshedAt: "2026-12-28T10:00:00Z",
      apps: [{ ...SOURCE.apps[0], versions: [version({ version: "1.1.0", date: "2026-12-28T09:00:00Z", downloadURL: "https://example.com/apps/demo-1.1.0.ipa" })] }],
    };
    mockRefresh.mockResolvedValue(updated);

    const res = await useSourceStore.getState().refreshAllSources();

    expect(res).toEqual({ refreshed: 1, failed: 0 });
    expect(useSourceStore.getState().sources[0].lastRefreshedAt).toBe("2026-12-28T10:00:00Z");
    const state = useAppStore.getState();
    expect(state.releases.some((r) => r.id === `${CARD_ID}@1.1.0`)).toBe(true);
    expect(state.releases.some((r) => r.id === `${CARD_ID}@1.0.0`)).toBe(false);
    expect(state.tracked.find((t) => t.appId === CARD_ID)).toMatchObject({
      currentVersion: "1.0.0",
      latestVersion: "1.1.0",
      hasUpdate: true,
      lastCheckedAt: "2026-12-28T10:00:00Z",
    });
  });

  it("keeps refreshing other sources when one source fails", async () => {
    useSourceStore.setState({ sources: [SOURCE, OTHER] });
    syncSourceCards();
    mockRefresh.mockImplementation(async (source) => {
      if (source.id === OTHER.id) throw new Error("network error");
      return { ...source, lastRefreshedAt: "2026-12-28T10:00:00Z" };
    });
    const warn = jest.spyOn(console, "warn").mockImplementation(() => {});

    const res = await useSourceStore.getState().refreshAllSources();

    expect(res).toEqual({ refreshed: 1, failed: 1 });
    expect(useAppStore.getState().apps.some((a) => a.id === CARD_ID)).toBe(true);
    expect(useAppStore.getState().apps.some((a) => a.id === OTHER_CARD_ID)).toBe(true);
    expect(warn).toHaveBeenCalled();
    warn.mockRestore();
  });

  it("does not bring back untracked source cards on refresh", async () => {
    useSourceStore.setState({ sources: [SOURCE] });
    syncSourceCards();
    const cards = sourceCardsFor(SOURCE);
    useAppStore.setState({ apps: cards.apps, releases: cards.releases, tracked: [] });
    mockRefresh.mockResolvedValue({ ...SOURCE, lastRefreshedAt: "2026-12-28T10:00:00Z" });

    await useSourceStore.getState().refreshAllSources();

    expect(useAppStore.getState().apps.some((a) => a.id === CARD_ID)).toBe(true);
    expect(useAppStore.getState().tracked).toEqual([]);
  });
});

describe("refreshStaleSources", () => {
  it("refreshes only sources older than the age limit", async () => {
    const fresh: Source = { ...OTHER, lastRefreshedAt: new Date().toISOString() };
    useSourceStore.setState({ sources: [SOURCE, fresh] });
    syncSourceCards();
    mockRefresh.mockImplementation(async (source) => ({ ...source, lastRefreshedAt: new Date().toISOString() }));

    const res = await refreshStaleSources();

    expect(res).toEqual({ refreshed: 1, failed: 0 });
    expect(mockRefresh).toHaveBeenCalledTimes(1);
    expect(mockRefresh.mock.calls[0][0].id).toBe(SOURCE.id);
  });
});

describe("removeSource", () => {
  it("clears source cards, releases, tracking, top cards and removed ids", () => {
    useSourceStore.setState({ sources: [SOURCE] });
    syncSourceCards();
    const cards = sourceCardsFor(SOURCE);
    const kept = { ...emptyAppState(), apps: [{ ...cards.apps[0], id: "github-app", sourceId: undefined, sourceAppId: undefined }], releases: [{ ...cards.releases[0], id: "github-app@9.9.9", appId: "github-app" }], tracked: [{ appId: CARD_ID, currentVersion: "1.0.0", latestVersion: "1.0.0", hasUpdate: false, trackedAt: "2026-12-27T10:00:00Z" }] };
    useAppStore.setState({
      ...kept,
      releases: [...cards.releases, ...kept.releases],
      pinnedTopIds: [CARD_ID, "github-app"],
      hiddenTopIds: [CARD_ID],
      removedAppIds: [CARD_ID],
      discovered: [cards.releases[0].id, "github-app@9.9.9"],
    });

    useSourceStore.getState().removeSource(SOURCE.id);

    expect(useSourceStore.getState().sources).toEqual([]);
    const state = useAppStore.getState();
    expect(state.apps.map((a) => a.id)).toEqual(["github-app"]);
    expect(state.releases.map((r) => r.id)).toEqual(["github-app@9.9.9"]);
    expect(state.tracked).toEqual([]);
    expect(state.pinnedTopIds).toEqual(["github-app"]);
    expect(state.hiddenTopIds).toEqual([]);
    expect(state.removedAppIds).toEqual([]);
    expect(state.discovered).toEqual(["github-app@9.9.9"]);
  });

  it("clears saved source ids even when the card was already removed", () => {
    useSourceStore.setState({ sources: [SOURCE] });
    useAppStore.setState({
      ...emptyAppState(),
      apps: [],
      releases: [],
      removedAppIds: [CARD_ID, "github-app"],
      pinnedTopIds: [CARD_ID],
      hiddenTopIds: [CARD_ID],
      tracked: [{ appId: CARD_ID, currentVersion: "1.0.0", latestVersion: "1.0.0", hasUpdate: false, trackedAt: "2026-12-27T10:00:00Z" }],
    });

    useSourceStore.getState().removeSource(SOURCE.id);

    const state = useAppStore.getState();
    expect(state.removedAppIds).toEqual(["github-app"]);
    expect(state.pinnedTopIds).toEqual([]);
    expect(state.hiddenTopIds).toEqual([]);
    expect(state.tracked).toEqual([]);
  });
});
