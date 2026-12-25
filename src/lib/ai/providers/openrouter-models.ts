import "server-only";

import { env } from "@/src/lib/config/env";

/**
 * The models OpenRouter may use, or null while it is off.
 *
 * There is no default on purpose: free OpenRouter models get retired without
 * notice, and the ones left mostly train on prompts, so it is used only when someone
 * has picked a model in the environment. One setting is enough for both jobs.
 * Update the privacy page before turning this on.
 */
export function openRouterModels() {
  const chat = env.openrouterChatModel?.trim();
  const structured = env.openrouterStructuredModel?.trim();
  const either = chat || structured;

  return either && env.openrouterApiKey?.trim()
    ? { chat: chat || either, structured: structured || either }
    : null;
}
