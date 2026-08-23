import { redirect } from "next/navigation";

// The dashboard is the front door. Signed-out visitors get the same shell with
// empty data and a sign-in prompt on any action, so there is no separate
// landing page to serve here — the product explains itself at /about.
//
// Deliberately outside the (app) route group: putting it there would run the
// whole app shell, sidebar queries included, only to throw the render away.
export default function RootPage() {
  redirect("/dashboard");
}
