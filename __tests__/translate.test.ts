jest.mock("expo-localization", () => ({
  getLocales: () => [{ languageTag: "en-US", languageCode: "en" }],
}));

import {
  GOOGLE_TRANSLATE_URL,
  MAX_TRANSLATE_CHUNK_CHARS,
  buildTranslateRequestUrl,
  parseGoogleResponse,
  splitTextForTranslation,
  targetLanguageCode,
  translateText,
} from "@/lib/translate";

const mockResponse = (body: string, ok = true, status = 200): Response =>
  ({
    ok,
    status,
    text: async () => body,
  }) as unknown as Response;

describe("translateText", () => {
  it("calls the free Google web endpoint with POST text and joins translated segments", async () => {
    const fetchMock = jest.fn(async (_input: unknown, _init?: RequestInit) =>
      mockResponse(
        JSON.stringify([
          [
            ["Bonjour ", "Hello ", null],
            ["le monde", "world", null],
          ],
          null,
          "en",
        ]),
      ),
    );
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    const result = await translateText("Hello world", "fr");

    expect(result).toBe("Bonjour le monde");
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [urlString, init] = fetchMock.mock.calls[0];
    const url = new URL(String(urlString));
    expect(`${url.origin}${url.pathname}`).toBe(GOOGLE_TRANSLATE_URL);
    expect(url.searchParams.get("client")).toBe("gtx");
    expect(url.searchParams.get("sl")).toBe("auto");
    expect(url.searchParams.get("tl")).toBe("fr");
    expect(url.searchParams.get("dt")).toBe("t");
    expect(init?.method).toBe("POST");
    expect(new URLSearchParams(String(init?.body)).get("q")).toBe("Hello world");
  });

  it("maps language names and Chinese codes to Google language codes", async () => {
    expect(targetLanguageCode("French")).toBe("fr");
    expect(targetLanguageCode("zh-Hans")).toBe("zh-CN");
    expect(targetLanguageCode("zh-Hant")).toBe("zh-TW");
    expect(targetLanguageCode("")).toBe("en");
    expect(buildTranslateRequestUrl("zh-CN")).toContain("tl=zh-CN");

    const fetchMock = jest.fn(async (_input: unknown, _init?: RequestInit) =>
      mockResponse(JSON.stringify([[["Bonjour", "Hello", null]]])),
    );
    globalThis.fetch = fetchMock as unknown as typeof fetch;
    await translateText("Hello", "French");
    const url = new URL(String(fetchMock.mock.calls[0][0]));
    expect(url.searchParams.get("tl")).toBe("fr");
  });

  it("fails when the endpoint returns an HTTP error, bad JSON, or empty data", async () => {
    const errorFetch = jest.fn(async (_input: unknown, _init?: RequestInit) => mockResponse("", false, 503));
    globalThis.fetch = errorFetch as unknown as typeof fetch;
    await expect(translateText("Hello", "fr")).rejects.toThrow("Translate request failed (503)");

    const emptyFetch = jest.fn(async (_input: unknown, _init?: RequestInit) =>
      mockResponse(JSON.stringify([[["", "Hello", null]]])),
    );
    globalThis.fetch = emptyFetch as unknown as typeof fetch;
    await expect(translateText("Hello", "fr")).rejects.toThrow("empty");

    const badJsonFetch = jest.fn(async (_input: unknown, _init?: RequestInit) => mockResponse("<html>error</html>"));
    globalThis.fetch = badJsonFetch as unknown as typeof fetch;
    await expect(translateText("Hello", "fr")).rejects.toThrow("not valid JSON");
  });

  it("reads the nested Google reply and rejects an unexpected shape", () => {
    expect(parseGoogleResponse('[[["你好 ", "Hello ", null],["世界", "world", null]]]')).toBe("你好 世界");
    expect(() => parseGoogleResponse("[[\"flat\"]]")).toThrow("unexpected format");
  });

  it("splits long text into safe chunks and translates every chunk", async () => {
    const text = Array.from({ length: 120 }, (_, i) => `Sentence number ${i + 1} has some description text.`).join(" ");
    expect(text.length).toBeGreaterThan(MAX_TRANSLATE_CHUNK_CHARS * 2);
    const chunks = splitTextForTranslation(text);
    expect(chunks.length).toBeGreaterThan(1);
    expect(chunks.every((chunk) => chunk.length > 0 && chunk.length <= MAX_TRANSLATE_CHUNK_CHARS)).toBe(true);

    const seen: string[] = [];
    const fetchMock = jest.fn(async (_input: unknown, init?: RequestInit) => {
      const q = new URLSearchParams(String(init?.body)).get("q") ?? "";
      seen.push(q);
      return mockResponse(JSON.stringify([[[`[${q}]`, q, null]]]));
    });
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    const result = await translateText(text, "fr");

    expect(fetchMock).toHaveBeenCalledTimes(chunks.length);
    expect(seen).toEqual(chunks);
    expect(seen.every((chunk) => chunk.length <= MAX_TRANSLATE_CHUNK_CHARS)).toBe(true);
    expect(result).toBe(chunks.map((chunk) => `[${chunk}]`).join(" "));
  });
});
