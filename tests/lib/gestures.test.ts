import { afterEach, describe, expect, it } from "vitest";
import { isGestureClaimed } from "../../src/lib/gestures";

const sized = (
  el: HTMLElement,
  scrollWidth: number,
  clientWidth: number,
  scrollLeft = 0,
) => {
  Object.defineProperty(el, "scrollWidth", {
    configurable: true,
    value: scrollWidth,
  });
  Object.defineProperty(el, "clientWidth", {
    configurable: true,
    value: clientWidth,
  });
  Object.defineProperty(el, "scrollLeft", {
    configurable: true,
    value: scrollLeft,
  });
};

const LEFT = -50;
const RIGHT = 50;

describe("isGestureClaimed", () => {
  afterEach(() => {
    document.body.innerHTML = "";
  });

  it("claims a touch inside a block that scrolls sideways", () => {
    document.body.innerHTML =
      '<div id="box" style="overflow-x: auto"><span id="t">art</span></div>';
    const box = document.getElementById("box") as HTMLElement;
    sized(box, 800, 360);
    expect(isGestureClaimed(document.getElementById("t"), LEFT)).toBe(true);
  });

  it("leaves a scroller alone that has nothing to scroll", () => {
    document.body.innerHTML =
      '<div id="box" style="overflow-x: auto"><span id="t">short</span></div>';
    sized(document.getElementById("box") as HTMLElement, 360, 360);
    expect(isGestureClaimed(document.getElementById("t"), LEFT)).toBe(false);
  });

  it("ignores overflow that is clipped rather than scrollable", () => {
    document.body.innerHTML =
      '<div id="box" style="overflow-x: hidden"><span id="t">wide</span></div>';
    sized(document.getElementById("box") as HTMLElement, 800, 360);
    expect(isGestureClaimed(document.getElementById("t"), LEFT)).toBe(false);
  });

  it("still honours data-no-gesture and tolerates odd targets", () => {
    document.body.innerHTML = '<div data-no-gesture=""><b id="t">x</b></div>';
    expect(isGestureClaimed(document.getElementById("t"), RIGHT)).toBe(true);
    expect(isGestureClaimed(null, RIGHT)).toBe(false);
    expect(isGestureClaimed({} as EventTarget, RIGHT)).toBe(false);
  });

  it.each([
    ["at its start", 0, { right: false, left: true }],
    ["in the middle", 200, { right: true, left: true }],
    ["at its end", 440, { right: true, left: false }],
  ])(
    "claims only the way a block %s can still scroll",
    (_, scrollLeft, way) => {
      document.body.innerHTML =
        '<div id="box" style="overflow-x: auto"><span id="t">art</span></div>';
      sized(
        document.getElementById("box") as HTMLElement,
        800,
        360,
        scrollLeft,
      );
      const target = document.getElementById("t");

      expect(isGestureClaimed(target, RIGHT)).toBe(way.right);
      expect(isGestureClaimed(target, LEFT)).toBe(way.left);
    },
  );
});
