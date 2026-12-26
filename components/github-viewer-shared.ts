export interface GithubViewerProps {
  visible: boolean;
  query: string;
  /** Called with the app ids auto-added while the viewer was open. */
  onClose: (addedIds: string[]) => void;
}

export const buildGithubSearchUrl = (query: string): string =>
  `https://github.com/search?q=${encodeURIComponent(query)}&type=repositories`;
