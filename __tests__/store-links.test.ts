import { extractStoreLinks } from "@/lib/store-links";

describe("extractStoreLinks", () => {
  it("finds app store, altstore and ipa links", () => {
    const l = extractStoreLinks("Get it https://apps.apple.com/us/app/x/id1 or altstore://source?url=a, https://x.com/a/B.ipa.");
    expect(l.map((x) => x.kind)).toEqual(["appstore", "altstore", "ipa"]);
  });
  it("ignores plain links", () => {
    expect(extractStoreLinks("https://example.com")).toEqual([]);
  });
});
