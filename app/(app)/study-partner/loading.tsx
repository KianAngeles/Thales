export default function StudyPartnerLoading() {
  return (
    <div className="-mx-6 -my-8 flex h-screen flex-col lg:-mx-8">
      <section className="study-partner-shell flex min-h-0 flex-1 flex-col px-4 py-4 lg:px-6 lg:py-6">
        <div className="study-partner-stage flex min-h-0 flex-1 flex-col overflow-hidden rounded-[38px] shadow-[var(--shadow)] backdrop-blur-2xl">
          <div className="flex min-h-0 flex-1 flex-col items-center justify-center px-4 pb-10 pt-6 lg:px-8">
            <div className="h-3 w-16 rounded-full bg-primary/10" />
            <div className="mt-4 h-10 w-full max-w-md rounded-[18px] bg-surface-strong" />

            <div className="mt-8 flex h-[52px] w-full max-w-xl items-center gap-2 rounded-full border border-border/60 bg-surface/85 py-1.5 pl-1.5 pr-2 shadow-[0_18px_50px_rgba(0,0,0,0.14)] backdrop-blur-2xl">
              <div className="size-8 shrink-0 rounded-full bg-background/70" />
              <div className="h-4 flex-1 rounded-full bg-background/70" />
              <div className="size-9 shrink-0 rounded-full bg-primary/20" />
            </div>

            <div className="mt-2 flex w-full max-w-xl flex-col items-stretch gap-1.5">
              <div className="h-4 w-40 rounded-full bg-surface-strong" />
              <div className="h-4 w-32 rounded-full bg-surface-strong" />
              <div className="h-4 w-36 rounded-full bg-surface-strong" />
            </div>
          </div>
        </div>
      </section>
    </div>
  );
}