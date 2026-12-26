import { generateText } from "@fastshot/ai";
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

/** Language name to translate into: the chosen code, or the phone's language when none is chosen. */
export const targetLanguageName = (code: string): string =>
  LANGUAGES.find((l) => l.code === code)?.name ?? phoneLanguageName();

const CHUNK = 6000;

/** Translates text through the AI gateway, chunked to fit its prompt limit. */
export const translateText = async (text: string, language: string, kind: string): Promise<string> => {
  const chunks: string[] = [];
  for (let i = 0; i < text.length; i += CHUNK) chunks.push(text.slice(i, i + CHUNK));
  const out: string[] = [];
  for (const c of chunks) {
    const r = await generateText({
      prompt: `Translate the following ${kind} into ${language}. Keep line breaks and formatting. Reply with only the translation.\n\n${c}`,
    });
    const t = typeof r === "string" ? r : "";
    if (!t.trim()) throw new Error("The translation came back empty.");
    out.push(t.trim());
  }
  return out.join("\n");
};
