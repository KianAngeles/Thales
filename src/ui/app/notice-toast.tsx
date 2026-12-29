"use client";

import { useEffect, useRef } from "react";
import { replaceAddress } from "@/src/ui/app/pending-actions";
import { useToast } from "@/src/ui/toast-context";

type Notice = {
  tone: "success" | "warning";
  message: string;
};

export function NoticeToast({ notice }: { notice?: Notice }) {
  const { show } = useToast();
  const firedForRef = useRef<string | null>(null);

  useEffect(() => {
    if (!notice) return;
    const key = `${notice.tone}:${notice.message}`;
    if (firedForRef.current === key) return;
    firedForRef.current = key;

    show({ tone: notice.tone, message: notice.message });

    replaceAddress("notice", (url) => {
      url.searchParams.delete("notice");
      // Part of the same message, so a reload must not find it either.
      url.searchParams.delete("asked");
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [notice?.tone, notice?.message]);

  return null;
}
