jest.mock("expo-file-system", () => ({}));
jest.mock("expo/fetch", () => ({ fetch: jest.fn() }));
import { partFileName, restoreDownloadJobs, segmentFileName, splitRanges } from "@/lib/downloader";
import { Sha256, sha256Hex } from "@/lib/sha256";
import { customSchemeUrl } from "@/lib/sideload";

test("splitRanges covers every byte once", () => {
  const r = splitRanges(10, 3);
  expect(r).toEqual([[0, 3], [4, 7], [8, 9]]);
  expect(r.flatMap(([a, b]) => Array.from({ length: b - a + 1 }, (_, i) => a + i))).toEqual(Array.from({ length: 10 }, (_, i) => i));
  expect(splitRanges(2, 8)).toEqual([[0, 0], [1, 1]]);
});
test("sha256 matches known vectors and streams in chunks", () => {
  const enc = (s: string) => new TextEncoder().encode(s);
  expect(sha256Hex(new Uint8Array())).toBe("e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855");
  expect(sha256Hex(enc("abc"))).toBe("ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
  const h = new Sha256();
  h.update(enc("a"));
  h.update(enc("b"));
  h.update(enc("c"));
  expect(h.digestHex()).toBe("ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
  expect(sha256Hex(new Uint8Array(1_000_000).fill(97))).toBe("cdc76e5c9914fb9281a1c7e284d73e67f1809a48a497200e046d39ccc7112cd0");
});

test("part file name is stable per URL and safe", () => {
  const a = partFileName("app.ipa", "https://example.com/app.ipa");
  expect(a).toBe(partFileName("app.ipa", "https://example.com/app.ipa"));
  expect(a).not.toBe(partFileName("app.ipa", "https://example.com/other.ipa"));
  expect(a.startsWith("app.ipa.") && a.endsWith(".part")).toBe(true);
});

test("piece files have distinct stable names per index", () => {
  const base = partFileName("app.ipa", "https://example.com/app.ipa");
  expect(segmentFileName("app.ipa", "https://example.com/app.ipa", 0)).toBe(`${base}.0`);
  expect(segmentFileName("app.ipa", "https://example.com/app.ipa", 3)).toBe(`${base}.3`);
  expect(segmentFileName("app.ipa", "https://example.com/app.ipa", 0)).not.toBe(
    segmentFileName("app.ipa", "https://example.com/app.ipa", 1),
  );
});
test("restored jobs turn stopped downloads into cancellable retries", () => {
  const base = {
    id: "job-1",
    appId: "app-1",
    url: "https://example.com/app.ipa",
    fileName: "app.ipa",
    status: "downloading" as const,
    total: 100,
    received: 40,
    speed: 25,
    pieces: 4,
    activePieces: 2,
    rangeSupported: true,
  };
  const [stopped] = restoreDownloadJobs([base]);
  expect(stopped.status).toBe("cancelled");
  expect(stopped.received).toBe(40);
  expect(stopped.speed).toBe(0);
  expect(stopped.activePieces).toBe(0);

  const [failed] = restoreDownloadJobs([{ ...base, status: "error", error: "Network lost" }]);
  expect(failed.status).toBe("error");
  expect(failed.error).toBe("Network lost");
  expect(failed.received).toBe(40);
});

test("custom scheme", () => {
  expect(customSchemeUrl("my://x?u={url}", "https://a/b c")).toBe("my://x?u=https%3A%2F%2Fa%2Fb%20c");
  expect(customSchemeUrl("nope", "x")).toBeNull();
});
