import { Skeleton } from "@/src/ui/skeleton";

// The generic placeholder for a page in the app shell: a plain title, a strip
// of figures and two panels, the shape most pages open with.
export default function ProtectedAppLoading() {
  return (
    <div className="mx-auto w-full max-w-[1200px] space-y-5" aria-busy="true">
      <span className="sr-only" role="status">Loading…</span>
      <Skeleton className="h-6 w-32 rounded-row" />
      <div className="grid gap-px overflow-hidden rounded-panel border border-border bg-border sm:grid-cols-3">
        {[0, 1, 2].map((index) => (
          <div key={index} className="space-y-2 bg-background px-[18px] py-4">
            <Skeleton className="h-3 w-24 rounded-row" />
            <Skeleton className="h-6 w-16 rounded-row" />
          </div>
        ))}
      </div>
      <div className="grid gap-4 xl:grid-cols-2">
        {[0, 1].map((index) => (
          <div key={index} className="h-[300px] rounded-panel border border-border p-[18px]">
            <Skeleton className="h-3 w-28 rounded-row" />
          </div>
        ))}
      </div>
    </div>
  );
}
