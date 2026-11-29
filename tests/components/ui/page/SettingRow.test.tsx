import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { Switch } from "../../../../src/components/ui/page/SettingRow";

// Evaluates a Tailwind length class such as w-10 or left-[1.1875rem] in rem.
function rem(cls: string): number {
  const arbitrary = cls.match(/\[([\d.]+)rem\]/);
  if (arbitrary) return Number(arbitrary[1]);
  const step = cls.match(/-(\d+(?:\.\d+)?)$/);
  if (step) return Number(step[1]) / 4;
  throw new Error(`not a rem length: ${cls}`);
}

function length(className: string, prefix: string): number {
  const cls = className.split(/\s+/).find((c) => c.startsWith(`${prefix}-`));
  if (!cls) throw new Error(`no ${prefix}- class in ${className}`);
  return rem(cls);
}

describe("Switch", () => {
  it.each([false, true])(
    "keeps the knob inside the track at every font size (checked: %s)",
    (checked) => {
      render(<Switch checked={checked} onChange={() => {}} label="Toggle" />);
      const track = screen.getByRole("switch");
      const knob = track.querySelector("span") as HTMLElement;
      // Every length is in rem, so track and knob scale together with the
      // font size setting.
      const trackW = length(track.className, "w");
      const trackH = length(track.className, "h");
      const knobSize = length(knob.className, "w");
      const top = length(knob.className, "top");
      const left = length(knob.className, "left");
      expect(top * 2 + knobSize).toBeCloseTo(trackH, 5);
      expect(left).toBeGreaterThanOrEqual(0);
      expect(left + knobSize).toBeLessThanOrEqual(trackW);
    },
  );
});
