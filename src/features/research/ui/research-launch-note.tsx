"use client";

import { useEffect, useState } from "react";
import { takeComposerHandoff } from "@/src/features/research/ui/composer-handoff";

// Preserve an Ask question when its project needs a source card first.
export function ResearchLaunchNote({ token, projectId }: {
  token: string;
  projectId: string;
}) {
  const [prompt, setPrompt] = useState<string | null>(null);
  useEffect(() => {
    const timer = window.setTimeout(() => {
      setPrompt(takeComposerHandoff(token, "/research/" + projectId));
    }, 0);
    return () => window.clearTimeout(timer);
  }, [token, projectId]);

  return prompt ? (
    <div role="status" className="space-y-1 rounded-panel border border-border bg-surface px-4 py-3 text-ui">
      <p className="text-muted">Generate a card for a saved source before asking about the project.</p>
      <p className="wrap-anywhere whitespace-pre-wrap">{prompt}</p>
    </div>
  ) : null;
}
