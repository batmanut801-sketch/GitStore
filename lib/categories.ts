import type { Ionicons } from "@expo/vector-icons";
import type { Category } from "@/store/types";

type IconName = keyof typeof Ionicons.glyphMap;

export const CATEGORIES: Category[] = [
  "Emulators",
  "Utilities",
  "Tweaks & Customization",
  "Games",
  "Manga",
  "Media & Streaming",
  "Jailbreak & Rootless",
  "Developer Tools",
  "Social & Messaging",
  "Productivity",
  "Security & Privacy",
  "System & Virtualization",
];

export const CATEGORY_META: Record<Category, { icon: IconName; color: string; tint: string }> = {
  Emulators: { icon: "game-controller", color: "#BF5AF2", tint: "rgba(191, 90, 242, 0.18)" },
  Utilities: { icon: "construct", color: "#5AC8FA", tint: "rgba(10, 132, 255, 0.18)" },
  "Tweaks & Customization": { icon: "color-palette", color: "#DA8FFF", tint: "rgba(191, 90, 242, 0.18)" },
  Games: { icon: "dice", color: "#FF8A5B", tint: "rgba(255, 107, 53, 0.18)" },
  Manga: { icon: "book", color: "#FF375F", tint: "rgba(255, 55, 95, 0.18)" },
  "Media & Streaming": { icon: "play-circle", color: "#FF6482", tint: "rgba(255, 45, 85, 0.18)" },
  "Jailbreak & Rootless": { icon: "lock-open", color: "#D9A857", tint: "rgba(217, 168, 87, 0.18)" },
  "Developer Tools": { icon: "code-slash", color: "#64D2FF", tint: "rgba(48, 176, 199, 0.18)" },
  "Social & Messaging": { icon: "chatbubbles", color: "#30D158", tint: "rgba(48, 209, 88, 0.18)" },
  Productivity: { icon: "document-text", color: "#FF9F0A", tint: "rgba(255, 159, 10, 0.18)" },
  "Security & Privacy": { icon: "shield-checkmark", color: "#4CD9A0", tint: "rgba(76, 217, 160, 0.18)" },
  "System & Virtualization": { icon: "server", color: "#AEAEB2", tint: "rgba(142, 142, 147, 0.2)" },
};

/** Words that mark manga / comic reading apps. */
const MANGA_RULE = /manga|comics?\b|manhua|manhwa|webtoon|doujin|tachiyomi|tachimanga|mangayomi|mihon|aidoku|paperback/;

const RULES: Record<Category, RegExp> = {
  Emulators: /emulat|retro|\b(nes|snes|gba|gbc|n64|psp|ps1|psx|dos|dreamcast|nds|3ds|genesis|mame)\b|game ?boy|libretro|rom\b/,
  Utilities: /utilit|file ?manager|sideload|altstore|trollstore|clipboard|ipa ?install|installer|signer|widget|toolbox/,
  "Tweaks & Customization": /tweak|theme|customi[sz]|icon ?pack|home ?screen|springboard|wallpaper|ui ?mod/,
  Games: /\bgames?\b|puzzle|arcade|game ?engine|voxel|platformer|roguelike|chess|rpg/,
  Manga: MANGA_RULE,
  "Media & Streaming": /video|music|audio|player|media|stream|podcast|photo|jellyfin|plex|youtube|spotify|anime|movie/,
  "Jailbreak & Rootless": /jailbreak|rootless|rootful|palera1n|dopamine|checkra1n|sileo|zebra|cydia|package ?manager|substrate|ellekit|unc0ver/,
  "Developer Tools": /developer|debug|terminal|\bssh\b|code ?editor|\bide\b|sniffer|network ?(tool|analy)|proxyman|http ?client|shell|compiler|swift ?playground|api ?client/,
  "Social & Messaging": /social|messag|\bchat|mastodon|reddit|matrix|fediverse|lemmy|bluesky|twitter|telegram|signal|discord|decentrali[sz]ed/,
  Productivity: /productiv|\bnotes?\b|markdown|editor|document|calculator|todo|task|calendar|\bpdf\b|reader/,
  "Security & Privacy": /\bvpn\b|\bdns\b|proxy|privacy|security|password|authenticat|\b2fa\b|\botp\b|encrypt|firewall|adblock|wireguard|tor\b/,
  "System & Virtualization": /virtual|\bvm\b|\butm\b|qemu|linux|container|hypervisor|\bdocker\b|wine|\bos\b/,
};

const LEGACY: Record<string, Category> = {
  Tweaks: "Tweaks & Customization",
  Media: "Media & Streaming",
};

/** Maps categories saved by earlier versions to the current names. */
export const normalizeCategory = (value: string, custom: string[] = []): string =>
  (CATEGORIES as string[]).includes(value) || custom.includes(value) ? value : (LEGACY[value] ?? "Utilities");

const FALLBACK_META: { icon: IconName; color: string; tint: string } = { icon: "pricetag", color: "#5AC8FA", tint: "rgba(10, 132, 255, 0.18)" };

/** Icon and colours for any category, including ones the user created. */
export const metaFor = (category: string) => (CATEGORY_META as Record<string, typeof FALLBACK_META>)[category] ?? FALLBACK_META;

/** The category a search query points at, or null when it names no category. */
export const categoryFromQuery = (query: string): Category | null => {
  const q = query.toLowerCase().replace(/[-_]+/g, " ");
  if (!q.trim()) return null;
  if (MANGA_RULE.test(q)) return "Manga";
  const direct = CATEGORIES.find((c) => c.toLowerCase() === q.trim());
  if (direct) return direct;
  let best: Category | null = null;
  let bestLen = 0;
  for (const cat of CATEGORIES) {
    const m = RULES[cat].exec(q);
    if (m && m[0].length > bestLen) {
      best = cat;
      bestLen = m[0].length;
    }
  }
  return best;
};

/**
 * Classifies a repository from its name, topics and description (topics and name count most).
 * A manga signal in the metadata or query always wins; any other query intent fills in
 * when the metadata says nothing.
 */
export const inferCategory = (name: string, topics: string[], description: string, queryHint = ""): Category => {
  const head = `${name} ${topics.join(" ")}`.toLowerCase().replace(/[-_]+/g, " ");
  const body = description.toLowerCase();
  const intent = categoryFromQuery(queryHint);
  if (MANGA_RULE.test(head) || MANGA_RULE.test(body) || intent === "Manga") return "Manga";
  let best: Category = "Utilities";
  let bestScore = 0;
  for (const cat of CATEGORIES) {
    const rule = RULES[cat];
    const score = (rule.test(head) ? 3 : 0) + (rule.test(body) ? 1 : 0);
    if (score > bestScore) {
      best = cat;
      bestScore = score;
    }
  }
  return bestScore === 0 && intent ? intent : best;
};
