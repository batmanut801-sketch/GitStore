import { parseSourceJson } from "@/lib/source-parse";

const SAMPLE_SOURCE = {
  name: "Sample Repository",
  apps: [
    {
      name: "HotCards",
      catalogID: "project-ef609a2c4e69b5b08edd6380cef28f84",
      bundleIdentifier: "cn.naivetomcat.hotcards",
      developerName: "NaiveTomcat",
      localizedDescription: "GitHub project request: NaiveTomcat/HotCards.",
      subtitle: "HotCards subtitle",
      category: "Exploit",
      iconURL: "https://raw.githubusercontent.com/Sami-Wali/ryP0-repository/main/icons/hotcards.png",
      githubURL: "https://github.com/NaiveTomcat/HotCards",
      updatePolicy: "daily",
      status: { state: "healthy" },
      automation: { repository: "Sami-Wali/ryP0-automation" },
      versions: [
        {
          version: "1.4.0",
          date: "2026-12-20T12:18:06Z",
          downloadURL: "https://github.com/NaiveTomcat/HotCards/releases/download/v1.4.0/HotCards-unsigned.ipa",
          size: 5370356,
          buildVersion: 6,
          releaseChannel: "release",
          sha256: "a3b9a0d29440cf49e498d603545102b10fb7fbd431e21845e0c4ae3793fae196",
          ipaBundleIdentifier: "cn.naivetomcat.hotcards",
          localizedDescription: "## Update",
        },
      ],
    },
    {
      name: "lara-f2",
      bundleIdentifiers: ["com.roooot.lara", "com.roooot.lara.alt"],
      developerName: "roooot",
      category: "Utilities",
      versions: [
        {
          version: "1.0.31",
          date: "2026-12-27T10:24:13Z",
          downloadURL: "https://github.com/Ping-2o/lara-f2/releases/download/v1.0.31/lara-f2.ipa",
          size: "1234567",
          buildVersion: "31",
          releaseChannel: "beta",
          ipaBundleIdentifier: "com.example.calk1.lara",
        },
        {
          version: "1.0.30",
          downloadURL: "https://example.com/files/lara-f2-tip.ipa",
          size: 1000,
        },
      ],
    },
    { name: "No Versions", bundleIdentifier: "com.example.none", versions: [] },
    { bundleIdentifier: "com.example.noname", versions: [{ version: "1.0", downloadURL: "https://example.com/a.ipa" }] },
    {
      name: "Bad Versions Only",
      versions: [
        { version: "", downloadURL: "https://example.com/a.ipa" },
        { version: "1.0", downloadURL: "ftp://example.com/a.ipa" },
      ],
    },
  ],
};

describe("parseSourceJson", () => {
  it("parses the sample repo.json shape and ignores extra fields", () => {
    const parsed = parseSourceJson(JSON.stringify(SAMPLE_SOURCE));
    expect(parsed.name).toBe("Sample Repository");
    expect(parsed.apps).toHaveLength(2);

    const hot = parsed.apps[0];
    expect(hot).toMatchObject({
      name: "HotCards",
      bundleIdentifier: "cn.naivetomcat.hotcards",
      developerName: "NaiveTomcat",
      category: "Exploit",
      iconURL: "https://raw.githubusercontent.com/Sami-Wali/ryP0-repository/main/icons/hotcards.png",
      githubURL: "https://github.com/NaiveTomcat/HotCards",
      description: "GitHub project request: NaiveTomcat/HotCards.",
    });
    expect(hot.versions[0]).toEqual({
      version: "1.4.0",
      date: "2026-12-20T12:18:06Z",
      downloadURL: "https://github.com/NaiveTomcat/HotCards/releases/download/v1.4.0/HotCards-unsigned.ipa",
      size: 5370356,
      buildVersion: "6",
      releaseChannel: "release",
      sha256: "a3b9a0d29440cf49e498d603545102b10fb7fbd431e21845e0c4ae3793fae196",
      localizedDescription: "## Update",
    });
    expect(hot).not.toHaveProperty("catalogID");
    expect(hot.versions[0]).not.toHaveProperty("ipaBundleIdentifier");

    const lara = parsed.apps[1];
    expect(lara.bundleIdentifier).toBe("com.roooot.lara");
    expect(lara.bundleIdentifiers).toEqual(["com.roooot.lara", "com.roooot.lara.alt"]);
    expect(lara.description).toBe("");
    // Version order is kept, numeric strings become numbers, and the downloadURL is left as is.
    expect(lara.versions.map((v) => v.version)).toEqual(["1.0.31", "1.0.30"]);
    expect(lara.versions[0].size).toBe(1234567);
    expect(lara.versions[1].downloadURL).toBe("https://example.com/files/lara-f2-tip.ipa");
  });

  it("skips apps and versions that are not usable", () => {
    const parsed = parseSourceJson(SAMPLE_SOURCE);
    expect(parsed.apps.map((a) => a.name)).toEqual(["HotCards", "lara-f2"]);
  });

  it("shows a clear error when the JSON is not a source", () => {
    expect(() => parseSourceJson({ name: "Not a source" })).toThrow(/top-level "apps" array/);
    expect(() => parseSourceJson({ apps: {} })).toThrow(/top-level "apps" array/);
    expect(() => parseSourceJson("not json")).toThrow(/valid JSON/);
  });
});
