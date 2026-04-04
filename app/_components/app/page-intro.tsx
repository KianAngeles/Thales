import { Badge } from "@/app/_components/ui/badge";

type PageIntroProps = {
  eyebrow: string;
  title: string;
  description: string;
};

export function PageIntro({ eyebrow, title, description }: PageIntroProps) {
  return (
    <div className="space-y-5">
      <div className="flex items-center gap-3">
        <Badge tone="primary">{eyebrow}</Badge>
        <span className="h-px w-16 bg-border" />
      </div>
      <div className="max-w-4xl space-y-4">
        <h1 className="text-wrap-balance text-4xl leading-tight sm:text-5xl">
          {title}
        </h1>
        <p className="max-w-3xl text-base leading-8 text-muted sm:text-lg">
          {description}
        </p>
      </div>
    </div>
  );
}
