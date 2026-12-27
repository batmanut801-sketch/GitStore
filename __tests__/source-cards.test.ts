import { isValidIpaRelease } from "@/lib/ipa-validation";
import { sourceCardId, sourceCardsFor, sourceCategory, usableSourceVersion } from "@/lib/source-cards";
import type { Source, SourceApp, SourceVersion } from "@/store/types";

const version = (patch: Partial<SourceVersion>): SourceVersion => ({
  version: "1.0.0",
  date: "2026-12-20T12:18:06Z",
  downloadURL: "https://example.com/apps/demo-1.0.0.ipa",
  size: 5370356,
  sha256: "abc123",
  buildVersion: "6",
  releaseChannel: "release",
  localizedDescription: "## Update",
  ...patch,
});

const app = (patch: Partial<SourceApp>): SourceApp => ({
  id: "demo-app",
  name: "Demo App",
  bundleIdentifier: "com.example.demo",
  bundleIdentifiers: ["com.example.demo"],
  developerName: "Demo Dev",
  description: "A demo app from a source.",
  subtitle: "Demo subtitle",
  category: "Games",
  iconURL: "https://example.com/icon.png",
  githubURL: "https://github.com/example/demo",
  versions: [version({})],
  ...patch,
});

const SOURCE: Source = {
  id: "source-abc",
  name: "Demo Source",
  owner: "example",
  repo: "example/repo",
  input: "example/repo",
  jsonURL: "https://raw.githubusercontent.com/example/repo/main/repo.json",
  lastRefreshedAt: "2026-12-27T10:00:00Z",
  addedAt: "2026-12-27T10:00:00Z",
  apps: [
    app({}),
    app({
      id: "mismatch-app",
      name: "lara-f2",
      bundleIdentifier: "com.roooot.lara",
      category: "Utilities",
      versions: [
        version({
          version: "1.0.31",
          downloadURL: "https://github.com/Ping-2o/lara-f2/releases/download/v1.0.31/lara-f2.ipa",
          size: 1234567,
        }),
        // Unknown size and a non-.ipa link stay only in the Sources tab.
        version({ version: "1.0.30", size: 0 }),
        version({ version: "1.0.29", downloadURL: "https://example.com/download?id=1" }),
      ],
    }),
    app({ id: "no-usable-versions", name: "Empty", versions: [version({ size: 0 })] }),
  ],
};

describe("sourceCardsFor", () => {
  it("turns source apps into catalog cards and valid IPA releases", () => {
    const { apps, releases } = sourceCardsFor(SOURCE);

    expect(apps.map((a) => a.id)).toEqual([sourceCardId("source-abc", "demo-app"), sourceCardId("source-abc", "mismatch-app")]);
    const demo = apps[0];
    expect(demo).toMatchObject({
      name: "Demo App",
      displayName: "Demo App",
      repo: "example/repo",
      category: "Games",
      iconUrl: "https://example.com/icon.png",
      inCatalog: true,
      sourceId: "source-abc",
      sourceAppId: "demo-app",
    });

    // Only usable versions become releases; the downloadURL is kept as is.
    expect(releases.map((r) => `${r.appId}@${r.versionTag}`)).toEqual([
      `${sourceCardId("source-abc", "demo-app")}@1.0.0`,
      `${sourceCardId("source-abc", "mismatch-app")}@1.0.31`,
    ]);
    expect(releases[1].ipaUrl).toBe("https://github.com/Ping-2o/lara-f2/releases/download/v1.0.31/lara-f2.ipa");
    expect(releases.every(isValidIpaRelease)).toBe(true);
  });

  it("gives each source app a stable unique card id and a front rank", () => {
    const { apps } = sourceCardsFor(SOURCE);
    const again = sourceCardsFor(SOURCE).apps;
    expect(apps.map((a) => a.id)).toEqual(again.map((a) => a.id));
    expect(new Set(apps.map((a) => a.id)).size).toBe(apps.length);
    expect(apps.every((a) => a.rank < 0)).toBe(true);
  });

  it("maps AltStore categories to GitStore categories", () => {
    expect(sourceCategory("Games", app({}))).toBe("Games");
    expect(sourceCategory("utilities", app({}))).toBe("Utilities");
    expect(sourceCategory("Entertainment", app({ name: "Player", subtitle: "Video and music player", description: "" }))).toBe("Media & Streaming");
    expect(sourceCategory("Exploit", app({ subtitle: "Plain tool", description: "A tool for iOS" }))).toBe("Utilities");
  });

  it("rejects versions without a real .ipa link or a known size", () => {
    expect(usableSourceVersion(version({ size: 0 }))).toBe(false);
    expect(usableSourceVersion(version({ downloadURL: "https://example.com/download?id=1" }))).toBe(false);
    expect(usableSourceVersion(version({ version: "latest" }))).toBe(false);
    expect(usableSourceVersion(version({}))).toBe(true);
  });
});
