import { notFound } from "next/navigation";

/**
 * Catches every address no route matches, so the 404 renders inside the app
 * shell (app/(app)/not-found.tsx) with the sidebar beside it, rather than as
 * a bare page under the root layout. Real routes always outrank a catch-all.
 */
export default function MissingPage() {
  notFound();
}
