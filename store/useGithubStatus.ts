import { create } from "zustand";

export interface GithubStatus {
  /** Request quota reported by GitHub's last response. */
  limit: number | null;
  remaining: number | null;
  resetAt: number | null;
  /** Last request failed with 401 (bad token) or a rate limit. */
  problem: "auth" | "rate" | null;
}

/** Live GitHub quota, never saved. */
export const useGithubStatus = create<GithubStatus>()(() => ({
  limit: null,
  remaining: null,
  resetAt: null,
  problem: null,
}));
