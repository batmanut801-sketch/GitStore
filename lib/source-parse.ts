import type { Source, SourceApp, SourceVersion } from "@/store/types";

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** Limits keep bad or huge source files from freezing the app. */
export const MAX_SOURCE_TEXT = 20_000;
export const MAX_SOURCE_APPS = 500;
export const MAX_VERSIONS_PER_APP = 30;

/** Safe text cast: strings are trimmed, finite numbers become text, everything else is empty. */
export const asString = (value: unknown, maxLength = MAX_SOURCE_TEXT): string => {
  let text = "";
  if (typeof value === "string") text = value.trim();
  else if (typeof value === "number" && Number.isFinite(value)) text = String(value);
  else if (typeof value === "boolean") text = value ? "true" : "false";
  return text.length > maxLength ? text.slice(0, maxLength) : text;
};

const asSize = (value: unknown): number => {
  if (typeof value === "number" && Number.isFinite(value)) return Math.max(0, Math.floor(value));
  if (typeof value === "string") {
    const n = Number(value.trim());
    if (Number.isFinite(n)) return Math.max(0, Math.floor(n));
  }
  return 0;
};

const asStringArray = (value: unknown): string[] =>
  Array.isArray(value) ? value.slice(0, 30).map((item) => asString(item, 500)).filter(Boolean) : [];

const slug = (value: string): string =>
  value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60) || "app";

const parseVersion = (raw: unknown): SourceVersion | null => {
  if (!isRecord(raw)) return null;
  const version = asString(raw.version, 200);
  const downloadURL = asString(raw.downloadURL, 2_000);
  if (!version || !/^https?:\/\//i.test(downloadURL)) return null;
  return {
    version,
    date: asString(raw.date, 100),
    downloadURL,
    size: asSize(raw.size),
    sha256: asString(raw.sha256, 200),
    buildVersion: asString(raw.buildVersion, 100),
    releaseChannel: asString(raw.releaseChannel, 100),
    localizedDescription: asString(raw.localizedDescription, 5_000),
  };
};

export interface ParsedSource {
  /** Optional top-level "name" when a source publishes one. */
  name: string;
  apps: SourceApp[];
}

export const NOT_A_SOURCE_MESSAGE =
  'This JSON is not a source. A source needs a top-level "apps" array.';

/** Reads the apps array of a source defensively, with limits for huge files. */
export function sanitizeSourceApps(rawApps: unknown, preserveIds = false): SourceApp[] {
  if (!Array.isArray(rawApps)) return [];
  const seen = new Set<string>();
  const apps: SourceApp[] = [];

  for (const raw of rawApps.slice(0, MAX_SOURCE_APPS * 4)) {
    if (apps.length >= MAX_SOURCE_APPS) break;
    if (!isRecord(raw)) continue;
    const name = asString(raw.name, 300);
    if (!name || !Array.isArray(raw.versions)) continue;

    const versions = raw.versions
      .slice(0, MAX_VERSIONS_PER_APP)
      .map(parseVersion)
      .filter((v): v is SourceVersion => v !== null);
    if (versions.length === 0) continue;

    const listedIds = asStringArray(raw.bundleIdentifiers);
    const bundleIdentifier = asString(raw.bundleIdentifier, 300) || listedIds[0] || "";
    const bundleIdentifiers = Array.from(new Set([...(bundleIdentifier ? [bundleIdentifier] : []), ...listedIds]));
    const githubURL = asString(raw.githubURL, 2_000);
    const subtitle = asString(raw.subtitle, 500);
    const description = asString(raw.localizedDescription, 5_000) || subtitle || asString(raw.description, 5_000);

    let id = preserveIds ? asString(raw.id, 300) : "";
    if (!id) id = slug(bundleIdentifier || githubURL || name);
    if (seen.has(id)) {
      let n = 2;
      while (seen.has(`${id}-${n}`)) n += 1;
      id = `${id}-${n}`;
    }
    seen.add(id);

    apps.push({
      id,
      name,
      bundleIdentifier,
      bundleIdentifiers,
      developerName: asString(raw.developerName, 300),
      description,
      subtitle,
      category: asString(raw.category, 200),
      iconURL: asString(raw.iconURL, 2_000),
      githubURL,
      versions,
    });
  }

  return apps;
}

/**
 * Reads an AltStore-style source (repo.json) defensively.
 * Unknown fields are ignored, and apps/versions without a name or usable download URL are skipped.
 */
export function parseSourceJson(input: unknown): ParsedSource {
  let data: unknown = input;
  if (typeof input === "string") {
    try {
      data = JSON.parse(input);
    } catch {
      throw new Error("This link did not return valid JSON. Check the repo.json URL.");
    }
  }
  if (!isRecord(data)) throw new Error(NOT_A_SOURCE_MESSAGE);
  if (!Array.isArray(data.apps)) throw new Error(NOT_A_SOURCE_MESSAGE);

  return { name: asString(data.name, 300), apps: sanitizeSourceApps(data.apps) };
}

/** Cleans saved sources read from the device so old or odd data cannot crash the app. */
export function sanitizeSavedSources(value: unknown): Source[] {
  if (!Array.isArray(value)) return [];
  const seen = new Set<string>();
  const out: Source[] = [];
  for (const raw of value.slice(0, 100)) {
    if (!isRecord(raw)) continue;
    const id = asString(raw.id, 300);
    if (!id || seen.has(id)) continue;
    seen.add(id);
    const name = asString(raw.name, 300) || id;
    const owner = asString(raw.owner, 300);
    const repo = asString(raw.repo, 500);
    const input = asString(raw.input, 2_000);
    const jsonURL = asString(raw.jsonURL, 2_000);
    const now = new Date().toISOString();
    out.push({
      id,
      name,
      owner,
      repo,
      input,
      jsonURL,
      apps: sanitizeSourceApps(raw.apps, true),
      addedAt: asString(raw.addedAt, 100) || now,
      lastRefreshedAt: asString(raw.lastRefreshedAt, 100) || now,
    });
  }
  return out;
}
