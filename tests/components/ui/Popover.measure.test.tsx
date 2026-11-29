import { cleanup, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import Popover from "../../../src/components/ui/Popover";

const realHeight = window.innerHeight;
const realWidth = window.innerWidth;
// jsdom lays nothing out, so the menu body reports a 252px content height.
const scrollHeight = Object.getOwnPropertyDescriptor(
  Element.prototype,
  "scrollHeight",
);

const setWindow = (height: number, width: number) => {
  Object.defineProperty(window, "innerHeight", {
    configurable: true,
    value: height,
  });
  Object.defineProperty(window, "innerWidth", {
    configurable: true,
    value: width,
  });
};

beforeEach(() => {
  setWindow(640, 1280);
  Object.defineProperty(Element.prototype, "scrollHeight", {
    configurable: true,
    get() {
      return 252;
    },
  });
});

afterEach(() => {
  cleanup();
  setWindow(realHeight, realWidth);
  if (scrollHeight)
    Object.defineProperty(Element.prototype, "scrollHeight", scrollHeight);
});

// A right-click on a member low in a 640px window: 183px free below, 435px above.
describe("Popover", () => {
  it("measures its content and opens upward when it does not fit below", () => {
    render(
      <Popover isOpen onClose={() => {}} anchor={{ x: 1080, y: 443 }}>
        <p>items</p>
      </Popover>,
    );
    const panel = document.querySelector<HTMLElement>("[data-popover-panel]");
    expect(panel?.style.bottom).toBe(`${640 - 443 + 6}px`);
    expect(panel?.style.top).toBe("");
  });
});
