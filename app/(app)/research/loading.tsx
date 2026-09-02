export default function ResearchLoading() {
  return (
    <div className="space-y-8">
      <div className="space-y-4">
        <div className="h-7 w-28 rounded-full bg-primary/10" />
        <div className="h-14 w-full max-w-2xl rounded-[24px] bg-surface-strong" />
        <div className="h-6 w-full max-w-3xl rounded-[18px] bg-surface-strong" />
      </div>

      <div className="flex justify-end">
        <div className="h-11 w-36 rounded-full bg-surface-strong" />
      </div>

      <ul className="space-y-3">
        {[0, 1, 2].map((index) => (
          <li
            key={index}
            className="h-[132px] animate-pulse rounded-[24px] border border-border bg-surface"
          />
        ))}
      </ul>
    </div>
  );
}
