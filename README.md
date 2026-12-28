# GitStore

GitStore is an iOS app that browses GitHub from your phone for open-source iOS apps. It searches GitHub repositories, reads their releases and finds downloadable app files such as `.ipa`, `.deb` and `.dylib` builds. You can keep a catalog of apps, track new releases and send a file to a sideloading tool or download it with the built-in downloader.

## Features

| Area | What it does |
| --- | --- |
| Today | Shows an app of the day, top open-source utilities, top starred releases and a spotlight card. Pull down to refresh from GitHub and sources. Sources older than 24 hours refresh on their own when the app opens. |
| Apps | Shows the saved catalog as cards, grouped by category, including apps from added sources. You can pick the top cards, search and filter the list. |
| Search | Searches the local catalog as you type and queries GitHub repositories on demand. Auto-Add saves new results to the catalog, and Auto-Advance can keep loading pages. Filters cover file type, minimum stars and beta releases. File types can be added by hand, added all at once with Select All, or cleared with Remove All. |
| Scanner | Scans GitHub topics from a monitored list, runs deep scans with configurable depth, scans a repository or link directly, and keeps a scan history. Supports import and export of topics, suggested searches and backups. |
| Updates | Tracks apps in the catalog, checks GitHub for newer releases and shows a badge when updates are found. |
| Sources | Adds third-party source repositories that publish a repo.json, by direct link or by GitHub repository (owner/repo or github.com URL). Checks common repo.json paths and the repository tree, and says when a repo has releases but no repo.json. Finds AltStore/SideStore source repositories on GitHub with the API. Lists each source's apps as cards; each app page shows its versions and a GET button for each IPA. Source apps also become catalog cards, so they appear in the Apps tab, top cards and search. Source cards show their source on the app page, open the source and its versions page, and get update alerts when a source refresh finds a newer version. Sources and their apps stay saved on the device, with Refresh and Remove for each source. |
| App page | Shows screenshots, description, release notes, release files and store links. Lets you translate text, change category, track the app or remove it. Translation uses the free Google Translate web endpoint with auto-detected source language and no API key. If translation fails, a short message appears, the original text stays on screen, and the error is written to the activity log. |
| Get sheet | Opens a release file with the built-in downloader, AltStore, SideStore, TrollStore, a custom URL scheme or the browser. |
| GitHub access | Uses the public GitHub API without a token, or with an optional personal access token that is saved on the device. It can also read public release pages without using API quota. |
| Downloader | Downloads files in 1 to 16 pieces in parallel, with an optional speed limit in KB/s. Keeps partial files and saved pieces, and saves the job list on the device so failed or cancelled jobs and their Retry button stay after a restart. A resumed download continues from its saved bytes, and the finished file is checked for size and SHA-256 hash when the release provides them. |
| Log file | Writes a small plain text log directly to `gitstore-log.txt` in the GitStore folder. It records app start, update checks, source refreshes, downloads, translation requests and errors, keeps the newest lines, stays under 128 KB, and has a Share button in the Updates tab. |

## Build and run

Requirements:

- Node.js 20 or newer
- Bun (the project has a `bun.lock` file)
- For iOS testing: Expo Go or a development build on a device or simulator
- macOS with Xcode for a native iOS build

Install dependencies:

```bash
bun install
```

Start the Expo dev server:

```bash
npx expo start
```

Then open the project in Expo Go, an iOS simulator or a development build.

Run the tests:

```bash
npm test
```

Run the linter:

```bash
npm run lint
```

The **Build unsigned iOS IPA** workflow sets the app version to `1.0.<run_number>` and the build number to `<run_number>` on every build. It publishes the build as GitHub release `1.0.<run_number>`, with title `GitStore 1.0.<run_number> (<run_number>) (unsigned)`. You can set an optional release tag when you start the workflow by hand.

## Log file

GitStore writes a plain text log to `gitstore-log.txt` in its Documents folder. On iPhone, open **Files → On My iPhone → GitStore → gitstore-log.txt** to read or share it. You can also open the **Updates** tab and tap **Share** under **Activity Log** to send the file. The log records app start, update checks, source refreshes, downloads and errors. Logging is on by default. The file keeps the newest lines and stays small (about 128 KB at most). Send this file after a crash or another problem so the cause can be checked.

## Project structure

- `app/` – Expo Router screens, including the tabs `index` (Today), `apps`, `search`, `updates`, `scanner` and `sources`, plus the app detail page, source app list and source app detail page
- `components/` – Shared UI, GitHub viewer, downloader panel, sideload sheet and modals
- `lib/` – GitHub API and HTML scanning, search, downloader, backups, file types, store links, translation through the free Google Translate web endpoint, source repo.json parsing/fetching and validation helpers
- `store/` – Zustand app store, seed data and device storage
- `__tests__/` – Jest tests
- `assets/` – App icons, images and design art
- `user_uploads/` – Screenshots from the project
- `vendor/` – Vendored package files

## Support

I'm here helping the community and would appreciate your help. Venmo me at https://venmo.com/u/Frank-Contreras-80

## License

MIT License. Copyright (c) 2026 Frank Contreras.
