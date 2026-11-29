import {
  act,
  createEvent,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import SwipeBackScreen from "../../../src/components/layout/SwipeBackScreen";

const renderScreen = (children = <span>top</span>) => {
  render(
    <SwipeBackScreen under={<span>under</span>} onBack={vi.fn()}>
      <div data-testid="content">{children}</div>
    </SwipeBackScreen>,
  );
  return screen.getByTestId("content").parentElement as HTMLElement;
};

const point = (clientX: number, clientY: number) => ({
  touches: [{ clientX, clientY }],
});

afterEach(() => {
  delete document.documentElement.dataset.keyboardVisible;
  delete document.documentElement.dataset.keyboardOpen;
});

describe("SwipeBackScreen on text that scrolls sideways", () => {
  const wideText = (scrollLeft: number) => {
    const top = renderScreen(
      <div id="box" style={{ overflowX: "auto" }}>
        <span id="t">art</span>
      </div>,
    );
    const box = document.getElementById("box") as HTMLElement;
    Object.defineProperty(box, "scrollWidth", { value: 800 });
    Object.defineProperty(box, "clientWidth", { value: 360 });
    Object.defineProperty(box, "scrollLeft", { value: scrollLeft });
    return { top, text: document.getElementById("t") as HTMLElement };
  };

  it("follows a right drag once the text is at its start", () => {
    const { top, text } = wideText(0);

    fireEvent.touchStart(text, point(20, 300));
    fireEvent.touchMove(text, point(140, 302));

    expect(top.style.transform).toBe("translateX(120px)");
  });

  it("leaves a right drag to text that can still scroll back", () => {
    const { top, text } = wideText(200);

    fireEvent.touchStart(text, point(20, 300));
    fireEvent.touchMove(text, point(140, 302));

    expect(top.style.transform).toBe("translateX(0px)");
  });
});

describe("SwipeBackScreen with a text field focused", () => {
  it("still follows a right drag when no keyboard covers the screen", () => {
    document.documentElement.dataset.keyboardVisible = "true";
    const top = renderScreen();

    fireEvent.touchStart(top, point(20, 300));
    fireEvent.touchMove(top, point(140, 302));

    expect(top.style.transform).toBe("translateX(120px)");
  });

  it("leaves a drag alone while the keyboard is open", () => {
    document.documentElement.dataset.keyboardVisible = "true";
    document.documentElement.dataset.keyboardOpen = "true";
    const top = renderScreen();

    fireEvent.touchStart(top, point(20, 300));
    fireEvent.touchMove(top, point(140, 302));

    expect(top.style.transform).toBe("translateX(0px)");
  });
});

describe("SwipeBackScreen during a right drag", () => {
  const nativeMove = (el: HTMLElement, x: number, cancelable: boolean) => {
    const event = createEvent.touchMove(el, { ...point(x, 302), cancelable });
    const preventDefault = vi.spyOn(event, "preventDefault");
    fireEvent(el, event);
    return preventDefault;
  };

  it("blocks scrolling only through moves the browser lets us cancel", () => {
    const top = renderScreen();
    fireEvent.touchStart(top, point(20, 300));
    fireEvent.touchMove(top, point(140, 302));

    expect(nativeMove(top, 160, false)).not.toHaveBeenCalled();
    expect(nativeMove(top, 180, true)).toHaveBeenCalled();
  });
});

describe("SwipeBackScreen when the system cancels a drag", () => {
  it("slides back and stays open after a drag past the back threshold", () => {
    vi.useFakeTimers();
    const onBack = vi.fn();
    render(
      <SwipeBackScreen under={<span>under</span>} onBack={onBack}>
        <div data-testid="content">top</div>
      </SwipeBackScreen>,
    );
    const top = screen.getByTestId("content").parentElement as HTMLElement;

    fireEvent.touchStart(top, point(20, 300));
    fireEvent.touchMove(top, point(900, 302));
    fireEvent.touchCancel(top, { touches: [] });
    act(() => {
      vi.advanceTimersByTime(300);
    });

    expect(onBack).not.toHaveBeenCalled();
    expect(top.style.transform).toBe("translateX(0px)");
    vi.useRealTimers();
  });
});
