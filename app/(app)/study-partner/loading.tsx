export default function StudyPartnerLoading() {
  return (
    // Below lg the sidebar is a 61px bar above <main> (8px padding, a 44px
    // button, a 1px rule), so a full-screen column would push the composer
    // off the bottom of a phone.
    <div className="-mx-6 -mt-8 -mb-24 flex h-[calc(100dvh-61px)] flex-col lg:-mx-8 lg:-mb-8 lg:h-screen">
      <section className="study-partner-shell flex min-h-0 flex-1 flex-col">
        {/* Mirrors StudyContextHeader, so the top bar does not appear to
            drop in after the rest of the surface has settled. */}
        <div className="flex h-14 shrink-0 items-center gap-3 border-b border-border px-4 lg:px-6">
          <div className="h-3.5 w-40 flex-1 rounded-row bg-surface-2" />
          <div className="h-[26px] w-48 max-w-[40%] rounded-full border border-border-strong" />
          <div className="h-[30px] w-32 rounded-control border border-border-strong" />
        </div>

        <div className="flex min-h-0 flex-1 flex-col items-center justify-center px-4 py-8 lg:px-6">
          <div className="w-full max-w-[700px]">
            <div className="flex flex-col items-center">
              <div className="h-5 w-64 max-w-full rounded-row bg-surface-2" />
              <div className="mt-3 h-3 w-80 max-w-full rounded-row bg-surface-2" />
            </div>

            <div className="mt-6 flex h-[98px] w-full flex-col justify-between rounded-card border border-border-stronger bg-surface py-2.5 pl-3.5 pr-2.5">
              <div className="h-3.5 w-1/3 rounded-row bg-surface-2" />
              <div className="flex items-center justify-between">
                <div className="size-[30px] rounded-control border border-border-strong" />
                <div className="size-8 rounded-control bg-active" />
              </div>
            </div>

            <div className="mt-8 grid gap-x-6 gap-y-5 border-t border-border pt-6 sm:grid-cols-3">
              {[0, 1, 2].map((column) => (
                <div key={column}>
                  <div className="mx-2 h-2.5 w-16 rounded-row bg-surface-2" />
                  <div className="mt-3 grid gap-2.5">
                    <div className="mx-2 h-3 rounded-row bg-surface-2" />
                    <div className="mx-2 h-3 w-4/5 rounded-row bg-surface-2" />
                    <div className="mx-2 h-3 w-3/5 rounded-row bg-surface-2" />
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      </section>
    </div>
  );
}
