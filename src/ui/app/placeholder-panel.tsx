import type { ReactNode } from "react";
import { Card, CardDescription, CardTitle } from "@/src/ui/card";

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
        <p className="text-meta font-medium text-faint">
          {meta}
        </p>
      ) : null}
      <CardTitle className="mt-1.5">{title}</CardTitle>
      <CardDescription className="mt-1.5">{description}</CardDescription>
      {children ? <div className="mt-6">{children}</div> : null}
    </Card>
  );
}
