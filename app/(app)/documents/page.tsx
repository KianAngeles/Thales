import Link from "next/link";
import { PageIntro } from "@/app/_components/app/page-intro";
import { PlaceholderPanel } from "@/app/_components/app/placeholder-panel";

export default function DocumentsPage() {
  return (
    <div className="space-y-8">
      <PageIntro
        eyebrow="Documents"
        title="Document management routes are scaffolded."
        description="This page establishes the structure for document listing, creation, and ownership-aware detail access before the actual CRUD phase begins."
      />

      <section className="grid gap-6 xl:grid-cols-[1.1fr_0.9fr]">
        <PlaceholderPanel
          meta="Collection"
          title="Document cards, filters, and empty states"
          description="The primary documents index now has a stable frame for upload actions, list rendering, and later PDF metadata."
        >
          <div className="rounded-[24px] border border-dashed border-border px-5 py-6 text-sm leading-7 text-muted">
            No saved documents yet. Phase 3 will connect this to the database and
            user ownership rules.
          </div>
        </PlaceholderPanel>

        <PlaceholderPanel
          meta="Route readiness"
          title="Detail pages already have a destination."
          description="The dynamic document route exists so later summary, flashcard, and quiz panels can attach to a stable path."
        >
          <Link
            href="/documents/sample-document"
            className="inline-flex h-11 items-center justify-center rounded-full border border-border bg-surface px-5 text-sm font-semibold text-foreground hover:bg-surface-strong"
          >
            Open the document detail shell
          </Link>
        </PlaceholderPanel>
      </section>
    </div>
  );
}
