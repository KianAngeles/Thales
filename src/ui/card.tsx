import type { HTMLAttributes } from "react";

type CardTone = "raised" | "quiet";

type CardProps = HTMLAttributes<HTMLDivElement> & {
  /**
   * `raised` is `.surface-card`: a big radius, a blurred 88% surface, and the
   * page-level shadow. It is the panel every list and dashboard screen uses.
   *
   * `quiet` is the flatter panel the document workspace is built from — a
   * hairline border on a translucent surface, no blur, no shadow. A screen
   * that stacks a dozen panels inside a tabbed workspace cannot give each of
   * them the weight of a `raised` card without the page reading as a pile.
   */
  tone?: CardTone;
};

const toneClassNames: Record<CardTone, string> = {
  raised: "surface-card rounded-[28px] p-6",
  quiet: "rounded-2xl border border-border bg-surface/70 p-[18px]",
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
      className={["text-2xl text-foreground", className].filter(Boolean).join(" ")}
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
      className={["text-sm leading-7 text-muted", className]
        .filter(Boolean)
        .join(" ")}
      {...props}
    />
  );
}
