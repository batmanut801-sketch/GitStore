jest.mock("expo-document-picker", () => ({}));
jest.mock("expo-file-system", () => ({}));
jest.mock("expo-sharing", () => ({}));
jest.mock("@/store/useAppStore", () => ({ useAppStore: {} }));
import { buildFullBackup, parseFullBackup } from "@/lib/full-backup";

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
  it("includes history and archived by default", () => {
    const b = buildFullBackup(state);
    expect(b.data.scanHistory).toHaveLength(1);
    expect(b.data.removedAppIds).toEqual(["a"]);
  });
  it("leaves out parts that are switched off", () => {
    const b = buildFullBackup(state, { history: false, archived: false });
    expect("scanHistory" in b.data).toBe(false);
    expect("removedAppIds" in b.data).toBe(false);
  });
});
