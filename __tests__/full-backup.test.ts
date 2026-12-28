jest.mock("expo-document-picker", () => ({}));
jest.mock("expo-file-system", () => ({}));
jest.mock("expo-sharing", () => ({}));
jest.mock("@/store/useAppStore", () => ({ useAppStore: {} }));
jest.mock("@/store/useSourceStore", () => ({ useSourceStore: {}, syncSourceCards: jest.fn() }));
import { ALL_BACKUP_PARTS, buildFullBackup, parseFullBackup } from "@/lib/full-backup";
import type { Source } from "@/store/types";

const SOURCE: Source = {
  id: "source-abc",
  name: "Demo Source",
  owner: "demo",
  repo: "demo/repo",
  input: "demo/repo",
  jsonURL: "https://example.com/repo.json",
  addedAt: "2026-01-01T00:00:00.000Z",
  lastRefreshedAt: "2026-01-02T00:00:00.000Z",
  apps: [
    {
      id: "demo-app",
      name: "Demo App",
      bundleIdentifier: "com.demo.app",
      bundleIdentifiers: ["com.demo.app"],
      developerName: "Demo Dev",
      description: "A demo app.",
      subtitle: "Demo subtitle",
      category: "Utilities",
      iconURL: "https://example.com/icon.png",
      githubURL: "",
      versions: [
        {
          version: "1.0.0",
          date: "2026-01-01",
          downloadURL: "https://example.com/demo.ipa",
          size: 1234,
          sha256: "abc",
          buildVersion: "1",
          releaseChannel: "stable",
          localizedDescription: "First release",
        },
      ],
    },
  ],
};

test("round trip keeps settings and drops token", () => {
  const b = buildFullBackup({ token: "secret", downloadPieces: 6, customSuggestedSearches: ["a"], openWith: "altstore", openWithByApp: { x: "custom" }, minStarsFilter: 10 });
  expect(JSON.stringify(b)).not.toContain("secret");
  const p = parseFullBackup(JSON.parse(JSON.stringify(b)));
  expect(p.downloadPieces).toBe(6);
  expect(p.customSuggestedSearches).toEqual(["a"]);
  expect(p.openWithByApp).toEqual({ x: "custom" });
  expect(p.minStarsFilter).toBe(10);
});
test("rejects wrong file", () => {
  expect(() => parseFullBackup({ apps: [] })).toThrow();
});

describe("backup parts", () => {
  const state = { scanHistory: [{ id: "1" }], removedAppIds: ["a"], apps: [] };
  it("includes history, archived and sources by default", () => {
    const b = buildFullBackup(state, ALL_BACKUP_PARTS, [SOURCE]);
    expect(b.data.scanHistory).toHaveLength(1);
    expect(b.data.removedAppIds).toEqual(["a"]);
    expect(b.data.sources).toEqual([SOURCE]);
  });
  it("leaves out parts that are switched off", () => {
    const b = buildFullBackup(state, { history: false, archived: false, sources: false }, [SOURCE]);
    expect("scanHistory" in b.data).toBe(false);
    expect("removedAppIds" in b.data).toBe(false);
    expect("sources" in b.data).toBe(false);
  });
});

describe("sources in backups", () => {
  it("round trips sources with their apps and versions", () => {
    const b = buildFullBackup({ apps: [] }, ALL_BACKUP_PARTS, [SOURCE]);
    const p = parseFullBackup(JSON.parse(JSON.stringify(b)));
    expect(p.sources).toEqual([SOURCE]);
  });
  it("keeps valid sources and drops malformed records", () => {
    const raw = {
      schema: "gitstore-full-backup",
      schemaVersion: 1,
      data: {
        sources: [
          SOURCE,
          { id: "bad-no-url", name: "No URL" },
          SOURCE,
          "not a source",
          {
            id: "source-partial",
            name: "Partial Source",
            jsonURL: "https://example.com/other.json",
            apps: [
              { id: "ok-app", name: "OK App", versions: [{ version: "2.0", downloadURL: "https://example.com/ok.ipa" }, { version: "" }] },
              { name: "No ID" },
            ],
          },
        ],
      },
    };
    const p = parseFullBackup(raw);
    expect(p.sources?.map((s) => s.id)).toEqual(["source-abc", "source-partial"]);
    const partial = p.sources?.[1];
    expect(partial?.repo).toBe("");
    expect(partial?.apps).toHaveLength(1);
    expect(partial?.apps[0].versions).toHaveLength(1);
    expect(partial?.apps[0].versions[0].size).toBe(0);
  });
  it("accepts a backup that only has sources", () => {
    const p = parseFullBackup({ schema: "gitstore-full-backup", schemaVersion: 1, data: { sources: [SOURCE] } });
    expect(p.sources).toHaveLength(1);
  });
  it("leaves sources out when an old backup has none", () => {
    const b = buildFullBackup({ apps: [] });
    const old = JSON.parse(JSON.stringify(b));
    delete old.data.sources;
    const p = parseFullBackup(old);
    expect(p.sources).toBeUndefined();
  });
});
