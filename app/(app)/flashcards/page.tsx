import Link from "next/link";
import { FlashcardReviewSurface } from "@/app/_components/flashcards/flashcard-review-surface";
import { PageIntro } from "@/app/_components/app/page-intro";
import { EmptyState } from "@/app/_components/ui/empty-state";
import { Card, CardDescription, CardTitle } from "@/app/_components/ui/card";
import {
  getFlashcardNotice,
  listFlashcardSetsForCurrentUser,
} from "@/app/_lib/flashcards";

const dateFormatter = new Intl.DateTimeFormat("en-US", {
  dateStyle: "medium",
});

export default async function FlashcardsPage(props: {
  searchParams: Promise<{ notice?: string; set?: string }>;
}) {
  const searchParams = await props.searchParams;
  const flashcardSets = await listFlashcardSetsForCurrentUser();
  const notice = getFlashcardNotice(searchParams.notice);
  const activeSet =
    flashcardSets.find((set) => set.id === searchParams.set) ?? flashcardSets[0];

  return (
    <div className="space-y-8">
      <PageIntro
        eyebrow="Flashcards"
        title="A dedicated review surface for saved study cards."
        description="Flashcards now persist per document and reopen here for active recall without leaving the protected workspace."
      />

      {notice ? (
        <div
          className={[
            "rounded-[24px] border px-5 py-4 text-sm",
            notice.tone === "success"
              ? "border-success/15 bg-success/10 text-success"
              : "border-warning/15 bg-warning/10 text-warning",
          ].join(" ")}
        >
          {notice.message}
        </div>
      ) : null}

      {flashcardSets.length === 0 ? (
        <EmptyState
          title="No flashcards yet"
          description="Generate flashcards from a document to start a reusable review deck."
          action={
            <Link
              href="/documents"
              className="inline-flex h-11 items-center justify-center rounded-full border border-primary bg-primary px-5 text-sm font-semibold text-white hover:bg-primary-strong"
            >
              Go to documents
            </Link>
          }
        />
      ) : (
        <section className="grid gap-6 xl:grid-cols-[0.8fr_1.2fr]">
          <Card className="h-fit">
            <p className="text-xs font-semibold uppercase tracking-[0.18em] text-muted">
              Saved sets
            </p>
            <CardTitle className="mt-3 text-2xl">
              Review by document
            </CardTitle>
            <CardDescription className="mt-3 text-base">
              Each set stays attached to the source document that generated it.
            </CardDescription>

            <div className="mt-6 grid gap-3">
              {flashcardSets.map((set) => {
                const active = activeSet?.id === set.id;

                return (
                  <Link
                    key={set.id}
                    href={`/flashcards?set=${set.id}`}
                    className={[
                      "rounded-[24px] border px-5 py-5",
                      active
                        ? "border-primary/25 bg-primary/10"
                        : "border-border bg-background/70 hover:border-primary/20 hover:bg-surface-strong/70",
                    ].join(" ")}
                  >
                    <div className="flex items-start justify-between gap-3">
                      <div>
                        <p className="text-lg font-semibold text-foreground">
                          {set.document.title}
                        </p>
                        <p className="mt-2 text-sm leading-7 text-muted">
                          {set.cards.length} cards saved in this deck.
                        </p>
                      </div>
                      <span className="rounded-full border border-border bg-surface px-3 py-1 text-xs font-semibold uppercase tracking-[0.16em] text-muted">
                        {set.generationCount} runs
                      </span>
                    </div>
                    <div className="mt-4 flex flex-wrap gap-x-4 gap-y-2 text-xs uppercase tracking-[0.14em] text-muted">
                      <span>Updated {dateFormatter.format(set.updatedAt)}</span>
                      <span>Model {set.model}</span>
                    </div>
                  </Link>
                );
              })}
            </div>
          </Card>

          {activeSet ? (
            <Card>
              <p className="text-xs font-semibold uppercase tracking-[0.18em] text-muted">
                Review surface
              </p>
              <CardTitle className="mt-3 text-2xl">
                {activeSet.title}
              </CardTitle>
              <CardDescription className="mt-3 text-base">
                Active recall for{" "}
                <Link
                  href={`/documents/${activeSet.documentId}`}
                  className="font-semibold text-primary"
                >
                  {activeSet.document.title}
                </Link>
                .
              </CardDescription>

              <div className="mt-6">
                <FlashcardReviewSurface flashcardSet={activeSet} />
              </div>
            </Card>
          ) : null}
        </section>
      )}
    </div>
  );
}
