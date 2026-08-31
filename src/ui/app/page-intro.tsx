import type { ReactNode } from "react";
import { Badge } from "@/src/ui/badge";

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
  return (
    <div className="space-y-5">
      <div className="flex items-center gap-3">
        <Badge tone="primary">{eyebrow}</Badge>
        <span className="h-px w-16 bg-border" />
      </div>
      <div className="flex flex-wrap items-end justify-between gap-6">
        <div className="max-w-4xl space-y-4">
          <h1 className="text-wrap-balance text-4xl leading-tight sm:text-5xl">
            {title}
          </h1>
          <p className="max-w-3xl text-base leading-8 text-muted sm:text-lg">
            {description}
          </p>
        </div>
        {actions ? (
          <div className="flex flex-wrap items-center gap-3">{actions}</div>
        ) : null}
      </div>
    </div>
  );
}
