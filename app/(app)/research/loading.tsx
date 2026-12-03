// The landing's shape: title, composer, and the project list below it.
export default function ResearchLoading() {
  return (
    <div className="mx-auto w-full max-w-[720px] space-y-8 pt-10">
      <div className="h-6 w-28 rounded-row bg-surface-2" />
      <div className="h-[110px] rounded-card border border-border-stronger bg-surface" />
      <ul className="divide-y divide-border rounded-panel border border-border">
        {[0, 1, 2].map((index) => (
          <li key={index} className="flex items-center gap-4 px-4 py-3.5">
            <div className="h-3.5 flex-1 rounded-row bg-surface-2" />
            <div className="h-3 w-24 rounded-row bg-surface-2" />
          </li>
        ))}
      </ul>
    </div>
  );
}
