"use client";

import { useEffect, useRef, useState } from "react";
import type { ToastItem, ToastTone } from "@/src/ui/toast-context";

const DEFAULT_DURATION = 5000;

const toneBarClassNames: Record<ToastTone, string> = {
  success: "bg-foreground",
  warning: "bg-warning",
  error: "bg-warning",
};

function CloseIcon(props: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" aria-hidden="true" className={props.className}>
      <path
        d="M6 6l12 12M18 6 6 18"
        stroke="currentColor"
        strokeWidth="1.6"
        strokeLinecap="round"
      />
    </svg>
  );
}

function Toast({
  toast,
  onDismiss,
}: {
  toast: ToastItem;
  onDismiss: (id: string) => void;
}) {
  const [leaving, setLeaving] = useState(false);
  const remainingRef = useRef(toast.duration ?? DEFAULT_DURATION);
  const startedAtRef = useRef(0);
  const timeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const requestClose = () => setLeaving(true);

  useEffect(() => {
    function armTimer() {
      startedAtRef.current = Date.now();
      timeoutRef.current = setTimeout(requestClose, remainingRef.current);
    }
    armTimer();
    return () => {
      if (timeoutRef.current) clearTimeout(timeoutRef.current);
    };
  }, []);

  useEffect(() => {
    if (!leaving) return;
    const timeout = setTimeout(() => onDismiss(toast.id), 160);
    return () => clearTimeout(timeout);
  }, [leaving, onDismiss, toast.id]);

  function handleMouseEnter() {
    if (timeoutRef.current) clearTimeout(timeoutRef.current);
    remainingRef.current -= Date.now() - startedAtRef.current;
  }

  function handleMouseLeave() {
    startedAtRef.current = Date.now();
    timeoutRef.current = setTimeout(requestClose, Math.max(remainingRef.current, 0));
  }

  return (
    <div
      role={toast.tone === "error" ? "alert" : "status"}
      onMouseEnter={handleMouseEnter}
      onMouseLeave={handleMouseLeave}
      className={[
        "toast-motion pointer-events-auto relative w-full overflow-hidden rounded-panel border border-border-strong bg-surface py-3 pl-4 pr-9 text-ui text-foreground shadow-[var(--shadow)]",
        leaving
          ? "animate-[toast-out_160ms_ease-in_forwards]"
          : "animate-[toast-in_200ms_ease-out]",
      ].join(" ")}
    >
      <span
        aria-hidden="true"
        className={["absolute inset-y-0 left-0 w-[3px]", toneBarClassNames[toast.tone]].join(" ")}
      />
      {toast.message}
      <button
        type="button"
        onClick={requestClose}
        aria-label="Dismiss notification"
        className="absolute right-2 top-2 rounded-row p-1 text-muted transition hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        <CloseIcon className="size-3.5" />
      </button>
    </div>
  );
}

export function ToastViewport({
  toasts,
  onDismiss,
}: {
  toasts: ToastItem[];
  onDismiss: (id: string) => void;
}) {
  const politeToasts = toasts.filter((toast) => toast.tone !== "error");
  const assertiveToasts = toasts.filter((toast) => toast.tone === "error");

  return (
    // Below the 52–56px top bars (chat, research, a quiz in progress or its
    // results) rather than over them: a notice at top-4 covered the controls
    // those bars keep on the right, such as the quiz's own header.
    <div className="pointer-events-none fixed top-[4.25rem] right-4 left-4 z-[80] flex flex-col-reverse gap-2 sm:left-auto sm:w-96">
      <div role="status" aria-live="polite" className="flex flex-col-reverse gap-2">
        {politeToasts.map((toast) => (
          <Toast key={toast.id} toast={toast} onDismiss={onDismiss} />
        ))}
      </div>
      <div aria-live="assertive" className="flex flex-col-reverse gap-2">
        {assertiveToasts.map((toast) => (
          <Toast key={toast.id} toast={toast} onDismiss={onDismiss} />
        ))}
      </div>
    </div>
  );
}
