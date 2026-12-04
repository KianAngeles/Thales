// The shape of the workspace, held while the project loads: the project
// column, the chat column and its composer. Matching the real layout is the
// point — a spinner in the middle of the page would move everything once the
// content arrived.
export default function ResearchProjectLoading() {
  return (
    <div className="min-w-0 lg:-mx-8 lg:-my-8 lg:grid lg:min-h-dvh lg:grid-cols-[15rem_minmax(0,1fr)]">
      <div className="hidden space-y-5 border-r border-border px-3 py-4 lg:block">
        <div className="h-3 w-20 rounded-row bg-surface-2" />
        <div className="space-y-2">
          <div className="h-4 w-full rounded-row bg-surface-2" />
          <div className="h-3 w-2/3 rounded-row bg-surface-2" />
        </div>
        <div className="space-y-1.5">
          {[0, 1, 2, 3, 4, 5].map((index) => (
            <div key={index} className="h-[30px] rounded-row bg-surface-2/60" />
          ))}
        </div>
      </div>
      <div className="flex min-w-0 flex-col">
        <div className="flex h-[52px] items-center gap-3 border-b border-border lg:px-5">
          <div className="h-3.5 w-48 rounded-row bg-surface-2" />
        </div>
        <div className="mx-auto w-full max-w-[620px] flex-1 space-y-4 py-6">
          <div className="ml-auto h-10 w-2/3 rounded-card bg-surface-2" />
          <div className="h-3 w-full rounded-row bg-surface-2" />
          <div className="h-3 w-5/6 rounded-row bg-surface-2" />
        </div>
        <div className="mx-auto mb-5 h-[98px] w-full max-w-[620px] rounded-card border border-border-stronger bg-surface" />
      </div>
    </div>
  );
}
