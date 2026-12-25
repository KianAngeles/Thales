import type { Invite } from "@/src/features/settings/server/invites";
import { InviteRows } from "@/src/features/settings/ui/invite-rows";
import { SettingsSection } from "@/src/features/settings/ui/settings-primitives";

// Drawn for the owner only: settings-content.tsx leaves it out for everyone else.
export function InvitesSection({
  invites,
  inviteOnly,
}: {
  invites: Invite[];
  inviteOnly: boolean;
}) {
  return (
    <SettingsSection
      id="invites"
      title="Invited students"
      description="Students you invite sign in with the Google account that has that email. Thales doesn't send them an email, so let them know yourself."
      before={
        inviteOnly ? null : (
          <p className="text-ui text-foreground">Invite-only is off, so anyone can sign in.</p>
        )
      }
    >
      <InviteRows invites={invites} />
    </SettingsSection>
  );
}
