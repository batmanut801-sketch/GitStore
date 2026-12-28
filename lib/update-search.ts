import { addLog } from "@/lib/activity-log";
import { useAppStore } from "@/store/useAppStore";
import { refreshAllSources } from "@/store/useSourceStore";

export interface UpdateSearchResult {
  scanned: number;
  sourcesRefreshed: number;
  sourcesFailed: number;
  errors: string[];
  notice: string | null;
}

const errorMessage = (error: unknown): string => (error instanceof Error && error.message ? error.message : String(error ?? "unknown error"));

/**
 * Runs one update search: checks tracked GitHub apps and refreshes every source's repo.json.
 * Each side runs on its own so one failure cannot stop the other or close the app.
 */
export async function runUpdateSearch(): Promise<UpdateSearchResult> {
  addLog("info", "Update search started.");
  const [scanResult, sourceResult] = await Promise.allSettled([
    Promise.resolve().then(() => useAppStore.getState().checkUpdates()),
    Promise.resolve().then(() => refreshAllSources()),
  ]);

  let scanned = 0;
  const errors: string[] = [];
  if (scanResult.status === "fulfilled") {
    scanned = typeof scanResult.value === "number" && Number.isFinite(scanResult.value) ? scanResult.value : 0;
    const scanError = useAppStore.getState().updatesError;
    if (typeof scanError === "string" && scanError.trim()) errors.push(scanError.trim());
  } else {
    const message = errorMessage(scanResult.reason);
    errors.push(`Update scan failed: ${message}`);
    console.error("Update scan failed", scanResult.reason);
    addLog("error", `Update scan failed: ${message}`);
  }

  let sourcesRefreshed = 0;
  let sourcesFailed = 0;
  if (sourceResult.status === "fulfilled" && sourceResult.value && typeof sourceResult.value === "object") {
    const value = sourceResult.value as { refreshed?: unknown; failed?: unknown };
    sourcesRefreshed = typeof value.refreshed === "number" && Number.isFinite(value.refreshed) ? Math.max(0, value.refreshed) : 0;
    sourcesFailed = typeof value.failed === "number" && Number.isFinite(value.failed) ? Math.max(0, value.failed) : 0;
  } else {
    const message = sourceResult.status === "rejected" ? errorMessage(sourceResult.reason) : "invalid source result";
    sourcesFailed = 1;
    errors.push(`Source refresh failed: ${message}`);
    console.error("Source refresh failed", sourceResult.status === "rejected" ? sourceResult.reason : message);
    addLog("error", `Source refresh failed: ${message}`);
  }

  let notice: string | null = null;
  if (sourcesFailed > 0) notice = `${sourcesRefreshed} sources refreshed, ${sourcesFailed} failed.`;
  else if (sourcesRefreshed > 0) notice = `${sourcesRefreshed} sources refreshed.`;
  if (errors.length > 0) notice = notice ? `${notice} ${errors[0]}` : errors[0];
  if (!notice && scanned === 0) notice = "All tracked apps have already been scanned recently (Up to date).";

  addLog("info", `Update search finished: ${scanned} tracked apps checked, ${sourcesRefreshed} sources refreshed, ${sourcesFailed} source errors.`);
  return { scanned, sourcesRefreshed, sourcesFailed, errors, notice };
}
