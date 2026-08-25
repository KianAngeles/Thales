import { SettingsContent } from "@/app/_components/settings/settings-content";
import { SettingsDialog } from "@/app/_components/settings/settings-dialog";

// Intercepts /settings when it is reached by a client-side navigation from
// inside the app shell, so the page underneath stays put behind the overlay.
// A pasted link or a refresh misses this and renders app/(app)/settings/page.tsx.
//
// `(.)` is right despite the two levels of folders: @modal is a slot and
// (app) is a route group, so neither is a route segment — settings sits at
// the same segment level as this file.
export default function InterceptedSettingsPage() {
  return (
    <SettingsDialog>
      <SettingsContent variant="dialog" />
    </SettingsDialog>
  );
}
