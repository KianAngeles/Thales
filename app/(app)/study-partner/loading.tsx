export default function StudyPartnerLoading() {
  return (
    <div className="-mx-6 -my-8 flex h-screen flex-col lg:-mx-8">
      <section className="study-partner-shell flex min-h-0 flex-1 flex-col px-4 py-4 lg:px-6 lg:py-6">
        <div className="study-partner-stage flex min-h-0 flex-1 flex-col overflow-hidden rounded-[38px] shadow-[var(--shadow)] backdrop-blur-2xl">
          {/* Mirrors StudyContextHeader, so the context strip does not appear
              to drop in after the rest of the surface has settled. */}
          <div className="flex items-center gap-4 border-b border-border/50 px-4 py-3 lg:px-8 lg:py-4">
            <div className="flex items-center gap-2.5">
              <div className="size-7 shrink-0 rounded-full bg-primary/15" />
              <div className="h-3.5 w-14 rounded-full bg-surface-strong" />
            </div>
            <div className="hidden h-7 w-px bg-border sm:block" />
            <div className="h-3 w-56 max-w-[45%] rounded-full bg-surface-strong" />
          </div>

          <div className="flex min-h-0 flex-1 flex-col items-center justify-center px-4 pb-8 pt-8 lg:px-8">
            <div className="w-full max-w-2xl">
              <div className="flex flex-col items-center">
                <div className="h-10 w-full max-w-md rounded-[18px] bg-surface-strong" />
                <div className="mt-4 h-3.5 w-64 max-w-full rounded-full bg-surface-strong" />
              </div>

              <div className="mt-8 flex h-[52px] w-full items-center gap-2 rounded-[28px] border border-border/60 bg-surface/85 py-1.5 pl-1.5 pr-2 shadow-[0_18px_50px_rgba(0,0,0,0.14)] backdrop-blur-2xl">
                <div className="size-9 shrink-0 rounded-full bg-background/70" />
                <div className="h-4 flex-1 rounded-full bg-background/70" />
                <div className="size-9 shrink-0 rounded-full bg-primary/20" />
              </div>

              <div className="mt-8 grid gap-x-6 gap-y-5 border-t border-border/50 pt-6 sm:grid-cols-3">
                {[0, 1, 2].map((column) => (
                  <div key={column}>
                    <div className="mx-2 h-3 w-20 rounded-full bg-surface-strong" />
                    <div className="mt-3 grid gap-2.5">
                      <div className="mx-2 h-3.5 rounded-full bg-surface-strong" />
                      <div className="mx-2 h-3.5 w-4/5 rounded-full bg-surface-strong" />
                      <div className="mx-2 h-3.5 w-3/5 rounded-full bg-surface-strong" />
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>
      </section>
    </div>
  );
}
