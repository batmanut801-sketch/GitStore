import { File } from "expo-file-system";
import { getAppFolder } from "@/lib/app-folder";
import * as Sharing from "expo-sharing";
import { DEFAULT_SUGGESTED_SEARCHES, useAppStore } from "@/store/useAppStore";

export const SUGGESTIONS_FILENAME = "gitstore_suggested_searches.txt";

/** All suggestions currently shown on the Search screen. */
export const getAllSuggestions = (): string[] => [...DEFAULT_SUGGESTED_SEARCHES, ...useAppStore.getState().customSuggestedSearches];

export const suggestionsToText = (items: string[]): string => items.join("\n");

/** One query per line or comma separated; trims, drops empties and duplicates. */
export const parseSuggestions = (text: string): string[] => {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const part of text.replace(/^﻿/, "").split(/[\r\n,]+/)) {
    const q = part.trim().replace(/\s+/g, " ");
    if (!q || seen.has(q.toLowerCase())) continue;
    seen.add(q.toLowerCase());
    out.push(q);
  }
  return out;
};

export interface ExportOutcome {
  ok: boolean;
  count: number;
  error?: string;
}

export const exportSuggestionsFile = async (): Promise<ExportOutcome> => {
  const items = getAllSuggestions();
  const text = suggestionsToText(items);
  try {
    if (process.env.EXPO_OS === "web") {
      const url = URL.createObjectURL(new Blob([text], { type: "text/plain" }));
      const a = document.createElement("a");
      a.href = url;
      a.download = SUGGESTIONS_FILENAME;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      return { ok: true, count: items.length };
    }
    if (!(await Sharing.isAvailableAsync())) {
      return { ok: false, count: 0, error: "Sharing is not available on this device. Use “Copy Text” instead." };
    }
    const file = new File(getAppFolder(), SUGGESTIONS_FILENAME);
    if (file.exists) file.delete();
    file.create();
    file.write(text);
    await Sharing.shareAsync(file.uri, { mimeType: "text/plain", UTI: "public.plain-text", dialogTitle: "Export Suggested Searches" });
    return { ok: true, count: items.length };
  } catch (e) {
    console.error("Suggestion export failed", e);
    return { ok: false, count: 0, error: e instanceof Error ? e.message : "Export failed." };
  }
};
