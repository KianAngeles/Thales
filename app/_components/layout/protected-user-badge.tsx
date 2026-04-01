import { getOptionalUser } from "@/app/_lib/auth/session";

export async function ProtectedUserBadge() {
  const user = await getOptionalUser();

  if (!user?.email) {
    return (
      <div className="hidden rounded-full border border-border bg-surface px-4 py-2 text-sm text-muted sm:block">
        Study workspace
      </div>
    );
  }

  return (
    <div className="hidden rounded-full border border-border bg-surface px-4 py-2 text-sm text-muted sm:block">
      {user.email}
    </div>
  );
}
