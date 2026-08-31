import { Skeleton } from "@/src/ui/skeleton";

// The placeholder for a shelf of cards — quizzes or decks. Mirrors the real
// card's anatomy (eyebrow, status pill, title, two lines of body, a progress
// bar, a meta strip, an action row) so the swap when data lands is a change of
// content rather than a change of layout.

function CardSkeleton() {
  return (
    <div className="overflow-hidden rounded-[28px] border border-border bg-surface">
      <div className="flex items-center justify-between px-6 pt-5">
        <Skeleton className="h-3 w-20" />
        <Skeleton className="h-5 w-16 rounded-full" />
      </div>
      <div className="grid gap-2.5 px-6 pt-4">
        <Skeleton className="h-5 w-4/5" />
        <Skeleton className="h-3 w-full" />
        <Skeleton className="h-3 w-2/3" />
      </div>
      <div className="px-6 pt-5">
        <Skeleton className="h-1.5 w-full rounded-full" />
      </div>
      <div className="mt-5 flex gap-3 border-t border-border px-6 py-3">
        <Skeleton className="h-2.5 w-24" />
        <Skeleton className="h-2.5 w-14" />
      </div>
      <div className="flex gap-2 border-t border-border px-6 py-4">
        <Skeleton className="h-10 flex-1 rounded-full" />
        <Skeleton className="size-10 rounded-full" />
      </div>
    </div>
  );
}

export function LibraryLoading({ label }: { label: string }) {
  return (
    <div className="space-y-8" aria-busy="true">
      <div className="space-y-5">
        <Skeleton className="h-6 w-24 rounded-full" />
        <Skeleton className="h-11 w-2/3 max-w-xl" />
        <Skeleton className="h-4 w-full max-w-2xl" />
      </div>

      <Skeleton className="h-[86px] w-full rounded-[24px]" />

      <div className="grid gap-5 md:grid-cols-2 xl:grid-cols-3">
        {Array.from({ length: 6 }, (_, index) => (
          <CardSkeleton key={index} />
        ))}
      </div>

      {/* Announced rather than drawn: the shimmer above is decorative, so the
          only thing a screen reader should hear is what is being waited on. */}
      <p role="status" className="sr-only">
        {label}
      </p>
    </div>
  );
}
