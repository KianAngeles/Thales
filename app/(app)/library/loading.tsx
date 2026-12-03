import { Skeleton } from "@/src/ui/skeleton";

// Library's placeholder: the title, the collection tabs and a grid of
// document cards, so the swap when data lands changes content, not layout.
export default function DocumentsLoading() {
  return (
    <div className="mx-auto w-full max-w-[1200px] space-y-5" aria-busy="true">
      <span className="sr-only" role="status">Loading your library…</span>
      <Skeleton className="h-6 w-28 rounded-row" />
      <div className="flex gap-2">
        {[0, 1, 2].map((index) => (
          <Skeleton key={index} className="h-[30px] w-24 rounded-control" />
        ))}
      </div>
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
        {Array.from({ length: 6 }, (_, index) => (
          <div key={index} className="space-y-3 rounded-card border border-border p-[18px]">
            <Skeleton className="h-24 w-full rounded-panel" />
            <Skeleton className="h-4 w-3/4 rounded-row" />
            <Skeleton className="h-3 w-1/2 rounded-row" />
          </div>
        ))}
      </div>
    </div>
  );
}
