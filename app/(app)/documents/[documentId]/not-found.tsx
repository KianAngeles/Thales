import Link from "next/link";
import { buttonVariants } from "@/src/ui/button";

// Deliberately the same answer for "deleted" and "someone else's": saying
// which would confirm that a document id exists.
export default function DocumentNotFound() {
  return (
    <div className="flex min-h-[calc(100dvh-4rem)] items-center justify-center">
      <div className="flex w-full max-w-[520px] flex-col gap-2.5">
        <h1 className="text-title font-semibold text-foreground">
          This document isn&apos;t available
        </h1>
        <p className="text-reading text-muted">
          It may have been deleted, or it belongs to another account.
        </p>
        <div className="mt-3">
          <Link href="/library" className={buttonVariants({ size: "sm" })}>
            Back to Library
          </Link>
        </div>
      </div>
    </div>
  );
}
