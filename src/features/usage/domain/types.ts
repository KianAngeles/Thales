import type { UsageFeature } from "@prisma/client";
import type { UsageBand } from "@/src/features/usage/domain/limits";

// What a usage reading looks like once it has left the database.
//
// Declared here rather than beside the query that builds it, because six client
// components need this shape and the query lives in a `server-only` module. The
// old arrangement had every one of them importing a type out of the file that
// opens the Prisma connection — safe only because each said `import type`, and
// a single missing `type` keyword away from pulling the driver into a browser
// bundle.
//
// `UsageFeature` is a Prisma enum, which is a plain union of string literals
// and carries no client cost. The generated client is already imported by the
// usage panel for its feature labels.

export type UsageSnapshot = {
  percent: number;
  band: UsageBand;
  usedCredits: number;
  allowanceCredits: number;
  remainingCredits: number;
  /**
   * The second dial. `percent` already folds this in — it reports whichever
   * of the two is worse — so a bar reading 100% with barely any credits spent
   * has no explanation anywhere until these two are carried out with it.
   */
  geminiRequests: number;
  geminiRequestAllowance: number;
  /** Null until there is enough history to say anything honest. */
  estimatedRequestsRemaining: number | null;
  resetsAt: string;
  breakdown: Array<{ feature: UsageFeature; credits: number }>;
};
