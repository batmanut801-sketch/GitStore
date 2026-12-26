import { File } from "expo-file-system";
import * as Sharing from "expo-sharing";
import { getAppFolder } from "@/lib/app-folder";
import { getAllTopics, normalizeTopic, useAppStore } from "@/store/useAppStore";

export const TOPICS_FILENAME = "gitstore_monitored_topics.txt";

export const getCurrentTopics = (): string[] => getAllTopics(useAppStore.getState().customTopics);

export const topicsToText = (topics: string[]): string => topics.join("\n");

/** One topic per line or comma separated; cleans each, drops empties and duplicates. */
export const parseTopics = (text: string): string[] => {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const part of text.replace(/^﻿/, "").split(/[\r\n,]+/)) {
    const t = normalizeTopic(part);
    if (!t || seen.has(t)) continue;
    seen.add(t);
    out.push(t);
  }
  return out;
};

export interface TopicsExportOutcome {
  ok: boolean;
  count: number;
  error?: string;
}

export const exportTopicsFile = async (): Promise<TopicsExportOutcome> => {
  const topics = getCurrentTopics();
  const text = topicsToText(topics);
  try {
    if (process.env.EXPO_OS === "web") {
      const url = URL.createObjectURL(new Blob([text], { type: "text/plain" }));
      const a = document.createElement("a");
      a.href = url;
      a.download = TOPICS_FILENAME;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      return { ok: true, count: topics.length };
    }
    if (!(await Sharing.isAvailableAsync())) {
      return { ok: false, count: 0, error: "Sharing is not available on this device. Use “Copy Text” instead." };
    }
    const file = new File(getAppFolder(), TOPICS_FILENAME);
    if (file.exists) file.delete();
    file.create();
    file.write(text);
    await Sharing.shareAsync(file.uri, { mimeType: "text/plain", UTI: "public.plain-text", dialogTitle: "Export Monitored Topics" });
    return { ok: true, count: topics.length };
  } catch (e) {
    console.error("Topic export failed", e);
    return { ok: false, count: 0, error: e instanceof Error ? e.message : "Export failed." };
  }
};
