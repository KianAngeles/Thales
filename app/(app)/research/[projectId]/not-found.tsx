import Link from "next/link";
import { buttonVariants } from "@/src/ui/button";

// Reached both when the project does not exist and when it belongs to someone
// else. The copy deliberately does not distinguish the two: saying "this is
// not yours" would confirm the id is real.
export default function ResearchProjectNotFound() {
  return (
    <div className="flex min-h-[calc(100dvh-4rem)] items-center justify-center">
      <div className="flex w-full max-w-[520px] flex-col gap-2.5">
        <h1 className="text-title font-semibold text-foreground">
          This project or chat isn&apos;t available
        </h1>
        <p className="text-reading text-muted">
          Open Research to find the projects and chats in your workspace.
        </p>
        <div className="mt-3">
          <Link href="/research" className={buttonVariants({ size: "sm" })}>
            Back to Research
          </Link>
        </div>
      </div>
    </div>
  );
}
