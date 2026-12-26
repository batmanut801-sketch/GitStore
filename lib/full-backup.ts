import { sanitizeOpenPreference, sanitizeOpenWithByApp } from "@/lib/sideload";
import * as DocumentPicker from "expo-document-picker";
import { File } from "expo-file-system";
import { getAppFolder } from "@/lib/app-folder";
import * as Sharing from "expo-sharing";
import { setEnabledFileTypes } from "@/lib/file-types";
import type { BackupResult } from "@/lib/catalog-backup";
import { useAppStore } from "@/store/useAppStore";

export const FULL_BACKUP_FILENAME = "gitstore_full_backup.json";
const SCHEMA = "gitstore-full-backup";
const VERSION = 1;

/** Every saved setting and record except the GitHub token, which stays out of files you share. */
export const BACKUP_KEYS = [
  "apps", "releases", "tracked", "discovered", "removedAppIds", "scanHistory",
  "customCategories", "customSuggestedSearches", "customTopics",
  "fileTypes", "fileTypeFilter", "minStarsFilter", "hidePrereleases",
  "autoPage", "autoPageMax", "autoAdvanceDelaySeconds", "autoAdd", "autoRemoveDuplicates",
  "savedLogins", "activeLoginId", "openWith", "openWithByApp", "customScheme", "downloadPieces", "downloadSpeedLimitKbps",
] as const;
type BackupKey = (typeof BACKUP_KEYS)[number];

const ARRAY_KEYS: BackupKey[] = ["savedLogins", "apps", "releases", "tracked", "discovered", "removedAppIds", "scanHistory", "customCategories", "customSuggestedSearches", "customTopics", "fileTypes"];
const NUMBER_KEYS: BackupKey[] = ["minStarsFilter", "autoPageMax", "autoAdvanceDelaySeconds", "downloadPieces", "downloadSpeedLimitKbps"];
const BOOL_KEYS: BackupKey[] = ["hidePrereleases", "autoPage", "autoAdd", "autoRemoveDuplicates"];
const STRING_KEYS: BackupKey[] = ["activeLoginId", "fileTypeFilter", "openWith", "customScheme"];

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

export interface BackupParts {
  /** Scan history: every repository link already scanned. */
  history: boolean;
  /** Removed (archived) cards that stay hidden from the catalog. */
  archived: boolean;
}
export const ALL_BACKUP_PARTS: BackupParts = { history: true, archived: true };
const keysOff = (parts: BackupParts): BackupKey[] => [...(parts.history ? [] : ["scanHistory" as const]), ...(parts.archived ? [] : ["removedAppIds" as const])];

export const buildFullBackup = (state: Record<string, unknown>, parts: BackupParts = ALL_BACKUP_PARTS) => {
  const data: Record<string, unknown> = {};
  const off = keysOff(parts);
  for (const k of BACKUP_KEYS) if (!off.includes(k)) data[k] = state[k];
  return { schema: SCHEMA, schemaVersion: VERSION, exportedAt: new Date().toISOString(), data };
};

/** Keeps only fields with the right type; throws a readable error for a wrong file. */
export const parseFullBackup = (json: unknown): Partial<Record<BackupKey, unknown>> => {
  if (!isRecord(json) || json.schema !== SCHEMA || !isRecord(json.data)) throw new Error("This file is not a GitStore full app backup.");
  const out: Partial<Record<BackupKey, unknown>> = {};
  const d = json.data;
  for (const k of ARRAY_KEYS) if (Array.isArray(d[k])) out[k] = d[k];
  for (const k of NUMBER_KEYS) if (typeof d[k] === "number" && Number.isFinite(d[k])) out[k] = d[k];
  for (const k of BOOL_KEYS) if (typeof d[k] === "boolean") out[k] = d[k];
  for (const k of STRING_KEYS) if (typeof d[k] === "string") out[k] = d[k];
  if (isRecord(d.openWithByApp)) out.openWithByApp = sanitizeOpenWithByApp(d.openWithByApp);
  if (typeof out.openWith === "string") out.openWith = sanitizeOpenPreference(out.openWith);
  if (Object.keys(out).length === 0) throw new Error("The backup file has no usable data.");
  return out;
};

export const exportFullBackup = async (parts: BackupParts = ALL_BACKUP_PARTS): Promise<BackupResult> => {
  const json = JSON.stringify(buildFullBackup(useAppStore.getState() as unknown as Record<string, unknown>, parts), null, 2);
  try {
    if (process.env.EXPO_OS === "web") {
      const url = URL.createObjectURL(new Blob([json], { type: "application/json" }));
      const a = document.createElement("a");
      a.href = url;
      a.download = FULL_BACKUP_FILENAME;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } else {
      if (!(await Sharing.isAvailableAsync())) return { ok: false, message: "Sharing is not available on this device." };
      const file = new File(getAppFolder(), FULL_BACKUP_FILENAME);
      if (file.exists) file.delete();
      file.create();
      file.write(json);
      await Sharing.shareAsync(file.uri, { mimeType: "application/json", UTI: "public.json", dialogTitle: "Export Full App Backup" });
    }
    return { ok: true, message: `Full backup saved as ${FULL_BACKUP_FILENAME}.` };
  } catch (e) {
    console.error("Full backup export failed", e);
    return { ok: false, message: e instanceof Error ? e.message : "Export failed." };
  }
};

export const restoreFullBackupText = (text: string, parts: BackupParts = ALL_BACKUP_PARTS): BackupResult => {
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch (e) {
    console.warn("Full backup JSON invalid", e);
    return { ok: false, message: "That file is not valid JSON." };
  }
  try {
    const patch = parseFullBackup(json);
    for (const k of keysOff(parts)) delete patch[k];
    if (Array.isArray(patch.fileTypes)) setEnabledFileTypes(patch.fileTypes as string[]);
    useAppStore.setState(patch as Record<string, unknown>);
    const note = [patch.scanHistory ? `${(patch.scanHistory as unknown[]).length} history entries` : null, patch.removedAppIds ? `${(patch.removedAppIds as unknown[]).length} archived apps` : null].filter(Boolean).join(" and ");
    return { ok: true, message: `Restored ${Object.keys(patch).length} settings and records from the backup${note ? ` (${note})` : ""}.` };
  } catch (e) {
    console.error("Full backup restore failed", e);
    return { ok: false, message: e instanceof Error ? e.message : "Restore failed." };
  }
};

export const importFullBackup = async (parts: BackupParts = ALL_BACKUP_PARTS): Promise<BackupResult | null> => {
  try {
    const res = await DocumentPicker.getDocumentAsync({ type: ["application/json", "text/json", "*/*"], copyToCacheDirectory: true });
    if (res.canceled || !res.assets[0]) return null;
    const asset = res.assets[0];
    const text = asset.file ? await asset.file.text() : await new File(asset.uri).text();
    return restoreFullBackupText(text, parts);
  } catch (e) {
    console.error("Full backup import failed", e);
    return { ok: false, message: e instanceof Error ? e.message : "Restore failed." };
  }
};
