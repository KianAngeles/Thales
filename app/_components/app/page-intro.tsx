import { Badge } from "@/app/_components/ui/badge";

type PageIntroProps = {
  eyebrow: string;
  title: string;
  description: string;
};

export function PageIntro({ eyebrow, title, description }: PageIntroProps) {
  return (
    <div className="space-y-4">
      <Badge tone="primary">{eyebrow}</Badge>
      <div className="space-y-3">
        <h1 className="text-4xl sm:text-5xl">{title}</h1>
        <p className="max-w-3xl text-base leading-8 text-muted sm:text-lg">
          {description}
        </p>
      </div>
    </div>
  );
}
