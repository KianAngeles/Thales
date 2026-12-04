import Link from "next/link";
import { buttonVariants } from "@/src/ui/button";
import { SiteMark } from "@/src/ui/layout/site-mark";

export function MarketingHeader() {
  return (
    <header className="sticky top-0 z-20 border-b border-border bg-background">
      <div className="mx-auto flex h-14 w-full max-w-[1200px] items-center justify-between gap-6 px-5 sm:px-8">
        <SiteMark href="/about" />
        <div className="flex items-center gap-2">
          <Link href="/login" className={buttonVariants({ variant: "ghost", size: "sm" })}>
            Sign in
          </Link>
          <Link href="/signup" className={buttonVariants({ size: "sm" })}>
            Create an account
          </Link>
        </div>
      </div>
    </header>
  );
}
