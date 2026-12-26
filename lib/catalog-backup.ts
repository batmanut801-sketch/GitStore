import * as DocumentPicker from "expo-document-picker";
import { File } from "expo-file-system";
import { getAppFolder } from "@/lib/app-folder";
import * as Sharing from "expo-sharing";
import { filterValidItems } from "@/lib/ipa-validation";
import type { IndexedApp, IpaRelease, ScanItem } from "@/store/types";
import { useAppStore } from "@/store/useAppStore";

export const BACKUP_FILENAME = "gitstore_catalog_backup.json";
const SCHEMA = "gitstore-catalog-backup";
const VERSION = 1;

interface BackupApp extends IndexedApp {
  owner: string;
}

interface CatalogBackup {
  schema: typeof SCHEMA;
  schemaVersion: number;
  exportedAt: string;
  appCount: number;
  apps: BackupApp[];
  releases: IpaRelease[];
}

export interface BackupResult {
  ok: boolean;
  message: string;
}

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const str = (v: unknown): v is string => typeof v === "string" && v.trim().length > 0;

export const exportCatalogBackup = async (): Promise<BackupResult> => {
  const { apps, releases } = useAppStore.getState();
  const items = apps.filter((a) => a.inCatalog);
  if (items.length === 0) return { ok: false, message: "The catalog has no apps to export." };
  const ids = new Set(items.map((a) => a.id));
  const backup: CatalogBackup = {
    schema: SCHEMA,
    schemaVersion: VERSION,
    exportedAt: new Date().toISOString(),
    appCount: items.length,
    apps: items.map((a) => ({ ...a, owner: a.repo.split("/")[0] ?? "" })),
    releases: releases.filter((r) => ids.has(r.appId)),
  };
  const json = JSON.stringify(backup, null, 2);
  try {
    if (process.env.EXPO_OS === "web") {
      const url = URL.createObjectURL(new Blob([json], { type: "application/json" }));
      const a = document.createElement("a");
      a.href = url;
      a.download = BACKUP_FILENAME;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } else {
      if (!(await Sharing.isAvailableAsync())) return { ok: false, message: "Sharing is not available on this device." };
      const file = new File(getAppFolder(), BACKUP_FILENAME);
      if (file.exists) file.delete();
      file.create();
      file.write(json);
      await Sharing.shareAsync(file.uri, { mimeType: "application/json", UTI: "public.json", dialogTitle: "Export Catalog Backup" });
    }
    return { ok: true, message: `Exported ${items.length} app${items.length === 1 ? "" : "s"} to ${BACKUP_FILENAME}.` };
  } catch (e) {
    console.error("Catalog backup export failed", e);
    return { ok: false, message: e instanceof Error ? e.message : "Export failed." };
  }
};

/** Validates a parsed backup and returns scan items; throws a readable error for a wrong file. */
export const parseCatalogBackup = (data: unknown): { items: ScanItem[]; invalid: number } => {
  if (!isRecord(data) || !Array.isArray(data.apps)) throw new Error("This file is not a GitStore catalog backup (no apps list).");
  const releases = Array.isArray(data.releases) ? data.releases.filter(isRecord) : [];
  const items: ScanItem[] = [];
  let invalid = 0;
  for (const raw of data.apps) {
    if (!isRecord(raw) || !str(raw.id) || !str(raw.name) || !str(raw.repo) || !raw.repo.includes("/")) {
      invalid += 1;
      continue;
    }
    const { owner: _owner, ...rest } = raw;
    const app = { ...rest, inCatalog: true } as unknown as IndexedApp;
    items.push({ app, releases: releases.filter((r) => r.appId === app.id) as unknown as IpaRelease[] });
  }
  if (data.apps.length > 0 && items.length === 0) throw new Error("None of the apps in this file have the required id, name and repo fields.");
  return { items, invalid };
};

export const importCatalogBackup = async (): Promise<BackupResult | null> => {
  try {
    const res = await DocumentPicker.getDocumentAsync({ type: ["application/json", "text/json", "*/*"], copyToCacheDirectory: true });
    if (res.canceled || !res.assets[0]) return null;
    const asset = res.assets[0];
    const text = asset.file ? await asset.file.text() : await new File(asset.uri).text();
    let data: unknown;
    try {
      data = JSON.parse(text);
    } catch (e) {
      console.warn("Backup JSON invalid", e);
      return { ok: false, message: "That file is not valid JSON." };
    }
    const { items, invalid } = parseCatalogBackup(data);
    const { valid } = filterValidItems(items);
    const before = new Set(useAppStore.getState().apps.map((a) => a.id));
    const added = valid.filter((i) => !before.has(i.app.id)).length;
    if (valid.length === 0) return { ok: false, message: "No apps in this backup have a valid release file, so nothing was imported." };
    useAppStore.getState().importCatalog(valid);
    const skipped = items.length - valid.length + invalid;
    return {
      ok: true,
      message: `Imported ${valid.length} app${valid.length === 1 ? "" : "s"} into catalog (${added} new, ${valid.length - added} updated)${skipped > 0 ? ` · ${skipped} skipped` : ""}.`,
    };
  } catch (e) {
    console.error("Catalog backup import failed", e);
    return { ok: false, message: e instanceof Error ? e.message : "Import failed." };
  }
};
