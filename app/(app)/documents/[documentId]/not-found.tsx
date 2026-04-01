import Link from "next/link";
import { Card, CardDescription, CardTitle } from "@/app/_components/ui/card";

export default function DocumentNotFound() {
  return (
    <Card className="max-w-2xl rounded-[32px] p-8 sm:p-10">
      <p className="text-xs font-semibold uppercase tracking-[0.18em] text-muted">
        Document detail
      </p>
      <CardTitle className="mt-3 text-3xl">
        This document is not available in your workspace.
      </CardTitle>
      <CardDescription className="mt-3 text-base">
        The record may have been deleted, or it may belong to another user. The
        detail route only serves documents owned by the current signed-in user.
      </CardDescription>
      <div className="mt-6">
        <Link
          href="/documents"
          className="inline-flex h-12 items-center justify-center rounded-full border border-primary bg-primary px-6 text-sm font-semibold text-white hover:-translate-y-0.5 hover:bg-primary-strong"
        >
          Back to documents
        </Link>
      </div>
    </Card>
  );
}
