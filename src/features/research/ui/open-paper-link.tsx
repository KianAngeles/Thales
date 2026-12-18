/** "Open paper": the paper's own page, in a new tab. */
export function OpenPaperLink({ url, title }: { url: string; title: string }) {
  return (
    <a href={url} target="_blank" rel="noopener noreferrer" aria-label={"Open paper: " + title + " (opens in a new tab)"}
      className="inline-flex min-h-11 items-center text-meta font-medium text-foreground underline decoration-border-stronger underline-offset-4 hover:decoration-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">Open paper</a>
  );
}
