import { fileTypeFromName, releaseFileType } from "@/lib/file-types";
import type { FileTypeFilter, IpaRelease, ScanItem } from "@/store/types";

const BAD_SIZE_LABEL = /^(|unknown|unknown size|\?\s*mb|0|0\.0|0\s*(b|bytes|kb|mb|gb)|0\.0\s*(kb|mb|gb))$/i;
const BAD_TAG = /^(|latest|unknown|none|n\/a|tbd|placeholder|undefined|null)$/i;

/** True when the release has a real .ipa/.deb/.dylib asset, a known non-zero size and a real version tag. */
export const isValidIpaRelease = (r: IpaRelease | undefined | null): boolean => {
  if (!r || r.synthetic) return false;
  const type = fileTypeFromName(r.ipaUrl, [releaseFileType(r)]);
  if (!type) return false;
  if (!Number.isFinite(r.fileSizeBytes) || r.fileSizeBytes <= 0) return false;
  if (BAD_SIZE_LABEL.test((r.fileSizeFormatted ?? "").trim())) return false;
  return !BAD_TAG.test((r.versionTag ?? "").trim());
};

/** True when at least one release passes isValidIpaRecord's release rules. */
export const isValidIpaRecord = (releases: IpaRelease[] | undefined): boolean =>
  (releases ?? []).some(isValidIpaRelease);

/** Returns the item with only valid releases, or null when none remain. */
export const validateScanItem = (item: ScanItem): ScanItem | null => {
  const releases = item.releases.filter(isValidIpaRelease);
  if (releases.length === 0) return null;
  return { ...item, releases, synthetic: false };
};

export interface ValidatedBatch {
  valid: ScanItem[];
  skipped: number;
}

export const filterValidItems = (items: ScanItem[], filter: FileTypeFilter = "all"): ValidatedBatch => {
  const valid: ScanItem[] = [];
  let skipped = 0;
  for (const item of items) {
    const checked = validateScanItem(item);
    const ok = checked && filter !== "all" ? { ...checked, releases: checked.releases.filter((r) => releaseFileType(r) === filter) } : checked;
    if (ok && ok.releases.length === 0) {
      skipped += 1;
      continue;
    }
    if (ok) valid.push(ok);
    else skipped += 1;
  }
  return { valid, skipped };
};
