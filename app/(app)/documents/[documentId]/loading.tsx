import { Skeleton } from "@/src/ui/skeleton";

// Shaped like the page it precedes: breadcrumb, title and actions, the four
// tabs, a reading column, and the progress and chat panel on the right.

export default function DocumentDetailLoading() {
  return (
    <div className="pb-8 xl:-my-8 xl:-mr-8 xl:flex xl:min-h-dvh">
      <div className="min-w-0 flex-1 xl:pt-[18px] xl:pr-7">
        <div className="flex flex-col gap-3 border-b border-border pb-3">
          <Skeleton className="h-3 w-32" />
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div className="min-w-0 flex-1">
              <Skeleton className="h-7 w-full max-w-sm" />
              <Skeleton className="mt-2 h-3 w-full max-w-xs" />
            </div>
            <div className="flex gap-2">
              <Skeleton className="size-8" />
              <Skeleton className="h-8 w-24" />
              <Skeleton className="h-8 w-28" />
            </div>
          </div>
          <div className="flex gap-6 pt-2">
            {["summary", "original", "flashcards", "quiz"].map((tab) => (
              <Skeleton key={tab} className="h-4 w-16" />
            ))}
          </div>
        </div>
        <div className="mx-auto flex w-full max-w-[640px] flex-col gap-3 py-6">
          <Skeleton className="h-3 w-64" />
          <Skeleton className="h-5 w-40" />
          <Skeleton className="h-24 w-full" />
          <Skeleton className="h-24 w-full" />
        </div>
      </div>
      <div className="flex flex-col gap-4 border-t border-border p-5 xl:w-[320px] xl:border-t-0 xl:border-l">
        <Skeleton className="h-3 w-24" />
        <Skeleton className="h-10 w-full" />
        <Skeleton className="h-64 w-full" />
      </div>
    </div>
  );
}
