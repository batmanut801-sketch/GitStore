import { File } from "expo-file-system";
import { getAppFolder } from "@/lib/app-folder";
import { create } from "zustand";
import { deviceStorage } from "@/store/deviceStorage";

export type LogLevel = "info" | "ok" | "warn" | "error";

export interface LogEntry {
  id: number;
  /** Time of the line, in milliseconds since 1970. */
  at: number;
  level: LogLevel;
  text: string;
}

const STORAGE_KEY = "gitstore-activity-log";
const MAX_ENTRIES = 250;

/** Plain text log file in the GitStore folder, visible in the Files app. */
export const LOG_FILE_NAME = "gitstore-log.txt";
export const MAX_LOG_FILE_BYTES = 128 * 1024;

interface ActivityLogState {
  /** Newest line first. */
  entries: LogEntry[];
  clear: () => void;
}

/** What the app did, for the Logs section and for reading after a crash. Never saved in the app store. */
export const useActivityLog = create<ActivityLogState>()((set) => ({
  entries: [],
  clear: () => {
    set({ entries: [] });
    void save();
  },
}));

let nextId = 1;
let loaded = false;
let saveTimer: ReturnType<typeof setTimeout> | null = null;
let saving: Promise<void> = Promise.resolve();

const save = (): Promise<void> => {
  if (saveTimer) {
    clearTimeout(saveTimer);
    saveTimer = null;
  }
  const text = JSON.stringify(useActivityLog.getState().entries);
  saving = saving.then(async () => {
    try {
      await deviceStorage.setItem(STORAGE_KEY, text);
    } catch (error) {
      console.warn("Could not save activity log", error);
    }
  });
  return saving;
};

const scheduleSave = (): void => {
  if (saveTimer) return;
  saveTimer = setTimeout(() => {
    saveTimer = null;
    void save();
  }, 600);
};

const cleanText = (text: unknown, max = 500): string =>
  String(text ?? "")
    .replace(/[\r\n\t]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, max);

/** One plain text line for gitstore-log.txt. */
export const formatLogLine = (entry: Pick<LogEntry, "at" | "level" | "text">): string => {
  const time = Number.isFinite(entry.at) ? new Date(entry.at).toISOString() : new Date().toISOString();
  const level = entry.level === "ok" ? "OK" : entry.level === "warn" ? "WARN" : entry.level === "error" ? "ERROR" : "INFO";
  return `${time} [${level}] ${cleanText(entry.text)}\n`;
};

/** Keeps the newest lines under maxChars and starts at a whole line when possible. */
export const trimLogText = (text: string, maxChars = MAX_LOG_FILE_BYTES): string => {
  if (text.length <= maxChars) return text;
  let keep = text.slice(text.length - Math.floor(maxChars * 0.5));
  const newline = keep.indexOf("\n");
  if (newline >= 0 && newline < keep.length - 1) keep = keep.slice(newline + 1);
  return keep;
};

let logFile: File | null = null;
let logFileChecked = false;
let pendingFileLines: string[] = [];
let fileFlushQueued = false;
let fileWrite: Promise<void> = Promise.resolve();

const getLogFile = (): File | null => {
  if (logFileChecked) return logFile;
  logFileChecked = true;
  if (process.env.EXPO_OS === "web") return null;
  try {
    if (typeof File !== "function") return null;
    const file = new File(getAppFolder(), LOG_FILE_NAME);
    if (!file || typeof file.write !== "function") return null;
    logFile = file;
    return file;
  } catch (error) {
    console.warn("Could not open log file", error);
    return null;
  }
};

const flushLogFile = (): Promise<void> => {
  if (pendingFileLines.length === 0) return fileWrite;
  const batch = pendingFileLines.join("");
  pendingFileLines = [];
  fileWrite = fileWrite.then(async () => {
    const file = getLogFile();
    if (!file) return;
    try {
      if (!file.exists) file.create({ intermediates: true });
      if (file.size > MAX_LOG_FILE_BYTES) {
        const old = await file.text();
        file.write(trimLogText(typeof old === "string" ? old : ""));
      }
      file.write(batch, { append: true });
    } catch (error) {
      console.warn("Could not write log file", error);
    }
  });
  return fileWrite;
};

const queueLogFile = (line: string): void => {
  pendingFileLines.push(line);
  if (pendingFileLines.length > 500) pendingFileLines = pendingFileLines.slice(-500);
  if (fileFlushQueued) return;
  fileFlushQueued = true;
  Promise.resolve().then(() => {
    fileFlushQueued = false;
    void flushLogFile();
  });
};

/** Adds one line. Lines are kept in memory, in the saved log, and appended to gitstore-log.txt. */
export const addLog = (level: LogLevel, text: string): void => {
  const entry: LogEntry = { id: nextId++, at: Date.now(), level, text: cleanText(text, 400) };
  const entries = [entry, ...useActivityLog.getState().entries].slice(0, MAX_ENTRIES);
  useActivityLog.setState({ entries });
  scheduleSave();
  try {
    queueLogFile(formatLogLine(entry));
  } catch (error) {
    console.warn("Could not queue log line", error);
  }
};

export const clearLog = (): void => useActivityLog.getState().clear();

/** Reads the lines saved before the last app start. */
export const loadLog = async (): Promise<void> => {
  if (loaded) return;
  loaded = true;
  try {
    const raw = await deviceStorage.getItem(STORAGE_KEY);
    if (!raw) return;
    const saved: unknown = JSON.parse(raw);
    if (!Array.isArray(saved)) return;
    const valid = saved.filter(
      (e): e is LogEntry =>
        typeof e === "object" && e !== null && typeof (e as LogEntry).text === "string" && typeof (e as LogEntry).at === "number",
    );
    if (valid.length === 0) return;
    nextId = Math.max(nextId, ...valid.map((e) => (typeof e.id === "number" ? e.id : 0) + 1));
    const current = useActivityLog.getState().entries;
    const known = new Set(current.map((e) => e.id));
    const old = valid.filter((e) => !known.has(e.id));
    useActivityLog.setState({ entries: [...current, ...old].slice(0, MAX_ENTRIES) });
  } catch (error) {
    console.warn("Could not read activity log", error);
  }
};

interface ErrorUtilsLike {
  getGlobalHandler?: () => (error: Error, isFatal?: boolean) => void;
  setGlobalHandler?: (handler: (error: Error, isFatal?: boolean) => void) => void;
}

// Keep a line in the text file for uncaught JS errors before the app closes.
const errorUtils = (globalThis as unknown as { ErrorUtils?: ErrorUtilsLike }).ErrorUtils;
const handlerMark = "__gitstoreErrorHandlerInstalled";
if (process.env.EXPO_OS !== "web" && errorUtils?.setGlobalHandler && !(globalThis as Record<string, unknown>)[handlerMark]) {
  (globalThis as Record<string, unknown>)[handlerMark] = true;
  const previous = errorUtils.getGlobalHandler?.();
  errorUtils.setGlobalHandler((error, isFatal) => {
    try {
      addLog("error", `Uncaught ${isFatal ? "fatal " : ""}error: ${error?.message || String(error)}`);
    } catch {
      // Logging must never hide the original error.
    }
    if (previous) previous(error, isFatal);
  });
}

void loadLog();
