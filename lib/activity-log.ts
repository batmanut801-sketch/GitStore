import { File, Paths } from "expo-file-system";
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

/** Plain text log file in the app's Documents folder, visible in the Files app as On My iPhone > GitStore. */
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
    try {
      const file = getLogFile();
      if (file?.exists) file.write("");
    } catch {
      // Clearing the on-screen log must still work if the file cannot be cleared.
    }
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

/** Opens gitstore-log.txt directly in the app's Documents folder. */
const getLogFile = (): File | null => {
  if (logFile) return logFile;
  if (process.env.EXPO_OS === "web") return null;
  try {
    if (typeof File !== "function" || !Paths?.document) return null;
    const file = new File(Paths.document, LOG_FILE_NAME);
    if (!file || typeof file.write !== "function") return null;
    logFile = file;
    return file;
  } catch (error) {
    console.warn("Could not open log file", error);
    return null;
  }
};

const ensureFileOnDisk = (file: File): boolean => {
  try {
    if (!file.exists) file.create({ intermediates: true });
    return true;
  } catch (error) {
    console.warn("Could not create log file", error);
    return false;
  }
};

/** Writes one log line now, so it survives a crash that happens after this call. */
const writeLogLine = (line: string): void => {
  const file = getLogFile();
  if (!file) return;
  try {
    if (!ensureFileOnDisk(file)) return;
    if (file.size > MAX_LOG_FILE_BYTES) {
      const old = file.textSync();
      file.write(trimLogText(typeof old === "string" ? old : ""));
    }
    file.write(line, { append: true });
  } catch (error) {
    console.warn("Could not write log file", error);
  }
};

/** Creates the log file and writes the lines already in memory. Returns its file URI, or null. */
export const ensureLogFile = (): string | null => {
  const file = getLogFile();
  if (!file) return null;
  try {
    const existed = file.exists;
    if (!ensureFileOnDisk(file)) return null;
    if (!existed) {
      const entries = useActivityLog.getState().entries;
      if (entries.length > 0) {
        const text = entries
          .slice()
          .reverse()
          .map((entry) => formatLogLine(entry))
          .join("");
        file.write(trimLogText(text));
      }
    }
    return file.uri;
  } catch (error) {
    console.warn("Could not prepare log file", error);
    return null;
  }
};

/** Adds one line. Lines are kept in memory, in the saved log, and appended to gitstore-log.txt. */
export const addLog = (level: LogLevel, text: string): void => {
  const entry: LogEntry = { id: nextId++, at: Date.now(), level, text: cleanText(text, 400) };
  const entries = [entry, ...useActivityLog.getState().entries].slice(0, MAX_ENTRIES);
  useActivityLog.setState({ entries });
  scheduleSave();
  writeLogLine(formatLogLine(entry));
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
