// The research side panel's width (research piece 3).
//
// The panel docks beside the chat only when both keep their minimums; below
// that it opens as a full-screen sheet. A width the student dragged to is
// remembered per user, and re-clamped to whatever room the window has now, so
// a width saved on a wide screen never squeezes the chat on a narrow one.

export const PANEL_DEFAULT = 560;
export const PANEL_MIN = 400;
export const CHAT_MIN = 420;
export const PANEL_STEP = 24;

/** `available` is the width right of the project column: chat plus panel. */
export function canDock(available: number): boolean {
  return available >= CHAT_MIN + PANEL_MIN;
}

export function clampPanelWidth(wanted: number | null, available: number): number {
  const max = available - CHAT_MIN;
  if (max < PANEL_MIN) return PANEL_MIN;
  return Math.min(max, Math.max(PANEL_MIN, wanted ?? PANEL_DEFAULT));
}

/** A stored width: a whole number of px in a sane range, else null. */
export function readStoredWidth(raw: string | null): number | null {
  if (raw === null || !/^\d{1,4}$/.test(raw)) return null;
  const width = Number(raw);
  return width >= 200 && width <= 2000 ? width : null;
}
