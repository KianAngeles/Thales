import { displayNameOrEmail } from "@/src/features/settings/domain/display-name";
import { getCurrentUserState } from "@/src/server/auth/session";

export async function ProtectedUserBadge() {
  const currentUser = await getCurrentUserState();
  const email = currentUser?.appUser?.email ?? currentUser?.authUser.email;

  if (!email) {
    return (
      <div className="hidden rounded-full border border-border bg-surface px-4 py-2 text-sm text-muted sm:block">
        Study workspace
      </div>
    );
  }

  return (
    <div className="hidden rounded-full border border-border bg-surface px-4 py-2 text-sm text-muted sm:block">
      {displayNameOrEmail(currentUser?.appUser?.displayName, email)}
    </div>
  );
}
