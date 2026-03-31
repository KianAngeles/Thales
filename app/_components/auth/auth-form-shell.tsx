import Link from "next/link";
import { Badge } from "@/app/_components/ui/badge";
import { Button } from "@/app/_components/ui/button";
import { Card, CardDescription, CardTitle } from "@/app/_components/ui/card";
import { Input } from "@/app/_components/ui/input";

type AuthFormShellProps = {
  title: string;
  description: string;
  submitLabel: string;
  alternateHref: string;
  alternateLabel: string;
  alternateText: string;
};

export function AuthFormShell({
  title,
  description,
  submitLabel,
  alternateHref,
  alternateLabel,
  alternateText,
}: AuthFormShellProps) {
  return (
    <Card className="w-full max-w-xl rounded-[32px] p-8 sm:p-10">
      <Badge tone="primary">Phase 2-ready</Badge>
      <CardTitle className="mt-6 text-4xl">{title}</CardTitle>
      <CardDescription className="mt-3 max-w-lg text-base">
        {description}
      </CardDescription>

      <form className="mt-8 space-y-4">
        <label className="block space-y-2">
          <span className="text-sm font-semibold text-foreground">Email</span>
          <Input type="email" placeholder="name@university.edu" />
        </label>
        <label className="block space-y-2">
          <span className="text-sm font-semibold text-foreground">Password</span>
          <Input type="password" placeholder="Enter your password" />
        </label>
        <Button className="mt-2 w-full" size="lg" disabled>
          {submitLabel}
        </Button>
      </form>

      <div className="mt-5 rounded-2xl border border-primary/15 bg-primary/8 px-4 py-3 text-sm text-muted">
        Supabase Auth wiring is intentionally deferred to Phase 2. This screen is
        now ready for the real form actions and session handling.
      </div>

      <p className="mt-6 text-sm text-muted">
        {alternateText}{" "}
        <Link href={alternateHref} className="font-semibold text-primary">
          {alternateLabel}
        </Link>
      </p>
    </Card>
  );
}
