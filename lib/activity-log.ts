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

/** Adds one line. Lines are kept in memory and written to the device shortly after. */
export const addLog = (level: LogLevel, text: string): void => {
  const entry: LogEntry = { id: nextId++, at: Date.now(), level, text: text.slice(0, 400) };
  const entries = [entry, ...useActivityLog.getState().entries].slice(0, MAX_ENTRIES);
  useActivityLog.setState({ entries });
  scheduleSave();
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

void loadLog();
