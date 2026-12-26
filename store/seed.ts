import { formatBytes } from "@/lib/format";
import { repoToId } from "@/lib/github";
import type { Category, IndexedApp, IpaRelease, TrackedApp } from "./types";

// Sample catalog shipped with the app until real GitHub scans replace it.
interface Seed {
  name: string;
  displayName: string;
  tagline: string;
  repo: string;
  category: Category;
  stars: number;
  colors: [string, string];
  glyph: string;
  license: string;
  tag: string;
  ipa: string;
  mb: number;
  downloads: number;
  daysAgo: number;
  notes: string;
  description: string;
}

const SEEDS: Seed[] = [
  { name: "Delta", displayName: "Delta Emulator", tagline: "Relive classic console games on iPhone", repo: "rileytestut/Delta", category: "Emulators", stars: 18400, colors: ["#7B2FF7", "#4A1FB8"], glyph: "triangle", license: "GPL-3.0", tag: "v1.6.2", ipa: "Delta.ipa", mb: 48.2, downloads: 14200, daysAgo: 3, notes: "• Improved Game Boy Advance audio sync\n• Fixed controller mapping reset on launch\n• Added support for cheat code import\n• Performance improvements on A12 devices", description: "Delta is an all-in-one classic video game emulator for non-jailbroken iOS devices. It supports NES, SNES, N64, GB, GBC, GBA and DS games, MFi and Bluetooth controllers, save states, cheat codes and cloud sync." },
  { name: "UTM", displayName: "UTM Virtual Machines", tagline: "Run Windows, Linux and more on your iPhone", repo: "utmapp/UTM", category: "System & Virtualization", stars: 24100, colors: ["#0A4DD6", "#0B2F94"], glyph: "albums", license: "Apache-2.0", tag: "v4.5.3", ipa: "UTM.ipa", mb: 112.4, downloads: 38900, daysAgo: 9, notes: "• Updated QEMU to 8.2\n• Fixed crash when resuming suspended VMs\n• Improved display scaling for external monitors", description: "UTM employs Apple's Hypervisor virtualization framework to run ARM64 operating systems on Apple Silicon at near native speeds, and QEMU for emulating x86 and other architectures." },
  { name: "SideStore", displayName: "SideStore", tagline: "Untethered sideloading without a computer", repo: "SideStore/SideStore", category: "Utilities", stars: 6800, colors: ["#1AA39A", "#0B6F73"], glyph: "layers", license: "AGPL-3.0", tag: "v0.5.8", ipa: "SideStore.ipa", mb: 14.2, downloads: 21800, daysAgo: 12, notes: "• Fixed refresh failing on Wi-Fi networks with VPN\n• Updated minimuxer\n• Better error messages for expired certificates", description: "SideStore is an iOS application that allows you to sideload apps onto your device using your Apple ID, without needing a computer after the initial setup." },
  { name: "Feather", displayName: "Feather Sideload Tool", tagline: "Sign and install IPAs right on device", repo: "feather-app/Feather", category: "Utilities", stars: 4300, colors: ["#B44CF0", "#6A1FD0"], glyph: "leaf", license: "MIT", tag: "v1.2.0", ipa: "Feather.ipa", mb: 8.7, downloads: 9600, daysAgo: 5, notes: "• New certificate manager\n• Faster signing pipeline\n• Support for custom entitlements", description: "Feather is a lightweight on-device IPA signer and installer with a clean native interface." },
  { name: "Provenance", displayName: "Provenance Multi-Emu", tagline: "The ultimate multi-system emulator for iOS", repo: "Provenance-Emu/Provenance", category: "Emulators", stars: 5900, colors: ["#1E6BFF", "#0B2A8F"], glyph: "game-controller", license: "BSD-3-Clause", tag: "v3.0.0", ipa: "Provenance.ipa", mb: 76.8, downloads: 17300, daysAgo: 16, notes: "• Added Dreamcast core\n• New library layout\n• iCloud save sync fixes", description: "Provenance is a multi-system emulator frontend for iOS and tvOS, supporting dozens of retro consoles with a unified game library." },
  { name: "Flycast", displayName: "Flycast", tagline: "Sega Dreamcast and Naomi emulator", repo: "flyinghead/flycast", category: "Emulators", stars: 5200, colors: ["#FF5F6D", "#C2185B"], glyph: "rocket", license: "GPL-2.0", tag: "v2.4", ipa: "Flycast.ipa", mb: 31.5, downloads: 7800, daysAgo: 27, notes: "• Vulkan renderer improvements\n• Fixed VMU saves\n• Widescreen cheats", description: "Flycast is a multi-platform Sega Dreamcast, Naomi and Atomiswave emulator derived from reicast." },
  { name: "iSH", displayName: "iSH Linux Shell", tagline: "A Linux shell in your pocket", repo: "ish-app/ish", category: "System & Virtualization", stars: 17600, colors: ["#2C2C2E", "#000000"], glyph: "terminal", license: "GPL-3.0", tag: "v1.3.2", ipa: "iSH.ipa", mb: 19.6, downloads: 12400, daysAgo: 40, notes: "• Alpine 3.19 rootfs\n• Fixed file provider crashes", description: "iSH is a project to get a Linux shell running on iOS using a usermode x86 emulator." },
  { name: "Swiftfin", displayName: "Swiftfin", tagline: "Native Jellyfin client for iOS", repo: "jellyfin/Swiftfin", category: "Media & Streaming", stars: 3600, colors: ["#7F5AF0", "#00A4DC"], glyph: "play-circle", license: "MPL-2.0", tag: "v1.4.0", ipa: "Swiftfin.ipa", mb: 42.3, downloads: 6900, daysAgo: 8, notes: "• Redesigned home screen\n• Subtitle styling options\n• Downloads improvements", description: "Swiftfin is a modern media client for Jellyfin, built natively in SwiftUI." },
  { name: "Luanti", displayName: "Luanti Voxel Engine", tagline: "Open-source voxel game engine", repo: "luanti-org/luanti", category: "Games", stars: 11000, colors: ["#4CAF50", "#1B5E20"], glyph: "cube", license: "LGPL-2.1", tag: "v5.9.0", ipa: "Luanti.ipa", mb: 64.0, downloads: 5200, daysAgo: 33, notes: "• Touch controls rework\n• New mod browser", description: "An open-source voxel game engine with thousands of community mods and games." },
  { name: "Sileo", displayName: "Sileo Package Manager", tagline: "A modern package manager for jailbreaks", repo: "Sileo/Sileo", category: "Jailbreak & Rootless", stars: 2900, colors: ["#5AC8FA", "#0A84FF"], glyph: "cube-outline", license: "BSD-4-Clause", tag: "v2.5", ipa: "Sileo.ipa", mb: 11.8, downloads: 3300, daysAgo: 60, notes: "• Repo auth improvements\n• Faster package search", description: "Sileo is a modern, fast package manager for jailbroken iOS devices." },
  { name: "Aidoku", displayName: "Aidoku", tagline: "Free and open source manga reader for iOS", repo: "Aidoku/Aidoku", category: "Manga", stars: 6100, colors: ["#E0245E", "#8E1B6B"], glyph: "book", license: "GPL-3.0", tag: "v0.6.9", ipa: "Aidoku.ipa", mb: 9.4, downloads: 11200, daysAgo: 14, notes: "• Source list improvements\n• Reader performance fixes", description: "Aidoku is a free and open source manga reader built with Swift, with community-made sources." },
  { name: "Paperback", displayName: "Paperback", tagline: "Lightweight manga reader with extensions", repo: "Paperback-iOS/app", category: "Manga", stars: 2600, colors: ["#FF7A59", "#C2410C"], glyph: "book", license: "GPL-3.0", tag: "v0.8.4", ipa: "Paperback.ipa", mb: 22.1, downloads: 5400, daysAgo: 30, notes: "• Library sync fixes\n• New reader modes", description: "Paperback is a manga and comic reader for iOS with an extension system." },
  { name: "Tachimanga", displayName: "Tachimanga", tagline: "Tachiyomi-style manga reader for iOS", repo: "Tachimanga/tachimanga", category: "Manga", stars: 1900, colors: ["#7C3AED", "#4C1D95"], glyph: "book", license: "MPL-2.0", tag: "v1.3.0", ipa: "Tachimanga.ipa", mb: 58.3, downloads: 4300, daysAgo: 18, notes: "• Extension repo support\n• Download queue fixes", description: "Tachimanga brings Tachiyomi extensions and manga library management to iOS." },
  { name: "Mangayomi", displayName: "Mangayomi", tagline: "Read manga and watch anime from one app", repo: "kodjodevf/mangayomi", category: "Manga", stars: 3800, colors: ["#0EA5E9", "#1D4ED8"], glyph: "book", license: "Apache-2.0", tag: "v0.4.2", ipa: "Mangayomi.ipa", mb: 41.7, downloads: 7600, daysAgo: 7, notes: "• Updated extension loader\n• Reader gesture fixes", description: "Mangayomi is an open-source manga reader with extension support, available on iOS." },
];

const hex = (seed: string): string => {
  let h = 2166136261;
  let out = "";
  for (let i = 0; out.length < 64; i += 1) {
    h = Math.imul(h ^ seed.charCodeAt(i % seed.length), 16777619) >>> 0;
    out += h.toString(16).padStart(8, "0");
  }
  return out.slice(0, 64);
};

export const SEED_MANGA_IDS = SEEDS.filter((x) => x.category === "Manga").map((x) => repoToId(x.repo));

export const SEED_APPS: IndexedApp[] = SEEDS.map((s, i) => ({
  id: repoToId(s.repo),
  name: s.name,
  displayName: s.displayName,
  tagline: s.tagline,
  repo: s.repo,
  category: s.category,
  stars: s.stars,
  iconUrl: "",
  iconColors: s.colors,
  glyph: s.glyph,
  description: s.description,
  isFeatured: i < 3,
  rank: [1, 2, 6, 3, 4, 5, 7, 8, 9, 10, 11, 12, 13, 14, 15][i],
  license: s.license,
  minIos: "iOS 15.0+",
  inCatalog: true,
}));

export const createSeedReleases = (): IpaRelease[] =>
  SEEDS.map((s) => {
    const bytes = Math.round(s.mb * 1024 * 1024);
    return {
      id: `${repoToId(s.repo)}@${s.tag}`,
      appId: repoToId(s.repo),
      versionTag: s.tag,
      ipaName: s.ipa,
      ipaUrl: `https://github.com/${s.repo}/releases/download/${s.tag}/${s.ipa}`,
      releaseUrl: `https://github.com/${s.repo}/releases/tag/${s.tag}`,
      fileSizeBytes: bytes,
      fileSizeFormatted: formatBytes(bytes),
      downloadCount: s.downloads,
      publishedAt: new Date(Date.now() - s.daysAgo * 86400000).toISOString(),
      body: s.notes,
      sha256: hex(s.repo + s.tag),
    };
  });

export const createSeedTracked = (): TrackedApp[] => {
  const now = new Date().toISOString();
  return [
    { appId: "rileytestut-delta", currentVersion: "v1.6.1", latestVersion: "v1.6.2", hasUpdate: true, trackedAt: now },
    { appId: "utmapp-utm", currentVersion: "v4.5.3", latestVersion: "v4.5.3", hasUpdate: false, trackedAt: now },
    { appId: "sidestore-sidestore", currentVersion: "v0.5.7", latestVersion: "v0.5.8", hasUpdate: true, trackedAt: now },
  ];
};
