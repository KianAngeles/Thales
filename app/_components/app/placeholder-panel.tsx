import type { ReactNode } from "react";
import { Card, CardDescription, CardTitle } from "@/app/_components/ui/card";

type PlaceholderPanelProps = {
  title: string;
  description: string;
  meta?: string;
  children?: ReactNode;
};

export function PlaceholderPanel({
  title,
  description,
  meta,
  children,
}: PlaceholderPanelProps) {
  return (
    <Card className="h-full">
      {meta ? (
        <p className="text-xs font-semibold uppercase tracking-[0.18em] text-muted">
          {meta}
        </p>
      ) : null}
      <CardTitle className="mt-3 text-2xl">{title}</CardTitle>
      <CardDescription className="mt-3 text-base">{description}</CardDescription>
      {children ? <div className="mt-6">{children}</div> : null}
    </Card>
  );
}
