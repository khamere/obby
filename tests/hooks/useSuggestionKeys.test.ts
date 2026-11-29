import { renderHook } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { useSuggestionKeys } from "../../src/hooks/useSuggestionKeys";

function press(key: string): KeyboardEvent {
  const event = new KeyboardEvent("keydown", { key, cancelable: true });
  document.dispatchEvent(event);
  return event;
}

function setup(selectedIndex: number, onAccept = vi.fn(() => true)) {
  const onMove = vi.fn();
  const onClose = vi.fn();
  renderHook(() =>
    useSuggestionKeys({
      isActive: true,
      count: 3,
      selectedIndex,
      onMove,
      onAccept,
      onClose,
    }),
  );
  return { onMove, onAccept, onClose };
}

describe("useSuggestionKeys", () => {
  it("wraps the highlight around both ends", () => {
    const { onMove } = setup(2);
    press("ArrowDown");
    expect(onMove).toHaveBeenLastCalledWith(0);
  });

  it("wraps upwards from the first row", () => {
    const { onMove } = setup(0);
    press("ArrowUp");
    expect(onMove).toHaveBeenLastCalledWith(2);
  });

  it("accepts the highlighted row and consumes the key", () => {
    const { onAccept } = setup(1);
    expect(press("Enter").defaultPrevented).toBe(true);
    expect(onAccept).toHaveBeenCalledWith(1, expect.any(KeyboardEvent));
  });

  it("leaves the key alone when accept declines it", () => {
    setup(
      1,
      vi.fn(() => false),
    );
    expect(press("Enter").defaultPrevented).toBe(false);
  });

  it("steps forward on a cycle key and backward with Shift", () => {
    const onMove = vi.fn();
    renderHook(() =>
      useSuggestionKeys({
        isActive: true,
        count: 3,
        selectedIndex: 0,
        onMove,
        onAccept: vi.fn(() => true),
        onClose: vi.fn(),
        cycleKeys: ["Tab"],
      }),
    );
    press("Tab");
    expect(onMove).toHaveBeenLastCalledWith(1);
    document.dispatchEvent(
      new KeyboardEvent("keydown", { key: "Tab", shiftKey: true }),
    );
    expect(onMove).toHaveBeenLastCalledWith(2);
  });

  it("leaves keys that belong to an input method composition alone", () => {
    const { onMove, onAccept, onClose } = setup(1);
    const composing = new KeyboardEvent("keydown", {
      key: "Enter",
      isComposing: true,
      cancelable: true,
    });
    document.dispatchEvent(composing);
    // WebKit sends the confirming key after the composition has ended.
    const confirming = new KeyboardEvent("keydown", {
      key: "Enter",
      keyCode: 229,
      cancelable: true,
    });
    document.dispatchEvent(confirming);
    for (const key of ["ArrowDown", "Escape"])
      document.dispatchEvent(
        new KeyboardEvent("keydown", { key, isComposing: true }),
      );
    expect(composing.defaultPrevented).toBe(false);
    expect(confirming.defaultPrevented).toBe(false);
    expect(onAccept).not.toHaveBeenCalled();
    expect(onMove).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
  });

  it("closes on Escape", () => {
    const { onClose } = setup(0);
    press("Escape");
    expect(onClose).toHaveBeenCalledOnce();
  });
});
