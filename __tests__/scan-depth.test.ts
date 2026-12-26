import { clampDepth, extractFileLinks, tagsWithFilesFor } from "@/lib/scan-depth";

test("clampDepth keeps values in range", () => {
  expect(clampDepth({ topics: 999, pagesPerTopic: 0, releasesPerRepo: 1 })).toEqual({ topics: 40, pagesPerTopic: 1, releasesPerRepo: 5 });
});
test("tagsWithFilesFor grows with depth", () => {
  expect(tagsWithFilesFor(10)).toBe(3);
  expect(tagsWithFilesFor(100)).toBe(20);
});
test("extractFileLinks finds direct links in release notes", () => {
  const body = "Get it [here](https://example.com/dl/My%20App.ipa?raw=1). Also https://github.com/o/r/releases/download/v1/x.deb, and https://example.com/page.html";
  const links = extractFileLinks(body, [".ipa", ".deb"]);
  expect(links.map((l) => l.name)).toEqual(["My App.ipa", "x.deb"]);
  expect(extractFileLinks(body, [".tipa"])).toEqual([]);
  expect(extractFileLinks(null, [".ipa"])).toEqual([]);
});
