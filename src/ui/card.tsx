import type { HTMLAttributes } from "react";

type CardTone = "raised" | "quiet";

type CardProps = HTMLAttributes<HTMLDivElement> & {
  /**
   * `raised` is `.surface-card`: a 12px card, a hairline border on the page
   * ground. It is the panel every list and dashboard screen uses.
   *
   * `quiet` is the tighter panel the document workspace is built from — 10px,
   * a hairline border on the raised surface. A screen that stacks a dozen
   * panels inside a tabbed workspace needs them lighter than a full card.
   */
  tone?: CardTone;
};

const toneClassNames: Record<CardTone, string> = {
  raised: "surface-card rounded-card p-6",
  quiet: "rounded-panel border border-border bg-surface p-[18px]",
};

export function Card({ className, tone = "raised", ...props }: CardProps) {
  return (
    <div
      className={[toneClassNames[tone], className].filter(Boolean).join(" ")}
      {...props}
    />
  );
}

export function CardTitle({
  className,
  ...props
}: HTMLAttributes<HTMLHeadingElement>) {
  return (
    <h3
      className={["text-title font-semibold text-foreground", className].filter(Boolean).join(" ")}
      {...props}
    />
  );
}

export function CardDescription({
  className,
  ...props
}: HTMLAttributes<HTMLParagraphElement>) {
  return (
    <p
      className={["text-ui leading-6 text-muted", className]
        .filter(Boolean)
        .join(" ")}
      {...props}
    />
  );
}
