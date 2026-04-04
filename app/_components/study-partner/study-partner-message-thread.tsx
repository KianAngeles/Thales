import { Badge } from "@/app/_components/ui/badge";

const dateFormatter = new Intl.DateTimeFormat("en-US", {
  dateStyle: "medium",
  timeStyle: "short",
});

type StudyPartnerMessageThreadProps = {
  modeLabel: string;
  modeTone?: "primary" | "success" | "neutral";
  attachedDocumentTitle?: string | null;
  emptyTitle: string;
  emptyDescription: string;
  variant?: "default" | "immersive";
  messages: Array<{
    id: string;
    role: "USER" | "ASSISTANT";
    content: string;
    createdAt: Date | string;
  }>;
};

function formatTimestamp(value: Date | string) {
  return dateFormatter.format(typeof value === "string" ? new Date(value) : value);
}

export function StudyPartnerMessageThread({
  modeLabel,
  modeTone = "primary",
  attachedDocumentTitle,
  emptyTitle,
  emptyDescription,
  variant = "default",
  messages,
}: StudyPartnerMessageThreadProps) {
  if (variant === "immersive") {
    return (
      <div className="study-partner-scrollbar flex h-full min-h-0 flex-col overflow-y-auto">
        {messages.length === 0 ? (
          <div className="flex flex-1 flex-col items-center justify-center px-6 py-10 text-center">
            <div className="flex flex-wrap items-center justify-center gap-2">
              <Badge tone={modeTone}>{modeLabel}</Badge>
              {attachedDocumentTitle ? (
                <Badge tone="success">{attachedDocumentTitle}</Badge>
              ) : null}
            </div>
            <p className="mt-10 text-xs font-semibold uppercase tracking-[0.22em] text-muted">
              Study Partner
            </p>
            <h2 className="mt-5 max-w-3xl font-serif text-4xl leading-tight text-foreground lg:text-5xl">
              {emptyTitle}
            </h2>
            <p className="mt-5 max-w-2xl text-sm leading-8 text-muted lg:text-base">
              {emptyDescription}
            </p>
          </div>
        ) : (
          <div className="mx-auto flex w-full max-w-3xl flex-col gap-6 px-1 pb-4 pt-2">
            {messages.map((message) => {
              const assistant = message.role === "ASSISTANT";

              return (
                <article
                  key={message.id}
                  className={[
                    "rounded-[30px] px-5 py-5 shadow-[0_12px_40px_rgba(0,0,0,0.12)] backdrop-blur-xl lg:px-6",
                    assistant
                      ? "border border-border/60 bg-surface/75"
                      : "ml-auto w-full max-w-[88%] border border-primary/20 bg-primary/12",
                  ].join(" ")}
                >
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <p
                      className={[
                        "text-[11px] font-semibold uppercase tracking-[0.2em]",
                        assistant ? "text-primary" : "text-muted",
                      ].join(" ")}
                    >
                      {assistant ? "Study Partner" : "You"}
                    </p>
                    <p className="text-[11px] uppercase tracking-[0.16em] text-muted">
                      {formatTimestamp(message.createdAt)}
                    </p>
                  </div>
                  <div className="mt-4 whitespace-pre-wrap text-sm leading-8 text-foreground lg:text-[15px]">
                    {message.content}
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </div>
    );
  }

  return (
    <div className="grid gap-4">
      <div className="flex flex-wrap items-center gap-2">
        <Badge tone={modeTone}>{modeLabel}</Badge>
        {attachedDocumentTitle ? (
          <Badge tone="success">{attachedDocumentTitle}</Badge>
        ) : null}
      </div>

      {messages.length === 0 ? (
        <div className="rounded-[24px] border border-dashed border-border bg-background/70 px-5 py-6">
          <p className="text-lg font-semibold text-foreground">{emptyTitle}</p>
          <p className="mt-3 text-sm leading-7 text-muted">{emptyDescription}</p>
        </div>
      ) : (
        <div className="grid gap-3">
          {messages.map((message) => {
            const assistant = message.role === "ASSISTANT";

            return (
              <div
                key={message.id}
                className={[
                  "rounded-[24px] border px-5 py-4",
                  assistant
                    ? "border-primary/15 bg-primary/10"
                    : "border-border bg-background/70",
                ].join(" ")}
              >
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <p
                    className={[
                      "text-xs font-semibold uppercase tracking-[0.18em]",
                      assistant ? "text-primary" : "text-muted",
                    ].join(" ")}
                  >
                    {assistant ? "Study Partner" : "You"}
                  </p>
                  <p className="text-xs uppercase tracking-[0.14em] text-muted">
                    {formatTimestamp(message.createdAt)}
                  </p>
                </div>
                <div className="mt-3 whitespace-pre-wrap text-sm leading-7 text-foreground">
                  {message.content}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
