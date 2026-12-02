import Link from "next/link";
import { Card, CardDescription, CardTitle } from "@/src/ui/card";

// Reached both when the project does not exist and when it belongs to someone
// else. The copy deliberately does not distinguish the two: saying "this is
// not yours" would confirm the id is real.
export default function ResearchProjectNotFound() {
  return (
    <Card className="max-w-2xl rounded-[32px] p-8 sm:p-10">
      <p className="text-xs font-semibold uppercase tracking-[0.18em] text-muted">
        Research project
      </p>
      <CardTitle className="mt-3 text-3xl">
        This project or chat is unavailable.
      </CardTitle>
      <CardDescription className="mt-3 text-base">
        Open Research to find the projects and chats in your workspace.
      </CardDescription>
      <div className="mt-6">
        <Link
          href="/research"
          className="inline-flex h-12 items-center justify-center rounded-full border border-primary bg-primary px-6 text-sm font-semibold text-on-primary transition hover:-translate-y-0.5 hover:bg-primary-strong focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          Back to research
        </Link>
      </div>
    </Card>
  );
}
