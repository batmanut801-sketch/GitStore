jest.mock("expo-file-system", () => ({}));
jest.mock("expo/fetch", () => ({ fetch: jest.fn() }));
import { splitRanges } from "@/lib/downloader";
import { customSchemeUrl } from "@/lib/sideload";

test("splitRanges covers every byte once", () => {
  const r = splitRanges(10, 3);
  expect(r).toEqual([[0, 3], [4, 7], [8, 9]]);
  expect(splitRanges(2, 8)).toEqual([[0, 0], [1, 1]]);
});
test("custom scheme", () => {
  expect(customSchemeUrl("my://x?u={url}", "https://a/b c")).toBe("my://x?u=https%3A%2F%2Fa%2Fb%20c");
  expect(customSchemeUrl("nope", "x")).toBeNull();
});
