/** The PDFs "Download my data" leaves out. A long list scrolls inside itself. */
export function OwnPdfs({ pdfs }: { pdfs: { id: string; title: string }[] }) {
  if (pdfs.length === 0) return null;

  return (
    <section className="mt-6">
      <h2 id="own-pdfs" className="text-ui font-semibold text-foreground">
        Your PDFs
      </h2>
      <ul
        aria-labelledby="own-pdfs"
        className="thin-scrollbar mt-2 max-h-60 divide-y divide-border overflow-y-auto overscroll-contain rounded-panel border border-border"
      >
        {pdfs.map(({ id, title }) => (
          <li key={id}>
            <a
              href={`/api/uploads/documents/${id}/file`}
              target="_blank"
              rel="noopener noreferrer"
              aria-describedby="own-pdfs-new-tab"
              className="flex min-h-11 items-center px-3.5 py-2.5 text-ui text-foreground hover:bg-surface-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
            >
              <span className="min-w-0 [overflow-wrap:anywhere]">{title}</span>
            </a>
          </li>
        ))}
      </ul>
      <span id="own-pdfs-new-tab" hidden>
        Opens in a new tab
      </span>
    </section>
  );
}
