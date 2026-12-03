import { Skeleton } from "@/src/ui/skeleton";

// The source detail route while its PDF and card are fetched. Matches the
// two-column shape so the page does not jump when it arrives.
export default function LoadingSource() {
  return (
    <div className="space-y-8">
      <div className="space-y-3">
        <Skeleton className="h-4 w-40" />
        <Skeleton className="h-8 w-2/3" />
        <Skeleton className="h-4 w-1/3" />
      </div>

      <div className="grid grid-cols-[minmax(0,1fr)] gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,26rem)]">
        <Skeleton className="h-[60vh] w-full rounded-panel" />
        <div className="space-y-6">
          <Skeleton className="h-40 w-full rounded-panel" />
          <Skeleton className="h-52 w-full rounded-panel" />
        </div>
      </div>
    </div>
  );
}
