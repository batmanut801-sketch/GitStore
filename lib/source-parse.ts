import type { SourceApp, SourceVersion } from "@/store/types";

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** Safe text cast: strings are trimmed, finite numbers become text, everything else is empty. */
export const asString = (value: unknown): string => {
  if (typeof value === "string") return value.trim();
  if (typeof value === "number" && Number.isFinite(value)) return String(value);
  if (typeof value === "boolean") return value ? "true" : "false";
  return "";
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
  Array.isArray(value) ? value.map(asString).filter(Boolean) : [];

const slug = (value: string): string =>
  value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60) || "app";

const parseVersion = (raw: unknown): SourceVersion | null => {
  if (!isRecord(raw)) return null;
  const version = asString(raw.version);
  const downloadURL = asString(raw.downloadURL);
  if (!version || !/^https?:\/\//i.test(downloadURL)) return null;
  return {
    version,
    date: asString(raw.date),
    downloadURL,
    size: asSize(raw.size),
    sha256: asString(raw.sha256),
    buildVersion: asString(raw.buildVersion),
    releaseChannel: asString(raw.releaseChannel),
    localizedDescription: asString(raw.localizedDescription),
  };
};

export interface ParsedSource {
  /** Optional top-level "name" when a source publishes one. */
  name: string;
  apps: SourceApp[];
}

export const NOT_A_SOURCE_MESSAGE =
  'This JSON is not a source. A source needs a top-level "apps" array.';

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

  const seen = new Set<string>();
  const apps: SourceApp[] = [];

  for (const raw of data.apps) {
    if (!isRecord(raw)) continue;
    const name = asString(raw.name);
    if (!name || !Array.isArray(raw.versions)) continue;

    const versions = raw.versions
      .map(parseVersion)
      .filter((v): v is SourceVersion => v !== null);
    if (versions.length === 0) continue;

    const listedIds = asStringArray(raw.bundleIdentifiers);
    const bundleIdentifier = asString(raw.bundleIdentifier) || listedIds[0] || "";
    const bundleIdentifiers = Array.from(new Set([...(bundleIdentifier ? [bundleIdentifier] : []), ...listedIds]));
    const githubURL = asString(raw.githubURL);
    const subtitle = asString(raw.subtitle);
    const description = asString(raw.localizedDescription) || subtitle || asString(raw.description);

    let id = slug(bundleIdentifier || githubURL || name);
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
      developerName: asString(raw.developerName),
      description,
      subtitle,
      category: asString(raw.category),
      iconURL: asString(raw.iconURL),
      githubURL,
      versions,
    });
  }

  return { name: asString(data.name), apps };
}
