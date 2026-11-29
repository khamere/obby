import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { placePanel } from "../../../src/components/ui/Popover";

const realHeight = window.innerHeight;
const realWidth = window.innerWidth;

beforeEach(() => {
  Object.defineProperty(window, "innerHeight", {
    configurable: true,
    value: 640,
  });
  Object.defineProperty(window, "innerWidth", {
    configurable: true,
    value: 1280,
  });
});

afterEach(() => {
  Object.defineProperty(window, "innerHeight", {
    configurable: true,
    value: realHeight,
  });
  Object.defineProperty(window, "innerWidth", {
    configurable: true,
    value: realWidth,
  });
});

// A right-click on a member low in a 640px window: 183px free below, 435px above.
const pointer = new DOMRect(1080, 443, 0, 0);

describe("placePanel", () => {
  it("opens a menu upward when its content does not fit below", () => {
    const { verticalStyle, maxHeight } = placePanel(pointer, 200, "below", 252);
    expect(verticalStyle).toEqual({ bottom: 640 - 443 + 6 });
    expect(maxHeight).toBeGreaterThanOrEqual(252);
  });

  it("keeps a menu below when its content fits there", () => {
    const { verticalStyle, maxHeight } = placePanel(pointer, 200, "below", 170);
    expect(verticalStyle).toEqual({ top: 443 + 6 });
    expect(maxHeight).toBeGreaterThanOrEqual(170);
  });

  it("raises a side menu so all of its content stays on screen", () => {
    const row = new DOMRect(300, 560, 200, 32);
    const { verticalStyle, maxHeight } = placePanel(row, 200, "side", 300);
    const top = verticalStyle.top ?? Number.NaN;
    expect(top + 300).toBeLessThanOrEqual(640 - 8);
    expect(maxHeight).toBeGreaterThanOrEqual(300);
  });
});
