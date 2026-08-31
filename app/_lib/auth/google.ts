export type AuthNotice = {
  tone: "success" | "warning";
  message: string;
};

type GoogleAuthState = {
  enabled: boolean;
  disabledReason?: string;
};

export function getGoogleAuthState(): GoogleAuthState {
  const explicitFlag = process.env.NEXT_PUBLIC_ENABLE_GOOGLE_AUTH === "true";
  const envHint =
    Boolean(process.env.GOOGLE_CLIENT_ID) &&
    Boolean(process.env.GOOGLE_CLIENT_SECRET);

  const enabled = explicitFlag || envHint;

  if (enabled) {
    return { enabled: true };
  }

  return {
    enabled: false,
    disabledReason:
      "Google sign-in will appear once Google OAuth is enabled for the project.",
  };
}

export function getAuthNotice(notice?: string): AuthNotice | undefined {
  switch (notice) {
    case "check-email":
      return {
        tone: "success",
        message:
          "Your account was created. If email confirmation is enabled, confirm your email first, then sign in.",
      };
    case "google-unavailable":
      return {
        tone: "warning",
        message: "Google sign-in is not enabled yet in this environment.",
      };
    case "google-failed":
      return {
        tone: "warning",
        message:
          "Google sign-in could not be completed. Try again after provider setup is finished.",
      };
    case "google-link-review":
      return {
        tone: "warning",
        message:
          "A user with this email already exists. Review provider linking before enabling automatic Google account linking for that account.",
      };
    case "account-deleted":
      return {
        tone: "success",
        message:
          "Your account and everything in it have been deleted. Signing up again starts from nothing.",
      };
    default:
      return undefined;
  }
}
