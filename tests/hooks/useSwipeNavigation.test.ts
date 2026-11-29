import {
  act,
  createEvent,
  fireEvent,
  render,
  renderHook,
  screen,
} from "@testing-library/react";
import React from "react";
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  type Mock,
  vi,
} from "vitest";
import { useSwipeNavigation } from "../../src/hooks/useSwipeNavigation";

function Pager({ onPageChange }: { onPageChange: (page: number) => void }) {
  const swipe = useSwipeNavigation({
    currentPage: 1,
    totalPages: 3,
    onPageChange,
  });
  return React.createElement("div", {
    ref: swipe.containerRef,
    "data-testid": "pager",
    onTouchStart: swipe.handleTouchStart,
    onTouchMove: swipe.handleTouchMove,
    onTouchEnd: swipe.handleTouchEnd,
  });
}

describe("useSwipeNavigation", () => {
  let onPageChange: Mock<(page: number) => void>;

  beforeEach(() => {
    onPageChange = vi.fn<(page: number) => void>();
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.clearAllMocks();
    vi.useRealTimers();
  });

  const createTouchEvent = (
    type: "touchstart" | "touchmove" | "touchend",
    clientX: number,
    clientY: number,
  ): React.TouchEvent => {
    const event = {
      touches: type !== "touchend" ? [{ clientX, clientY }] : [],
      preventDefault: vi.fn(),
      target: {
        closest: vi.fn(() => null),
      },
    } as unknown as React.TouchEvent;
    return event;
  };

  it("should initialize with correct default values", () => {
    const { result } = renderHook(() =>
      useSwipeNavigation({
        currentPage: 0,
        totalPages: 3,
        onPageChange,
      }),
    );

    expect(result.current.offset).toBe(0);
    expect(result.current.isTransitioning).toBe(false);
    expect(result.current.containerRef.current).toBeNull();
  });

  it("should use custom threshold and rubberBandStrength", () => {
    const { result } = renderHook(() =>
      useSwipeNavigation({
        currentPage: 0,
        totalPages: 3,
        onPageChange,
        threshold: 100,
        rubberBandStrength: 0.5,
      }),
    );

    expect(result.current).toBeDefined();
  });

  // A map or a carousel handles its own dragging, and a modal reaches this
  // hook through the React tree even when it renders into its own portal.
  it("leaves a swipe alone when it starts inside a no-gesture area", () => {
    const { result } = renderHook(() =>
      useSwipeNavigation({
        currentPage: 1,
        totalPages: 3,
        onPageChange,
      }),
    );

    const start = createTouchEvent("touchstart", 300, 100);
    (start.target as unknown as { closest: Mock }).closest.mockReturnValue({});

    act(() => {
      result.current.handleTouchStart(start);
    });
    act(() => {
      result.current.handleTouchMove(createTouchEvent("touchmove", 100, 105));
    });
    act(() => {
      result.current.handleTouchEnd(createTouchEvent("touchend", 100, 105));
    });

    expect(result.current.offset).toBe(0);
    expect(onPageChange).not.toHaveBeenCalled();
  });

  it("leaves a swipe alone when it starts on text that scrolls sideways", () => {
    document.body.innerHTML =
      '<div id="box" style="overflow-x: auto"><span id="t">art</span></div>';
    const box = document.getElementById("box") as HTMLElement;
    Object.defineProperty(box, "scrollWidth", { value: 800 });
    Object.defineProperty(box, "clientWidth", { value: 360 });
    const { result } = renderHook(() =>
      useSwipeNavigation({
        currentPage: 1,
        totalPages: 3,
        onPageChange,
      }),
    );

    const start = createTouchEvent("touchstart", 300, 100);
    (start as unknown as { target: Element }).target = document.getElementById(
      "t",
    ) as Element;

    act(() => {
      result.current.handleTouchStart(start);
    });
    act(() => {
      result.current.handleTouchMove(createTouchEvent("touchmove", 100, 105));
    });
    act(() => {
      result.current.handleTouchEnd(createTouchEvent("touchend", 100, 105));
    });

    expect(result.current.offset).toBe(0);
    expect(onPageChange).not.toHaveBeenCalled();
    document.body.innerHTML = "";
  });

  describe("With a text field focused", () => {
    afterEach(() => {
      delete document.documentElement.dataset.keyboardVisible;
      delete document.documentElement.dataset.keyboardOpen;
    });

    const swipeLeft = (result: {
      current: ReturnType<typeof useSwipeNavigation>;
    }) => {
      act(() => {
        result.current.handleTouchStart(
          createTouchEvent("touchstart", 300, 100),
        );
      });
      act(() => {
        result.current.handleTouchMove(createTouchEvent("touchmove", 100, 105));
      });
      act(() => {
        result.current.handleTouchEnd(createTouchEvent("touchend", 100, 105));
      });
    };

    it("still swipes when no keyboard covers the screen", () => {
      document.documentElement.dataset.keyboardVisible = "true";
      const { result } = renderHook(() =>
        useSwipeNavigation({ currentPage: 1, totalPages: 3, onPageChange }),
      );

      swipeLeft(result);

      expect(onPageChange).toHaveBeenCalledWith(2);
    });

    // A tap on a chat row raises the keyboard after its touch start was recorded.
    it("measures a drag made under the keyboard from its own start", () => {
      const { result } = renderHook(() =>
        useSwipeNavigation({ currentPage: 1, totalPages: 3, onPageChange }),
      );
      act(() => {
        result.current.handleTouchStart(
          createTouchEvent("touchstart", 150, 163),
        );
      });
      act(() => {
        result.current.handleTouchEnd(createTouchEvent("touchend", 150, 163));
      });
      document.documentElement.dataset.keyboardVisible = "true";
      document.documentElement.dataset.keyboardOpen = "true";

      act(() => {
        result.current.handleTouchStart(
          createTouchEvent("touchstart", 330, 170),
        );
      });
      act(() => {
        result.current.handleTouchMove(createTouchEvent("touchmove", 330, 260));
      });
      act(() => {
        result.current.handleTouchEnd(createTouchEvent("touchend", 330, 260));
      });

      expect(result.current.offset).toBe(0);
      expect(onPageChange).not.toHaveBeenCalled();
    });

    it("leaves a swipe alone while the keyboard is open", () => {
      document.documentElement.dataset.keyboardVisible = "true";
      document.documentElement.dataset.keyboardOpen = "true";
      const { result } = renderHook(() =>
        useSwipeNavigation({ currentPage: 1, totalPages: 3, onPageChange }),
      );

      swipeLeft(result);

      expect(result.current.offset).toBe(0);
      expect(onPageChange).not.toHaveBeenCalled();
    });
  });

  describe("Direction locking", () => {
    it("should detect horizontal swipe when horizontal movement is greater", () => {
      const { result } = renderHook(() =>
        useSwipeNavigation({
          currentPage: 1,
          totalPages: 3,
          onPageChange,
        }),
      );

      act(() => {
        result.current.handleTouchStart(
          createTouchEvent("touchstart", 100, 100),
        );
      });

      act(() => {
        result.current.handleTouchMove(createTouchEvent("touchmove", 130, 105));
      });

      expect(result.current.offset).not.toBe(0);
    });

    it("should not handle swipe when vertical movement is greater", () => {
      const { result } = renderHook(() =>
        useSwipeNavigation({
          currentPage: 1,
          totalPages: 3,
          onPageChange,
        }),
      );

      act(() => {
        result.current.handleTouchStart(
          createTouchEvent("touchstart", 100, 100),
        );
      });

      act(() => {
        result.current.handleTouchMove(createTouchEvent("touchmove", 105, 130));
      });

      expect(result.current.offset).toBe(0);
    });

    it("should lock direction after first significant movement", () => {
      const { result } = renderHook(() =>
        useSwipeNavigation({
          currentPage: 1,
          totalPages: 3,
          onPageChange,
        }),
      );

      act(() => {
        result.current.handleTouchStart(
          createTouchEvent("touchstart", 100, 100),
        );
      });

      act(() => {
        result.current.handleTouchMove(createTouchEvent("touchmove", 130, 100));
      });

      const firstOffset = result.current.offset;
      expect(firstOffset).not.toBe(0);

      act(() => {
        result.current.handleTouchMove(createTouchEvent("touchmove", 140, 200));
      });

      expect(result.current.offset).not.toBe(firstOffset);
      expect(result.current.offset).toBeGreaterThan(0);
    });
  });

  describe("A cancelled touch", () => {
    it("slides back to the page it started on", () => {
      const { result } = renderHook(() =>
        useSwipeNavigation({ currentPage: 1, totalPages: 3, onPageChange }),
      );
      act(() => {
        result.current.handleTouchStart(
          createTouchEvent("touchstart", 300, 100),
        );
      });
      act(() => {
        result.current.handleTouchMove(createTouchEvent("touchmove", 200, 102));
      });
      expect(result.current.offset).toBe(-100);

      act(() => {
        result.current.handleTouchCancel();
      });

      expect(result.current.offset).toBe(0);
      expect(result.current.isTransitioning).toBe(true);
      expect(onPageChange).not.toHaveBeenCalled();
      act(() => {
        vi.advanceTimersByTime(300);
      });
      expect(result.current.isTransitioning).toBe(false);
    });

    it("slides back when a second finger lands mid-drag and the system cancels", () => {
      const { result } = renderHook(() =>
        useSwipeNavigation({ currentPage: 1, totalPages: 3, onPageChange }),
      );
      act(() => {
        result.current.handleTouchStart(
          createTouchEvent("touchstart", 300, 100),
        );
      });
      act(() => {
        result.current.handleTouchMove(createTouchEvent("touchmove", 200, 102));
      });
      act(() => {
        result.current.handleTouchStart(
          createTouchEvent("touchstart", 200, 102),
        );
      });
      expect(result.current.offset).toBe(-100);

      act(() => {
        result.current.handleTouchCancel();
      });

      expect(result.current.offset).toBe(0);
      expect(onPageChange).not.toHaveBeenCalled();
    });
  });

  describe("Page changes", () => {
    it("should change page forward when swiping left beyond threshold", () => {
      const { result } = renderHook(() =>
        useSwipeNavigation({
          currentPage: 1,
          totalPages: 3,
          onPageChange,
          threshold: 50,
        }),
      );

      act(() => {
        result.current.handleTouchStart(
          createTouchEvent("touchstart", 100, 100),
        );
      });

      act(() => {
        result.current.handleTouchMove(createTouchEvent("touchmove", 30, 100));
      });

      act(() => {
        result.current.handleTouchEnd(createTouchEvent("touchend", 0, 0));
      });

      expect(onPageChange).toHaveBeenCalledWith(2);
    });

    it("should change page backward when swiping right beyond threshold", () => {
      const { result } = renderHook(() =>
        useSwipeNavigation({
          currentPage: 1,
          totalPages: 3,
          onPageChange,
          threshold: 50,
        }),
      );

      act(() => {
        result.current.handleTouchStart(
          createTouchEvent("touchstart", 100, 100),
        );
      });

      act(() => {
        result.current.handleTouchMove(createTouchEvent("touchmove", 170, 100));
      });

      act(() => {
        result.current.handleTouchEnd(createTouchEvent("touchend", 0, 0));
      });

      expect(onPageChange).toHaveBeenCalledWith(0);
    });

    it("should not change page when swipe is below threshold", () => {
      const { result } = renderHook(() =>
        useSwipeNavigation({
          currentPage: 1,
          totalPages: 3,
          onPageChange,
          threshold: 50,
        }),
      );

      act(() => {
        result.current.handleTouchStart(
          createTouchEvent("touchstart", 100, 100),
        );
      });

      act(() => {
        result.current.handleTouchMove(createTouchEvent("touchmove", 130, 100));
      });

      act(() => {
        result.current.handleTouchEnd(createTouchEvent("touchend", 0, 0));
      });

      expect(onPageChange).not.toHaveBeenCalled();
    });

    it("should not change to page before first page", () => {
      const { result } = renderHook(() =>
        useSwipeNavigation({
          currentPage: 0,
          totalPages: 3,
          onPageChange,
        }),
      );

      act(() => {
        result.current.handleTouchStart(
          createTouchEvent("touchstart", 100, 100),
        );
      });

      act(() => {
        result.current.handleTouchMove(createTouchEvent("touchmove", 200, 100));
      });

      act(() => {
        result.current.handleTouchEnd(createTouchEvent("touchend", 0, 0));
      });

      expect(onPageChange).not.toHaveBeenCalled();
    });

    it("should not change to page after last page", () => {
      const { result } = renderHook(() =>
        useSwipeNavigation({
          currentPage: 2,
          totalPages: 3,
          onPageChange,
        }),
      );

      act(() => {
        result.current.handleTouchStart(
          createTouchEvent("touchstart", 100, 100),
        );
      });

      act(() => {
        result.current.handleTouchMove(createTouchEvent("touchmove", 0, 100));
      });

      act(() => {
        result.current.handleTouchEnd(createTouchEvent("touchend", 0, 0));
      });

      expect(onPageChange).not.toHaveBeenCalled();
    });
  });

  describe("The native move listener", () => {
    const point = (clientX: number) => ({
      touches: [{ clientX, clientY: 100 }],
    });

    const nativeMove = (el: HTMLElement, x: number, cancelable: boolean) => {
      const event = createEvent.touchMove(el, { ...point(x), cancelable });
      const preventDefault = vi.spyOn(event, "preventDefault");
      fireEvent(el, event);
      return preventDefault;
    };

    it("blocks scrolling only through moves the browser lets us cancel", () => {
      render(React.createElement(Pager, { onPageChange }));
      const pager = screen.getByTestId("pager");
      fireEvent.touchStart(pager, point(300));
      fireEvent.touchMove(pager, point(260));

      expect(nativeMove(pager, 240, false)).not.toHaveBeenCalled();
      expect(nativeMove(pager, 220, true)).toHaveBeenCalled();
    });
  });

  describe("Rubber-band effect", () => {
    it("should apply rubber-band resistance at first page when swiping right", () => {
      const { result } = renderHook(() =>
        useSwipeNavigation({
          currentPage: 0,
          totalPages: 3,
          onPageChange,
          rubberBandStrength: 0.3,
        }),
      );

      act(() => {
        result.current.handleTouchStart(
          createTouchEvent("touchstart", 100, 100),
        );
      });

      act(() => {
        result.current.handleTouchMove(createTouchEvent("touchmove", 200, 100));
      });

      expect(result.current.offset).toBe(100 * 0.3);
    });

    it("should apply rubber-band resistance at last page when swiping left", () => {
      const { result } = renderHook(() =>
        useSwipeNavigation({
          currentPage: 2,
          totalPages: 3,
          onPageChange,
          rubberBandStrength: 0.3,
        }),
      );

      act(() => {
        result.current.handleTouchStart(
          createTouchEvent("touchstart", 100, 100),
        );
      });

      act(() => {
        result.current.handleTouchMove(createTouchEvent("touchmove", 0, 100));
      });

      expect(result.current.offset).toBe(-100 * 0.3);
    });

    it("should not apply rubber-band on middle pages", () => {
      const { result } = renderHook(() =>
        useSwipeNavigation({
          currentPage: 1,
          totalPages: 3,
          onPageChange,
          rubberBandStrength: 0.3,
        }),
      );

      act(() => {
        result.current.handleTouchStart(
          createTouchEvent("touchstart", 100, 100),
        );
      });

      act(() => {
        result.current.handleTouchMove(createTouchEvent("touchmove", 200, 100));
      });

      expect(result.current.offset).toBe(100);
    });
  });

  it("swipes back from text that cannot scroll further that way", () => {
    document.body.innerHTML =
      '<div id="box" style="overflow-x: auto"><span id="t">art</span></div>';
    const box = document.getElementById("box") as HTMLElement;
    Object.defineProperty(box, "scrollWidth", { value: 800 });
    Object.defineProperty(box, "clientWidth", { value: 360 });
    const { result } = renderHook(() =>
      useSwipeNavigation({
        currentPage: 1,
        totalPages: 3,
        onPageChange,
      }),
    );

    const start = createTouchEvent("touchstart", 100, 100);
    (start as unknown as { target: Element }).target = document.getElementById(
      "t",
    ) as Element;

    act(() => {
      result.current.handleTouchStart(start);
    });
    act(() => {
      result.current.handleTouchMove(createTouchEvent("touchmove", 300, 105));
    });
    act(() => {
      result.current.handleTouchEnd(createTouchEvent("touchend", 300, 105));
    });

    expect(onPageChange).toHaveBeenCalledWith(0);
    document.body.innerHTML = "";
  });

  describe("Transition state", () => {
    it("should set isTransitioning to true after touch end", () => {
      const { result } = renderHook(() =>
        useSwipeNavigation({
          currentPage: 1,
          totalPages: 3,
          onPageChange,
        }),
      );

      act(() => {
        result.current.handleTouchStart(
          createTouchEvent("touchstart", 100, 100),
        );
      });

      act(() => {
        result.current.handleTouchMove(createTouchEvent("touchmove", 30, 100));
      });

      act(() => {
        result.current.handleTouchEnd(createTouchEvent("touchend", 0, 0));
      });

      expect(result.current.isTransitioning).toBe(true);
    });

    it("should reset isTransitioning after timeout", () => {
      const { result } = renderHook(() =>
        useSwipeNavigation({
          currentPage: 1,
          totalPages: 3,
          onPageChange,
        }),
      );

      act(() => {
        result.current.handleTouchStart(
          createTouchEvent("touchstart", 100, 100),
        );
      });

      act(() => {
        result.current.handleTouchMove(createTouchEvent("touchmove", 30, 100));
      });

      act(() => {
        result.current.handleTouchEnd(createTouchEvent("touchend", 0, 0));
      });

      expect(result.current.isTransitioning).toBe(true);

      act(() => {
        vi.advanceTimersByTime(300);
      });

      expect(result.current.isTransitioning).toBe(false);
    });

    it("should ignore touch move when isTransitioning is true", () => {
      const { result } = renderHook(() =>
        useSwipeNavigation({
          currentPage: 1,
          totalPages: 3,
          onPageChange,
        }),
      );

      act(() => {
        result.current.handleTouchStart(
          createTouchEvent("touchstart", 100, 100),
        );
      });

      act(() => {
        result.current.handleTouchMove(createTouchEvent("touchmove", 30, 100));
      });

      act(() => {
        result.current.handleTouchEnd(createTouchEvent("touchend", 0, 0));
      });

      const offsetAfterEnd = result.current.offset;

      act(() => {
        result.current.handleTouchStart(
          createTouchEvent("touchstart", 100, 100),
        );
      });

      act(() => {
        result.current.handleTouchMove(createTouchEvent("touchmove", 200, 100));
      });

      expect(result.current.offset).toBe(offsetAfterEnd);
    });
  });

  describe("Touch state reset", () => {
    it("should reset offset to 0 after touch end", () => {
      const { result } = renderHook(() =>
        useSwipeNavigation({
          currentPage: 1,
          totalPages: 3,
          onPageChange,
        }),
      );

      act(() => {
        result.current.handleTouchStart(
          createTouchEvent("touchstart", 100, 100),
        );
      });

      act(() => {
        result.current.handleTouchMove(createTouchEvent("touchmove", 130, 100));
      });

      expect(result.current.offset).not.toBe(0);

      act(() => {
        result.current.handleTouchEnd(createTouchEvent("touchend", 0, 0));
      });

      expect(result.current.offset).toBe(0);
    });

    it("should not trigger touch end actions if not dragging", () => {
      const { result } = renderHook(() =>
        useSwipeNavigation({
          currentPage: 1,
          totalPages: 3,
          onPageChange,
        }),
      );

      act(() => {
        result.current.handleTouchStart(
          createTouchEvent("touchstart", 100, 100),
        );
      });

      act(() => {
        result.current.handleTouchEnd(createTouchEvent("touchend", 0, 0));
      });

      expect(onPageChange).not.toHaveBeenCalled();
      expect(result.current.isTransitioning).toBe(false);
    });
  });
});
