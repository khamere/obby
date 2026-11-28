import { renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { useKeyboardResize } from "../../src/hooks/useKeyboardResize";

describe("useKeyboardResize", () => {
  const originalWidth = window.innerWidth;

  afterEach(() => {
    Object.defineProperty(window, "innerWidth", {
      configurable: true,
      value: originalWidth,
    });
    delete document.documentElement.dataset.keyboardVisible;
    document.body.innerHTML = "";
    vi.restoreAllMocks();
  });

  it("handles the soft keyboard at 768px for a browser that reports a desktop user agent", () => {
    // iPad portrait is 768px wide, and iPadOS Safari reports a Mac user agent.
    Object.defineProperty(window, "innerWidth", {
      configurable: true,
      value: 768,
    });
    vi.spyOn(window, "scrollTo").mockImplementation(() => {});
    document.body.innerHTML = '<div id="root"><textarea></textarea></div>';
    const { unmount } = renderHook(() => useKeyboardResize());

    document
      .querySelector("textarea")
      ?.dispatchEvent(new FocusEvent("focusin", { bubbles: true }));

    expect(document.documentElement.dataset.keyboardVisible).toBe("true");
    unmount();
  });
});
