// Outcome words shared by the chat cards and the Sources-tab picker. Kept out of
// any "use client" module so server actions can read the values too.

export type ImportStatus =
  "added" | "merged" | "still-reading" | "already" | "similar" | "cap" | "unknown" | "not-tried" | "failed";

export const OUTCOME_TEXT: Record<ImportStatus, string> = {
  added: "Added",
  merged: "Added",
  "still-reading": "Still being read",
  already: "Already in project",
  similar: "Similar title: not added",
  cap: "Not added: project is at 50 sources",
  "not-tried": "Not added: project is at 50 sources",
  failed: "Couldn't add this one",
  unknown: "Couldn't add this one",
};
