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
    delete document.documentElement.dataset.keyboardOpen;
    Reflect.deleteProperty(window, "visualViewport");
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

  it("measures the keyboard in a browser that resizes the page for it", () => {
    Object.defineProperty(window, "innerWidth", {
      configurable: true,
      value: 390,
    });
    vi.spyOn(window, "scrollTo").mockImplementation(() => {});
    const viewport = Object.assign(new EventTarget(), {
      width: 390,
      height: 800,
    });
    Object.defineProperty(window, "visualViewport", {
      configurable: true,
      value: viewport,
    });
    document.body.innerHTML = '<div id="root"><textarea></textarea></div>';
    const { unmount } = renderHook(() => useKeyboardResize());
    document.querySelector("textarea")?.focus();

    // With interactive-widget=resizes-content both viewports shrink, and the
    // window resize comes first.
    viewport.height = 450;
    window.dispatchEvent(new Event("resize"));
    viewport.dispatchEvent(new Event("resize"));

    expect(document.documentElement.dataset.keyboardOpen).toBe("true");
    unmount();
  });

  it("takes a large resize without a focused field as the new base height", () => {
    Object.defineProperty(window, "innerWidth", {
      configurable: true,
      value: 390,
    });
    vi.spyOn(window, "scrollTo").mockImplementation(() => {});
    const viewport = Object.assign(new EventTarget(), {
      width: 390,
      height: 800,
    });
    Object.defineProperty(window, "visualViewport", {
      configurable: true,
      value: viewport,
    });
    document.body.innerHTML = '<div id="root"></div>';
    const { unmount } = renderHook(() => useKeyboardResize());

    viewport.height = 450;
    window.dispatchEvent(new Event("resize"));
    viewport.dispatchEvent(new Event("resize"));

    expect(document.documentElement.dataset.keyboardOpen).toBeUndefined();
    unmount();
  });
});
