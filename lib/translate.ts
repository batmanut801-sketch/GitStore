import { getLocales } from "expo-localization";

export interface TranslateLanguage {
  code: string;
  name: string;
}

export const LANGUAGES: TranslateLanguage[] = [
  { code: "en", name: "English" },
  { code: "es", name: "Spanish" },
  { code: "fr", name: "French" },
  { code: "de", name: "German" },
  { code: "it", name: "Italian" },
  { code: "pt", name: "Portuguese" },
  { code: "nl", name: "Dutch" },
  { code: "ru", name: "Russian" },
  { code: "uk", name: "Ukrainian" },
  { code: "pl", name: "Polish" },
  { code: "tr", name: "Turkish" },
  { code: "ar", name: "Arabic" },
  { code: "hi", name: "Hindi" },
  { code: "id", name: "Indonesian" },
  { code: "vi", name: "Vietnamese" },
  { code: "th", name: "Thai" },
  { code: "zh-Hans", name: "Chinese (Simplified)" },
  { code: "zh-Hant", name: "Chinese (Traditional)" },
  { code: "ja", name: "Japanese" },
  { code: "ko", name: "Korean" },
];

/** Name of the phone's own language, in English. */
export const phoneLanguageName = (): string => {
  const code = getLocales()[0]?.languageTag ?? "en";
  try {
    return new Intl.DisplayNames(["en"], { type: "language" }).of(code) ?? code;
  } catch {
    return code;
  }
};

/** Language code of the phone's own language, mapped to the codes GitStore uses. */
export const phoneLanguageCode = (): string => {
  const locale = getLocales()[0];
  const tag = locale?.languageTag || locale?.languageCode || "en";
  const lower = tag.toLowerCase();
  if (lower.startsWith("zh-hant") || lower.startsWith("zh-tw") || lower.startsWith("zh-hk") || lower.startsWith("zh-mo")) return "zh-Hant";
  if (lower.startsWith("zh")) return "zh-Hans";
  return locale?.languageCode || tag.split("-")[0] || "en";
};

/** Language name to translate into: the chosen code, or the phone's language when none is chosen. */
export const targetLanguageName = (code: string): string =>
  LANGUAGES.find((l) => l.code === code)?.name ?? phoneLanguageName();

const googleCode = (code: string): string => {
  if (code === "zh-Hans") return "zh-CN";
  if (code === "zh-Hant") return "zh-TW";
  return code;
};

/** Google Translate language code for the chosen language or the phone's language. */
export const targetLanguageCode = (code: string): string => {
  const raw = (code || "").trim();
  const selected =
    LANGUAGES.find((l) => l.code.toLowerCase() === raw.toLowerCase())?.code ||
    LANGUAGES.find((l) => l.name.toLowerCase() === raw.toLowerCase())?.code ||
    raw ||
    phoneLanguageCode();
  return googleCode(selected);
};

/** Free Google Translate web endpoint. It needs no API key. */
export const GOOGLE_TRANSLATE_URL = "https://translate.googleapis.com/translate_a/single";

/** Raw text limit for one request. Long text is split into chunks no larger than this. */
export const MAX_TRANSLATE_CHUNK_CHARS = 1400;

const REQUEST_TIMEOUT_MS = 20000;

const isLowSurrogate = (code: number): boolean => code >= 0xdc00 && code <= 0xdfff;

/** Splits long text at line breaks or spaces into safe chunks for the web endpoint. */
export const splitTextForTranslation = (text: string, maxChars = MAX_TRANSLATE_CHUNK_CHARS): string[] => {
  if (typeof text !== "string" || !text.trim()) return [];
  const limit = Math.max(1, Math.floor(maxChars) || MAX_TRANSLATE_CHUNK_CHARS);
  const chunks: string[] = [];
  let rest = text;
  while (rest.length > limit) {
    let cut = limit;
    const newline = rest.lastIndexOf("\n", limit);
    const space = rest.lastIndexOf(" ", limit);
    const boundary = Math.max(newline, space);
    if (boundary > Math.floor(limit / 2)) cut = boundary + 1;
    if (cut > 0 && cut < rest.length && isLowSurrogate(rest.charCodeAt(cut))) cut -= 1;
    if (cut <= 0) cut = limit;
    const piece = rest.slice(0, cut);
    if (piece.trim()) chunks.push(piece.trim());
    rest = rest.slice(cut).replace(/^\s+/, "");
  }
  if (rest.trim()) chunks.push(rest.trim());
  return chunks;
};

const parseGoogleResponse = (data: unknown): string => {
  if (!Array.isArray(data) || !Array.isArray(data[0])) return "";
  let out = "";
  for (const part of data[0]) {
    if (Array.isArray(part) && typeof part[0] === "string") out += part[0];
  }
  return out;
};

const translateChunk = async (chunk: string, targetCode: string): Promise<string> => {
  const url =
    `${GOOGLE_TRANSLATE_URL}?client=gtx&sl=auto&tl=${encodeURIComponent(targetCode)}&dt=t&q=${encodeURIComponent(chunk)}`;
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), REQUEST_TIMEOUT_MS);
  let res: Response;
  try {
    res = await fetch(url, { method: "GET", headers: { Accept: "application/json" }, signal: ctrl.signal });
  } finally {
    clearTimeout(timer);
  }
  if (!res || !res.ok) throw new Error(`Translate request failed${res ? ` (${res.status})` : ""}.`);
  const data: unknown = await res.json();
  const translated = parseGoogleResponse(data).trim();
  if (!translated) throw new Error("The translation came back empty.");
  return translated;
};

/**
 * Translates text with the free Google Translate web endpoint.
 * Source language is detected automatically and long text is sent in safe chunks.
 */
export const translateText = async (text: string, language: string): Promise<string> => {
  if (typeof text !== "string" || !text.trim()) return "";
  const targetCode = targetLanguageCode(language);
  const chunks = splitTextForTranslation(text);
  if (chunks.length === 0) return "";
  const out: string[] = [];
  for (const chunk of chunks) {
    out.push(await translateChunk(chunk, targetCode));
  }
  return out.join(" ");
};
