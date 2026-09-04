// The shape of the workspace, held while the project loads: the back link, the
// header block, the tab strip, and one panel. Matching the real layout is the
// point — a spinner in the middle of the page would move everything once the
// content arrived.
export default function ResearchProjectLoading() {
  return (
    <div className="space-y-8">
      <div className="space-y-5">
        <div className="h-5 w-24 rounded-full bg-surface-strong" />

        <div className="space-y-4">
          <div className="h-6 w-20 rounded-full bg-primary/10" />
          <div className="h-10 w-full max-w-2xl rounded-[20px] bg-surface-strong" />
          <div className="h-6 w-full max-w-md rounded-[16px] bg-surface-strong" />
          <div className="h-4 w-full max-w-lg rounded-full bg-surface-strong" />
        </div>
      </div>

      <div className="flex gap-1 border-b border-border">
        {[0, 1, 2, 3, 4, 5].map((index) => (
          <div key={index} className="px-3.5 py-3">
            <div className="h-4 w-16 rounded-full bg-surface-strong" />
          </div>
        ))}
      </div>

      <div className="h-[196px] animate-pulse rounded-[24px] border border-dashed border-border bg-background/70" />
    </div>
  );
}
