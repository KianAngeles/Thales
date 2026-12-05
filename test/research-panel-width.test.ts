import { describe, expect, it } from "vitest";
import {
  CHAT_MIN, PANEL_DEFAULT, PANEL_MIN, PANEL_STEP, canDock, clampPanelWidth, readStoredWidth,
} from "@/src/features/research/domain/panel-width";

describe("panel width", () => {
  it("has the spec's numbers", () => {
    expect([PANEL_DEFAULT, PANEL_MIN, CHAT_MIN, PANEL_STEP]).toEqual([560, 400, 420, 24]);
  });

  it("defaults, clamps to the minimum, and keeps the chat's 420px", () => {
    expect(clampPanelWidth(null, 1200)).toBe(560);
    expect(clampPanelWidth(300, 1200)).toBe(400);
    expect(clampPanelWidth(900, 1100)).toBe(680);
    expect(clampPanelWidth(null, 900)).toBe(480);
  });

  it("returns the minimum when even that would squeeze the chat (the caller uses the sheet)", () => {
    expect(clampPanelWidth(700, 700)).toBe(400);
  });

  it("docks only when chat and panel minimums fit", () => {
    expect(canDock(820)).toBe(true);
    expect(canDock(819)).toBe(false);
  });

  it("ignores a stored width that is not a sane number", () => {
    for (const raw of [null, "", "abc", "NaN", "-5", "99999", "560.5", "1e3", " 640"]) expect(readStoredWidth(raw)).toBeNull();
    expect(readStoredWidth("640")).toBe(640);
  });
});
