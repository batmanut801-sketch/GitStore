jest.mock("expo-document-picker", () => ({}));
jest.mock("expo-file-system", () => ({}));
jest.mock("expo-sharing", () => ({}));
jest.mock("expo-secure-store", () => ({
  getItemAsync: jest.fn(async () => null),
  setItemAsync: jest.fn(async () => undefined),
  deleteItemAsync: jest.fn(async () => undefined),
}));

import { ALL_BACKUP_PARTS, buildFullBackup, restoreFullBackupText } from "@/lib/full-backup";
import { sourceCardId, sourceCardsFor } from "@/lib/source-cards";
import { syncSourceCards, useSourceStore } from "@/store/useSourceStore";
import { useAppStore } from "@/store/useAppStore";
import type { Source } from "@/store/types";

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

const resetStores = () => {
  useSourceStore.setState({ sources: [] });
  useAppStore.setState(emptyAppState());
};

const appStateWithSource = (source: Source, tracked = true) => {
  const cards = sourceCardsFor(source);
  const cardId = cards.apps[0]?.id ?? "";
  const release = cards.releases[0];
  return {
    ...emptyAppState(),
    apps: cards.apps,
    releases: cards.releases,
    tracked:
      tracked && release
        ? [
            {
              appId: cardId,
              currentVersion: release.versionTag,
              latestVersion: release.versionTag,
              hasUpdate: false,
              trackedAt: "2026-12-27T10:00:00Z",
              currentPublishedAt: release.publishedAt,
              lastCheckedAt: source.lastRefreshedAt,
            },
          ]
        : [],
  };
};

beforeEach(resetStores);

describe("restoreFullBackupText", () => {
  it("restores sources and rebuilds their catalog cards and releases", () => {
    useSourceStore.setState({ sources: [SOURCE] });
    useAppStore.setState(appStateWithSource(SOURCE));
    const backup = buildFullBackup(useAppStore.getState() as unknown as Record<string, unknown>, ALL_BACKUP_PARTS, useSourceStore.getState().sources);

    resetStores();
    const res = restoreFullBackupText(JSON.stringify(backup));

    expect(res.ok).toBe(true);
    expect(res.message).toContain("1 source");
    expect(useSourceStore.getState().sources).toEqual([SOURCE]);
    const state = useAppStore.getState();
    const card = state.apps.find((a) => a.id === CARD_ID);
    expect(card).toMatchObject({ name: "Demo App", sourceId: SOURCE.id, sourceAppId: "demo-app", inCatalog: true });
    expect(state.releases.some((r) => r.id === `${CARD_ID}@1.0.0`)).toBe(true);
    expect(state.tracked.map((t) => t.appId)).toEqual([CARD_ID]);
  });

  it("keeps source cards untracked when the backup has no tracked row for them", () => {
    useSourceStore.setState({ sources: [SOURCE] });
    useAppStore.setState(appStateWithSource(SOURCE, false));
    const backup = buildFullBackup(useAppStore.getState() as unknown as Record<string, unknown>, ALL_BACKUP_PARTS, useSourceStore.getState().sources);

    resetStores();
    restoreFullBackupText(JSON.stringify(backup));

    expect(useAppStore.getState().apps.some((a) => a.id === CARD_ID)).toBe(true);
    expect(useAppStore.getState().tracked).toEqual([]);
  });

  it("does not bring back an archived source card on restore", () => {
    useSourceStore.setState({ sources: [SOURCE] });
    const state = appStateWithSource(SOURCE, false);
    const archived = {
      ...state,
      apps: state.apps.filter((a) => a.id !== CARD_ID),
      releases: state.releases.filter((r) => r.appId !== CARD_ID),
      removedAppIds: [CARD_ID],
    };
    useAppStore.setState(archived);
    const backup = buildFullBackup(archived as unknown as Record<string, unknown>, ALL_BACKUP_PARTS, useSourceStore.getState().sources);

    resetStores();
    restoreFullBackupText(JSON.stringify(backup));

    expect(useSourceStore.getState().sources).toHaveLength(1);
    expect(useAppStore.getState().apps.some((a) => a.id === CARD_ID)).toBe(false);
    expect(useAppStore.getState().removedAppIds).toContain(CARD_ID);
  });

  it("keeps current sources when the sources part is switched off", () => {
    useSourceStore.setState({ sources: [OTHER] });
    syncSourceCards();
    useAppStore.setState({ tracked: useAppStore.getState().tracked });

    const backup = buildFullBackup(
      { ...emptyAppState(), apps: appStateWithSource(SOURCE).apps, releases: appStateWithSource(SOURCE).releases },
      ALL_BACKUP_PARTS,
      [SOURCE],
    );
    const res = restoreFullBackupText(JSON.stringify(backup), { ...ALL_BACKUP_PARTS, sources: false });

    expect(res.ok).toBe(true);
    expect(useSourceStore.getState().sources.map((s) => s.id)).toEqual([OTHER.id]);
    const apps = useAppStore.getState().apps;
    expect(apps.some((a) => a.id === CARD_ID)).toBe(false);
    expect(apps.some((a) => a.id === sourceCardId(OTHER.id, "other-app"))).toBe(true);
  });

  it("keeps current sources and rebuilds their cards from an old backup without sources", () => {
    useSourceStore.setState({ sources: [SOURCE] });
    const old = buildFullBackup({ apps: [] });
    const json = JSON.parse(JSON.stringify(old));
    delete json.data.sources;

    const res = restoreFullBackupText(JSON.stringify(json));

    expect(res.ok).toBe(true);
    expect(useSourceStore.getState().sources).toEqual([SOURCE]);
    expect(useAppStore.getState().apps.some((a) => a.id === CARD_ID)).toBe(true);
  });

  it("reports a readable error for bad files and keeps saved data", () => {
    useSourceStore.setState({ sources: [SOURCE] });
    const res = restoreFullBackupText("not json");
    expect(res.ok).toBe(false);
    expect(useSourceStore.getState().sources).toEqual([SOURCE]);
  });
});
