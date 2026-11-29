import resolveConfig from "tailwindcss/resolveConfig";
import { describe, expect, it } from "vitest";
import tailwindConfig from "../../tailwind.config.js";

const theme = resolveConfig(tailwindConfig).theme as unknown as Record<
  string,
  Record<string, string>
>;

// Evaluates a max() of rem and px lengths with rem at the given root size.
function px(value: string, rootPx: number): number {
  const lengths = [...value.matchAll(/([\d.]+)(rem|px)/g)].map(([, n, unit]) =>
    unit === "rem" ? Number(n) * rootPx : Number(n),
  );
  return value.startsWith("max(") ? Math.max(...lengths) : lengths[0];
}

describe("touch target size", () => {
  // The smallest font size setting (12 of 14) sets a 16px browser root to 13.7px.
  it.each([
    ["width", "11"],
    ["height", "11"],
    ["minHeight", "11"],
    ["minWidth", "11"],
  ])("keeps %s-%s at 44px or more at the smallest font size", (key, step) => {
    const value = theme[key][step];
    expect(value).toBeDefined();
    expect(px(value, (16 * 12) / 14)).toBeGreaterThanOrEqual(44);
    expect(px(value, (16 * 18) / 14)).toBeCloseTo(2.75 * ((16 * 18) / 14), 5);
  });
});
