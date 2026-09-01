import { Skeleton } from "@/src/ui/skeleton";

// The segment's own loading.tsx is shaped like the library list, which is what
// this route used to fall through to — a two-card list skeleton in front of a
// header, tab strip and split workspace. This one is shaped like the page it
// actually precedes.

export default function DocumentDetailLoading() {
  return (
    <div className="mx-auto max-w-[1400px] pb-8">
      <Skeleton className="h-4 w-32" />

      <div className="mt-5 flex flex-wrap items-end justify-between gap-8">
        <div className="min-w-0 flex-1">
          <Skeleton className="h-3 w-20" />
          <Skeleton className="mt-2.5 h-9 w-full max-w-md" />
          <Skeleton className="mt-3 h-4 w-full max-w-sm" />
        </div>
        <div className="flex gap-2">
          <Skeleton className="h-11 w-44 rounded-full" />
          <Skeleton className="h-11 w-28 rounded-full" />
        </div>
      </div>

      <div className="mt-6 flex gap-6 border-b border-border pb-3">
        {["overview", "summary", "flashcards", "quiz", "notes"].map((tab) => (
          <Skeleton key={tab} className="h-4 w-20" />
        ))}
      </div>

      <div className="mt-8 grid items-start gap-9 xl:grid-cols-[minmax(0,1fr)_348px]">
        <div className="space-y-10">
          <div>
            <Skeleton className="h-6 w-44" />
            <Skeleton className="mt-4 h-48 w-full rounded-2xl" />
          </div>
          <div>
            <Skeleton className="h-6 w-40" />
            <div className="mt-4 grid gap-4 md:grid-cols-3">
              {["summary", "flashcards", "quiz"].map((card) => (
                <Skeleton key={card} className="h-40 rounded-2xl" />
              ))}
            </div>
          </div>
        </div>

        <div className="grid gap-8 md:grid-cols-2 xl:grid-cols-1">
          <Skeleton className="h-52 rounded-2xl" />
          <Skeleton className="h-72 rounded-2xl" />
        </div>
      </div>
    </div>
  );
}
