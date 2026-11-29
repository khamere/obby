import { fireEvent, render, screen } from "@testing-library/react";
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
