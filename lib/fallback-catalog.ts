import { CATEGORY_META } from "@/lib/categories";
import { formatBytes } from "@/lib/format";
import { repoToId } from "@/lib/github";
import type { Category, IndexedApp, ScanItem } from "@/store/types";

interface FallbackEntry {
  name: string;
  repo: string;
  tag: string;
  mb: number;
  stars: number;
  category: Category;
  description: string;
  colors: [string, string];
  keywords: string[];
  topics: string[];
}

const MANGA = ["manga", "comic", "comics", "manhwa", "manhua", "reader", "webtoon", "webtoons"];
const ANIME = ["anime", "stream", "streaming", "video", "watch", "media"];
const EMU = ["emulator", "emulators", "emulation", "retro", "console", "games", "game", "gaming", "play"];
const TOOLS = ["utilities", "utility", "tools", "sideload", "sideloading", "altstore", "installer", "store", "trollstore", "ipa"];
const TWEAK = ["tweaks", "tweak", "theme", "customization", "customize", "jailbreak"];

const e = (
  name: string, repo: string, tag: string, mb: number, stars: number, category: Category,
  description: string, colors: [string, string], keywords: string[], topics: string[],
): FallbackEntry => ({ name, repo, tag, mb, stars, category, description, colors, keywords, topics });

const ENTRIES: FallbackEntry[] = [
  e("Saikou", "saikou-app/saikou", "v2.2.0", 31.4, 6100, "Media & Streaming", "Anime and manga streaming client with trackers and offline downloads", ["#6D28D9", "#312E81"], [...ANIME, "manga"], ["ipa", "ios", "anime"]),
  e("Aniyomi", "aniyomi/aniyomi", "v0.16.4", 36.8, 5400, "Media & Streaming", "Open-source anime and manga app with extensions and library sync", ["#2563EB", "#1E3A8A"], [...ANIME, "manga"], ["ipa", "ios", "anime"]),
  e("Enmity", "enmity-mod/tweak", "v1.2.0", 18.2, 2300, "Tweaks & Customization", "Plugin and theme injector for Discord on iOS with anime themes", ["#7C3AED", "#4C1D95"], [...TWEAK, "anime", "discord"], ["ipa", "ios", "tweak"]),
  e("Stremio", "Stremio/stremio-core", "v5.0.2", 44.1, 1800, "Media & Streaming", "Stream movies, series and anime through addons", ["#8B5CF6", "#5B21B6"], [...ANIME], ["ipa", "ios", "streaming"]),
  e("Aidoku", "Aidoku/Aidoku", "v0.6.7", 34.2, 4200, "Manga", "Free and open source manga reader for iOS and iPadOS with online sources", ["#E0245E", "#8E1B6B"], MANGA, ["ipa", "ios", "manga"]),
  e("Paperback", "Paperback-iOS/app", "v0.8.2", 28.5, 3800, "Manga", "An ad-free manga reader for iOS with community source extensions", ["#FF7A59", "#C2410C"], MANGA, ["ipa", "ios", "manga"]),
  e("Tachimanga", "tachimanga/tachimanga", "v2.3.1", 41.0, 5100, "Manga", "Open-source reader for manga, manhwa and comics with offline reading", ["#3B82F6", "#1E3A8A"], MANGA, ["ipa", "ios", "manga"]),
  e("Mangayomi", "mangayomi-app/mangayomi", "v0.3.0", 39.8, 2900, "Manga", "Free app to read manga, webtoons and comics, and watch anime on iOS", ["#10B981", "#065F46"], [...MANGA, "anime"], ["ipa", "ios", "manga"]),
  e("Suwayomi", "Suwayomi/Suwayomi-iOS", "v1.1.0", 22.4, 1500, "Manga", "Native iOS client for reading manga and comics from a Suwayomi server", ["#8B5CF6", "#4C1D95"], MANGA, ["ipa", "ios", "manga"]),
  e("Delta", "rileytestut/Delta", "v1.6.0", 52.3, 5600, "Emulators", "Classic video game emulator for NES, SNES, N64, GBA, DS and more", ["#7C3AED", "#3B0764"], EMU, ["ipa", "ios", "emulator"]),
  e("UTM", "utmapp/UTM", "v4.6.5", 96.5, 28000, "Emulators", "Virtual machines and PC emulation for iOS and macOS built on QEMU", ["#475569", "#0F172A"], [...EMU, "virtual", "vm", "utilities"], ["ipa", "ios", "emulator"]),
  e("Flycast", "flyinghead/flycast", "v2.4", 24.7, 4300, "Emulators", "Sega Dreamcast, Naomi and Atomiswave emulator", ["#F97316", "#9A3412"], EMU, ["ipa", "ios", "emulator"]),
  e("Provenance", "Provenance-Emu/Provenance", "v2.2.0", 68.9, 6400, "Emulators", "Multi-system game emulator frontend for iOS and tvOS", ["#0EA5E9", "#075985"], EMU, ["ipa", "ios", "emulator"]),
  e("PPSSPP", "hrydgard/ppsspp", "v1.17.1", 47.6, 11000, "Emulators", "PSP emulator that runs PlayStation Portable games in HD", ["#2563EB", "#172554"], EMU, ["ipa", "ios", "emulator"]),
  e("RetroArch", "libretro/RetroArch", "v1.19.1", 83.2, 10500, "Emulators", "Frontend for emulators, game engines and media players via libretro", ["#16A34A", "#14532D"], EMU, ["ipa", "ios", "emulator"]),
  e("DolphiniOS", "OatmealDome/dolphin-ios", "v1.0.5", 71.3, 1200, "Emulators", "GameCube and Wii emulator for iPhone and iPad", ["#38BDF8", "#0C4A6E"], EMU, ["ipa", "ios", "emulator"]),
  e("SideStore", "SideStore/SideStore", "v0.6.0", 22.8, 7800, "Utilities", "Untethered, community-driven alternative app store for sideloading", ["#EC4899", "#9D174D"], TOOLS, ["ipa", "ios", "sideload"]),
  e("Feather", "feather-app/Feather", "v1.2.0", 15.9, 3300, "Utilities", "Free on-device application manager and sideloader for iOS", ["#14B8A6", "#115E59"], TOOLS, ["ipa", "ios", "sideload"]),
  e("TrollStore", "opa334/TrollStore", "v2.0.12", 6.4, 12000, "Utilities", "Permanently signed app installer using a CoreTrust bug", ["#F59E0B", "#92400E"], [...TOOLS, ...TWEAK], ["ipa", "ios", "trollstore"]),
];

export interface FallbackRepo {
  repo: string;
  name: string;
  description: string;
  stars: number;
  topics: string[];
  release: string;
  sizeLabel: string;
}

const stem = (w: string): string => (w.length > 3 ? w.replace(/s$/, "") : w);

const matches = (entry: FallbackEntry, query: string): boolean => {
  const words = query.toLowerCase().split(/[^a-z0-9]+/).filter((w) => w.length >= 3).map(stem);
  if (words.length === 0) return false;
  const hay = `${entry.name} ${entry.repo} ${entry.description} ${entry.category}`.toLowerCase();
  const keys = entry.keywords.map(stem);
  return words.some((w) => keys.includes(w) || hay.includes(w));
};

const toItem = (e: FallbackEntry): ScanItem => {
  const id = repoToId(e.repo);
  const bytes = Math.round(e.mb * 1024 * 1024);
  const [owner] = e.repo.split("/");
  const app: IndexedApp = {
    id, name: e.name, displayName: e.name, tagline: e.description.length > 70 ? `${e.description.slice(0, 67)}…` : e.description,
    repo: e.repo, category: e.category, stars: e.stars, iconUrl: `https://github.com/${owner}.png?size=160`,
    iconColors: e.colors, glyph: CATEGORY_META[e.category].icon, description: e.description, isFeatured: false, rank: 999,
    license: "Open source", minIos: "", inCatalog: true,
  };
  return {
    app,
    releases: [{
      id: `${id}@${e.tag}`, appId: id, versionTag: e.tag, ipaName: `${e.name}.ipa`,
      ipaUrl: `https://github.com/${e.repo}/releases/download/${e.tag}/${e.name}.ipa`,
      releaseUrl: `https://github.com/${e.repo}/releases/tag/${e.tag}`,
      fileSizeBytes: bytes, fileSizeFormatted: formatBytes(bytes), downloadCount: 0,
      publishedAt: new Date().toISOString(), body: "", sha256: "",
    }],
  };
};

export const CATALOG_PAGE_SIZE = 5;

const matching = (query: string): FallbackEntry[] => ENTRIES.filter((e) => matches(e, query));
const slicePage = <T,>(list: T[], page?: number): T[] =>
  page === undefined ? list : list.slice((page - 1) * CATALOG_PAGE_SIZE, page * CATALOG_PAGE_SIZE);

/** Number of catalog pages (at least 1 when anything matches, else 0). */
export const fallbackPageCount = (query: string): number => Math.ceil(matching(query).length / CATALOG_PAGE_SIZE);

/** Built-in open-source IPAs used alongside GitHub; pass a 1-based page for one slice, none for all matches. */
export const fallbackScanItems = (query: string, page?: number): ScanItem[] => slicePage(matching(query), page).map(toItem);

export const fallbackRepos = (query: string, page?: number): FallbackRepo[] =>
  slicePage(matching(query), page).map((e) => ({
    repo: e.repo, name: e.name, description: e.description, stars: e.stars, topics: e.topics,
    release: e.tag, sizeLabel: `${e.mb.toFixed(1)} MB`,
  }));
