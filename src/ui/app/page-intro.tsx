import type { ReactNode } from "react";

type PageIntroProps = {
  eyebrow: string;
  title: string;
  description: string;
  /** Sits opposite the heading — the primary action for the page it opens. */
  actions?: ReactNode;
};

export function PageIntro({
  eyebrow,
  title,
  description,
  actions,
}: PageIntroProps) {
  // Graphite has no eyebrow pill over a slogan heading. The eyebrow is kept
  // as a quiet label above the title so callers do not change in this pass;
  // the title takes the page-title size rather than a hero size.
  return (
    <div className="space-y-2">
      <p className="text-meta font-medium text-faint">{eyebrow}</p>
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div className="max-w-4xl space-y-1.5">
          <h1 className="text-wrap-balance text-title font-semibold text-foreground">
            {title}
          </h1>
          <p className="max-w-3xl text-ui leading-6 text-muted">{description}</p>
        </div>
        {actions ? (
          <div className="flex flex-wrap items-center gap-2">{actions}</div>
        ) : null}
      </div>
    </div>
  );
}
