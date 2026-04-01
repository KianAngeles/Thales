export default function ProtectedAppLoading() {
  return (
    <div className="space-y-8">
      <div className="space-y-4">
        <div className="h-7 w-28 rounded-full bg-primary/10" />
        <div className="h-14 w-full max-w-2xl rounded-[24px] bg-surface-strong" />
        <div className="h-6 w-full max-w-3xl rounded-[18px] bg-surface-strong" />
      </div>

      <section className="grid gap-4 md:grid-cols-3">
        {[0, 1, 2].map((index) => (
          <div
            key={index}
            className="h-[158px] animate-pulse rounded-[28px] border border-border bg-surface"
          />
        ))}
      </section>

      <section className="grid gap-6 xl:grid-cols-[1.15fr_0.85fr]">
        {[0, 1].map((index) => (
          <div
            key={index}
            className="surface-card h-[300px] animate-pulse rounded-[28px] bg-surface p-6"
          />
        ))}
      </section>
    </div>
  );
}
