jest.mock("expo-localization", () => ({
  getLocales: () => [{ languageTag: "en-US", languageCode: "en" }],
}));

import {
  GOOGLE_TRANSLATE_URL,
  MAX_TRANSLATE_CHUNK_CHARS,
  splitTextForTranslation,
  targetLanguageCode,
  translateText,
} from "@/lib/translate";

const mockResponse = (body: unknown, ok = true, status = 200): Response =>
  ({
    ok,
    status,
    json: async () => body,
  }) as unknown as Response;

afterEach(() => {
  jest.restoreAllMocks();
});

describe("translateText", () => {
  it("calls the free Google web endpoint and joins translated segments", async () => {
    const fetchMock = jest.fn(async (_input: unknown) =>
      mockResponse([
        [
          ["Bonjour ", "Hello ", null],
          ["le monde", "world", null],
        ],
        null,
        "en",
      ]),
    );
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    const result = await translateText("Hello world", "fr");

    expect(result).toBe("Bonjour le monde");
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const url = new URL(String(fetchMock.mock.calls[0][0]));
    expect(`${url.origin}${url.pathname}`).toBe(GOOGLE_TRANSLATE_URL);
    expect(url.searchParams.get("client")).toBe("gtx");
    expect(url.searchParams.get("sl")).toBe("auto");
    expect(url.searchParams.get("tl")).toBe("fr");
    expect(url.searchParams.get("dt")).toBe("t");
    expect(url.searchParams.get("q")).toBe("Hello world");
  });

  it("maps language names and Chinese codes to Google language codes", async () => {
    expect(targetLanguageCode("French")).toBe("fr");
    expect(targetLanguageCode("zh-Hans")).toBe("zh-CN");
    expect(targetLanguageCode("zh-Hant")).toBe("zh-TW");
    expect(targetLanguageCode("")).toBe("en");

    const fetchMock = jest.fn(async (_input: unknown) => mockResponse([[["Bonjour", "Hello", null]]]));
    globalThis.fetch = fetchMock as unknown as typeof fetch;
    await translateText("Hello", "French");
    const url = new URL(String(fetchMock.mock.calls[0][0]));
    expect(url.searchParams.get("tl")).toBe("fr");
  });

  it("fails when the endpoint returns an HTTP error or empty data", async () => {
    const errorFetch = jest.fn(async (_input: unknown) => mockResponse({}, false, 503));
    globalThis.fetch = errorFetch as unknown as typeof fetch;
    await expect(translateText("Hello", "fr")).rejects.toThrow("Translate request failed (503)");

    const emptyFetch = jest.fn(async (_input: unknown) => mockResponse([[["", "Hello", null]]]));
    globalThis.fetch = emptyFetch as unknown as typeof fetch;
    await expect(translateText("Hello", "fr")).rejects.toThrow("empty");
  });

  it("splits long text into safe chunks and translates every chunk", async () => {
    const text = Array.from({ length: 120 }, (_, i) => `Sentence number ${i + 1} has some description text.`).join(" ");
    expect(text.length).toBeGreaterThan(MAX_TRANSLATE_CHUNK_CHARS * 2);
    const chunks = splitTextForTranslation(text);
    expect(chunks.length).toBeGreaterThan(1);
    expect(chunks.every((chunk) => chunk.length > 0 && chunk.length <= MAX_TRANSLATE_CHUNK_CHARS)).toBe(true);

    const seen: string[] = [];
    const fetchMock = jest.fn(async (input: unknown) => {
      const q = new URL(String(input)).searchParams.get("q") ?? "";
      seen.push(q);
      return mockResponse([[[`[${q}]`, q, null]]]);
    });
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    const result = await translateText(text, "fr");

    expect(fetchMock).toHaveBeenCalledTimes(chunks.length);
    expect(seen).toEqual(chunks);
    expect(seen.every((chunk) => chunk.length <= MAX_TRANSLATE_CHUNK_CHARS)).toBe(true);
    expect(result).toBe(chunks.map((chunk) => `[${chunk}]`).join(" "));
  });
});
