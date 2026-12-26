let browseIds: string[] = [];

/** Remembers the ordered list of app ids the user is browsing, for Previous/Next on the app page. */
export function setBrowseList(ids: string[]): void {
  browseIds = ids;
}

export function getBrowseList(): string[] {
  return browseIds;
}
