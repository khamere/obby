import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  CollapsedEventMessage,
  EventFloodRow,
} from "../../../src/components/message/CollapsedEventMessage";
import type { EventGroup } from "../../../src/lib/eventGrouping";
import type { Message } from "../../../src/types";

const env = vi.hoisted(() => ({ touch: false }));
vi.mock("../../../src/hooks/useIsTouchInput", () => ({
  useIsTouchInput: () => env.touch,
}));

const time = new Date(2026, 0, 10, 12, 34, 0);
const flood: EventGroup = {
  type: "eventFlood",
  messages: [],
  floodId: "a",
  floodCounts: [
    { type: "quit", users: 142 },
    { type: "join", users: 138 },
  ],
  timestamp: time,
};
const formatted = new Intl.DateTimeFormat("en", {
  hour: "2-digit",
  minute: "2-digit",
}).format(time);

describe("EventFloodRow", () => {
  beforeEach(() => {
    env.touch = false;
  });

  it("shows a collapsed flood as one button", () => {
    render(
      <EventFloodRow group={flood} isExpanded={false} onToggle={vi.fn()} />,
    );
    const button = screen.getByRole("button");
    expect(button.getAttribute("aria-expanded")).toBe("false");
    expect(button.hasAttribute("data-event-flood")).toBe(true);
    expect(button.textContent).toContain("142 quit · 138 joined");
    expect(button.textContent).toContain("Show more");
    expect(button.textContent).toContain(formatted);
  });

  it("offers to collapse an expanded flood", () => {
    render(<EventFloodRow group={flood} isExpanded onToggle={vi.fn()} />);
    const button = screen.getByRole("button");
    expect(button.getAttribute("aria-expanded")).toBe("true");
    expect(button.textContent).toContain("Show less");
  });

  it("hands the clicked button to onToggle", () => {
    const onToggle = vi.fn();
    render(
      <EventFloodRow group={flood} isExpanded={false} onToggle={onToggle} />,
    );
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
    render(
      <EventFloodRow group={flood} isExpanded={false} onToggle={vi.fn()} />,
    );
    expect(screen.getByRole("button").classList.contains("min-h-11")).toBe(
      isTall,
    );
  });
});

describe("CollapsedEventMessage", () => {
  it("renders a per-user group as before, with no flood button", () => {
    const row = (type: "quit" | "join", sec: number): Message => ({
      id: `berry-${type}-${sec}`,
      type,
      content: "",
      timestamp: new Date(2026, 0, 10, 12, 0, sec),
      userId: "berry",
      channelId: "c1",
      serverId: "s1",
      reactions: [],
      replyMessage: null,
      mentioned: [],
      fromHistory: true,
    });
    const group: EventGroup = {
      type: "eventGroup",
      messages: [row("quit", 0), row("join", 1)],
      usernames: ["berry"],
      userSummaries: [
        {
          username: "berry",
          summary: "reconnected",
          timestamp: new Date(2026, 0, 10, 12, 0, 1),
          eventSequence: ["quit", "join"],
        },
      ],
      timestamp: new Date(2026, 0, 10, 12, 0, 1),
    };
    const { container } = render(
      <CollapsedEventMessage
        eventGroup={group}
        users={[]}
        onUsernameContextMenu={vi.fn()}
      />,
    );
    expect(container.textContent).toContain("berry reconnected");
    expect(container.querySelector("[data-event-flood]")).toBeNull();
  });
});
