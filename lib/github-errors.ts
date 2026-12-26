export type GitHubErrorKind = "auth" | "rate" | "network" | "other";

export class GitHubError extends Error {
  status: number;
  kind: GitHubErrorKind;
  constructor(message: string, status: number, kind: GitHubErrorKind = "other") {
    super(message);
    this.status = status;
    this.kind = kind;
  }
}

export const NETWORK_MESSAGE = "Could not reach GitHub. Check your connection.";
export const CORS_MESSAGE =
  "GitHub direct web fetch is restricted by the browser (CORS). Open it in an external browser or use Manual Search with a token.";
