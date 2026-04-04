export default function StudyPartnerLoading() {
  return (
    <div className="-mx-6 -my-8 lg:-mx-8">
      <section className="study-partner-shell px-4 py-4 lg:px-6 lg:py-6">
        <div className="grid min-h-[calc(100vh-10rem)] gap-4 xl:grid-cols-[320px_minmax(0,1fr)]">
          <aside className="study-partner-rail flex min-h-[calc(100vh-10rem)] flex-col overflow-hidden rounded-[34px] border border-border/60 p-4 shadow-[var(--shadow)] backdrop-blur-2xl lg:p-5">
            <div className="flex flex-wrap items-start justify-between gap-3 border-b border-border/50 pb-4">
              <div className="space-y-3">
                <div className="h-3 w-28 rounded-full bg-primary/10" />
                <div className="h-10 w-44 rounded-[18px] bg-surface-strong" />
                <div className="h-5 w-60 rounded-[18px] bg-surface-strong" />
              </div>
              <div className="h-11 w-28 rounded-full bg-surface-strong" />
            </div>

            <div className="mt-4 rounded-[28px] border border-border/60 bg-background/55 px-4 py-4">
              <div className="h-3 w-16 rounded-full bg-primary/10" />
              <div className="mt-3 flex gap-2">
                <div className="h-7 w-36 rounded-full bg-surface-strong" />
                <div className="h-7 w-44 rounded-full bg-surface-strong" />
              </div>
              <div className="mt-3 h-5 w-full rounded-[18px] bg-surface-strong" />
            </div>

            <div className="mt-4 grid flex-1 gap-2">
              {[0, 1, 2, 3].map((index) => (
                <div
                  key={index}
                  className="rounded-[26px] border border-border/60 bg-background/58 px-4 py-4"
                >
                  <div className="flex items-start gap-3">
                    <div className="mt-1 h-2.5 w-2.5 rounded-full bg-primary/20" />
                    <div className="flex-1 space-y-3">
                      <div className="flex items-start justify-between gap-3">
                        <div className="h-4 w-32 rounded-full bg-surface-strong" />
                        <div className="h-3 w-20 rounded-full bg-surface-strong" />
                      </div>
                      <div className="h-3 w-24 rounded-full bg-surface-strong" />
                      <div className="h-4 w-full rounded-full bg-surface-strong" />
                    </div>
                  </div>
                </div>
              ))}
            </div>
          </aside>

          <div className="study-partner-stage flex min-h-[calc(100vh-10rem)] flex-col overflow-hidden rounded-[38px] border border-border/60 shadow-[var(--shadow)] backdrop-blur-2xl">
            <header className="border-b border-border/50 px-5 py-5 lg:px-8 lg:py-6">
              <div className="flex flex-wrap items-start justify-between gap-4">
                <div className="space-y-4">
                  <div className="h-3 w-36 rounded-full bg-primary/10" />
                  <div className="h-12 w-full max-w-2xl rounded-[22px] bg-surface-strong" />
                  <div className="h-5 w-full max-w-3xl rounded-[18px] bg-surface-strong" />
                </div>
                <div className="flex gap-2">
                  <div className="h-7 w-40 rounded-full bg-surface-strong" />
                  <div className="h-7 w-32 rounded-full bg-surface-strong" />
                </div>
              </div>
            </header>

            <div className="flex min-h-0 flex-1 flex-col px-4 pb-4 pt-4 lg:px-8 lg:pb-8 lg:pt-6">
              <div className="flex min-h-0 flex-1 flex-col items-center justify-center">
                <div className="h-3 w-24 rounded-full bg-primary/10" />
                <div className="mt-8 h-12 w-full max-w-xl rounded-[22px] bg-surface-strong" />
                <div className="mt-4 h-5 w-full max-w-2xl rounded-[18px] bg-surface-strong" />
              </div>

              <div className="mt-5 rounded-[32px] border border-border/60 bg-surface/78 p-4 shadow-[0_20px_60px_rgba(0,0,0,0.16)] backdrop-blur-2xl lg:mt-6 lg:p-5">
                <div className="flex flex-wrap items-start justify-between gap-4">
                  <div className="space-y-3">
                    <div className="h-3 w-36 rounded-full bg-primary/10" />
                    <div className="h-5 w-72 rounded-[18px] bg-surface-strong" />
                  </div>
                  <div className="h-12 w-60 rounded-full bg-background/80" />
                </div>
                <div className="mt-4 h-[132px] rounded-[28px] bg-background/78" />
                <div className="mt-4 flex items-center justify-between gap-3">
                  <div className="h-3 w-72 rounded-full bg-surface-strong" />
                  <div className="h-12 w-36 rounded-full bg-primary/20" />
                </div>
              </div>
            </div>
          </div>
        </div>
      </section>
    </div>
  );
}
