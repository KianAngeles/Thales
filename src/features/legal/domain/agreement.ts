// Who may use Thales: accounts that are set up and agreed to these terms.

/** Change it when the terms or the privacy page change, to ask everyone again. */
export const AGREEMENT_VERSION = "2026-12-25";

export type AgreementFields = {
  onboardingCompleted: boolean;
  agreedVersion: string | null;
};

/** The one rule. Every guard asks here. */
export function mayUseApp(user: AgreementFields): boolean {
  return user.onboardingCompleted && user.agreedVersion === AGREEMENT_VERSION;
}

/**
 * The opposite of `mayUseApp`, for a database query. The null is on its own
 * line because in SQL a missing version isn't "different" from another.
 */
export const mayNotUseAppYet = {
  OR: [
    { onboardingCompleted: false },
    { agreedVersion: null },
    { agreedVersion: { not: AGREEMENT_VERSION } },
  ],
};

export const AGREEMENT_BOXES = ["adult", "terms", "ai"] as const;
export type AgreementBox = (typeof AGREEMENT_BOXES)[number];

/** What a ticked box sends. */
export const TICKED = "yes";
