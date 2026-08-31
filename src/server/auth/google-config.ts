import "server-only";

import { env } from "@/src/lib/config/env";
import { publicEnv } from "@/src/lib/config/public-env";

// Whether Google sign-in is available in this environment.
//
// `server-only` because deciding that means reading GOOGLE_CLIENT_SECRET. The
// `AuthNotice` type and `getAuthNotice` that used to sit here moved to
// `src/features/auth/domain/notices.ts`: they are presentation, a client
// component imports them, and their presence in this module was the only reason
// a client component ever imported from a file that reads a secret.

type GoogleAuthState = {
  enabled: boolean;
  disabledReason?: string;
};

export function getGoogleAuthState(): GoogleAuthState {
  const explicitFlag = publicEnv.googleAuthFlag;
  const envHint = Boolean(env.googleClientId) && Boolean(env.googleClientSecret);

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
