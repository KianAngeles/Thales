// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { PanelResizer } from "@/src/features/research/ui/panel-resizer";

afterEach(cleanup);

function setup() {
  const onChange = vi.fn();
  const onCommit = vi.fn();
  const onReset = vi.fn();
  render(<PanelResizer width={560} min={400} max={700} onChange={onChange} onCommit={onCommit} onReset={onReset} />);
  return { handle: screen.getByRole("separator", { name: "Resize panel" }), onChange, onCommit, onReset };
}

it("is a focusable, labelled vertical separator with px values", () => {
  const { handle } = setup();
  expect(handle.getAttribute("aria-orientation")).toBe("vertical");
  expect(handle.getAttribute("aria-valuenow")).toBe("560");
  expect(handle.getAttribute("aria-valuemin")).toBe("400");
  expect(handle.getAttribute("aria-valuemax")).toBe("700");
  expect(handle.tabIndex).toBe(0);
});

it("arrows move 24px, Home/End jump, double-click resets", () => {
  const { handle, onChange, onCommit, onReset } = setup();
  // The panel sits on the right, so moving its left edge left widens it.
  fireEvent.keyDown(handle, { key: "ArrowLeft" });
  expect(onChange).toHaveBeenLastCalledWith(584);
  expect(onCommit).toHaveBeenLastCalledWith(584);
  fireEvent.keyDown(handle, { key: "ArrowRight" });
  expect(onChange).toHaveBeenLastCalledWith(536);
  fireEvent.keyDown(handle, { key: "Home" });
  expect(onChange).toHaveBeenLastCalledWith(400);
  fireEvent.keyDown(handle, { key: "End" });
  expect(onChange).toHaveBeenLastCalledWith(700);
  fireEvent.keyDown(handle, { key: "a" });
  expect(onChange).toHaveBeenCalledTimes(4);
  fireEvent.doubleClick(handle);
  expect(onReset).toHaveBeenCalledOnce();
});

it("drags with the pointer, within bounds, and saves only on release", () => {
  const { handle, onChange, onCommit } = setup();
  fireEvent.pointerDown(handle, { clientX: 1000, pointerId: 1, button: 0 });
  fireEvent.pointerMove(handle, { clientX: 960, pointerId: 1 });
  expect(onChange).toHaveBeenLastCalledWith(600);
  fireEvent.pointerMove(handle, { clientX: 500, pointerId: 1 });
  expect(onChange).toHaveBeenLastCalledWith(700);
  fireEvent.pointerMove(handle, { clientX: 1300, pointerId: 1 });
  expect(onChange).toHaveBeenLastCalledWith(400);
  expect(onCommit).not.toHaveBeenCalled();
  fireEvent.pointerUp(handle, { clientX: 1300, pointerId: 1 });
  expect(onCommit).toHaveBeenCalledExactlyOnceWith(400);
  fireEvent.pointerMove(handle, { clientX: 900, pointerId: 1 });
  expect(onChange).toHaveBeenCalledTimes(3);
});
