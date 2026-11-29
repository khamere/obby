import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { EventRunRow } from "../../../src/components/message/EventRunRow";
import type { EventGroup } from "../../../src/lib/eventGrouping";

const env = vi.hoisted(() => ({ touch: false }));
vi.mock("../../../src/hooks/useIsTouchInput", () => ({
  useIsTouchInput: () => env.touch,
}));

const time = new Date(2026, 0, 10, 12, 34, 0);
const run: EventGroup = {
  type: "eventRun",
  messages: [],
  runId: "a",
  runParts: [
    { kind: "join", nicks: ["alice", "bob", "carol", "dave", "erin", "fay"] },
    { kind: "quit", nicks: ["gus", "hal"] },
    {
      kind: "give",
      setter: "ChanServ",
      mode: "v",
      nicks: ["alice", "bob", "carol"],
    },
  ],
  timestamp: time,
};
const formatted = new Intl.DateTimeFormat("en", {
  hour: "2-digit",
  minute: "2-digit",
}).format(time);

describe("EventRunRow", () => {
  beforeEach(() => {
    env.touch = false;
  });

  it("shows a collapsed run as one button with its summary", () => {
    render(<EventRunRow group={run} isExpanded={false} onToggle={vi.fn()} />);
    const button = screen.getByRole("button");
    expect(button.getAttribute("aria-expanded")).toBe("false");
    expect(button.hasAttribute("data-event-run")).toBe(true);
    expect(button.textContent).toContain(
      "alice, bob, and 4 others joined · gus and hal quit · ChanServ gave +v to alice, bob, and carol",
    );
    expect(button.textContent).toContain("Show more");
    expect(button.textContent).toContain(formatted);
  });

  it("keeps the summary to one line and shows all of it on hover", () => {
    render(<EventRunRow group={run} isExpanded={false} onToggle={vi.fn()} />);
    const text = screen.getByTitle(
      "alice, bob, and 4 others joined · gus and hal quit · ChanServ gave +v to alice, bob, and carol",
    );
    expect(text.classList.contains("truncate")).toBe(true);
    // The chevron shows the state on a phone, so the summary gets the label's room.
    expect(screen.getByText("Show more").className).toContain(
      "hidden sm:inline",
    );
  });

  it("offers to collapse an expanded run", () => {
    render(<EventRunRow group={run} isExpanded onToggle={vi.fn()} />);
    const button = screen.getByRole("button");
    expect(button.getAttribute("aria-expanded")).toBe("true");
    expect(button.textContent).toContain("Show less");
  });

  it("hands the clicked button to onToggle", () => {
    const onToggle = vi.fn();
    render(<EventRunRow group={run} isExpanded={false} onToggle={onToggle} />);
    const button = screen.getByRole("button");
    fireEvent.click(button);
    expect(onToggle).toHaveBeenCalledTimes(1);
    expect(onToggle).toHaveBeenCalledWith(button);
  });

  it.each([
    [true, true],
    [false, false],
  ])("touch input %s gives a 44px row: %s", (touch, isTall) => {
    env.touch = touch;
    render(<EventRunRow group={run} isExpanded={false} onToggle={vi.fn()} />);
    expect(screen.getByRole("button").classList.contains("min-h-11")).toBe(
      isTall,
    );
  });
});
