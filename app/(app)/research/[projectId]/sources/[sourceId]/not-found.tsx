import Link from "next/link";
import { EmptyState } from "@/src/ui/empty-state";
import { buttonVariants } from "@/src/ui/button";

// Reached for a source that does not exist, that belongs to someone else, or
// that belongs to a different project of the caller's own. All three answer
// the same way: telling them apart would confirm which ids are real.
export default function SourceNotFound() {
  return (
    <EmptyState
      title="That source is not here"
      description="It may have been deleted, or the link may point at a project you no longer have open."
      action={
        <Link href="/research" className={buttonVariants({ variant: "secondary" })}>
          Back to Research
        </Link>
      }
    />
  );
}
