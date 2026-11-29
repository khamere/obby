import { describe, expect, it } from "vitest";
import { withDot } from "../../src/lib/desktopTray";

describe("tray icon", () => {
  it("paints a dot in the top right corner and leaves the rest alone", () => {
    const size = 32;
    const rgba = new Uint8Array(size * size * 4);
    const dotted = withDot(rgba, size, size, [242, 63, 67]);
    const pixel = (x: number, y: number) =>
      Array.from(dotted.slice((y * size + x) * 4, (y * size + x) * 4 + 4));

    expect(pixel(size - 8, 8)).toEqual([242, 63, 67, 255]);
    expect(pixel(2, size - 2)).toEqual([0, 0, 0, 0]);
    expect(Array.from(rgba.slice(0, 4))).toEqual([0, 0, 0, 0]);
  });
});
