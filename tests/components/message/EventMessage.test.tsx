import { render } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import {
  EventMessage,
  withBoldNick,
} from "../../../src/components/message/EventMessage";

describe("withBoldNick", () => {
  it("shows the new nick bold without the asterisks", () => {
    const { container } = render(
      <span>{withBoldNick("is now known as **wren**")}</span>,
    );
    expect(container.textContent).toBe("is now known as wren");
    expect(container.querySelector("strong")?.textContent).toBe("wren");
  });

  it("keeps the marker's place in a translated sentence", () => {
    const { container } = render(
      <span>{withBoldNick("は現在 **neko** として知られています")}</span>,
    );
    expect(container.textContent).toBe("は現在 neko として知られています");
    expect(container.querySelector("strong")?.textContent).toBe("neko");
  });

  it("leaves text without markers as it is", () => {
    const { container } = render(<span>{withBoldNick("changed nick")}</span>);
    expect(container.textContent).toBe("changed nick");
    expect(container.querySelector("strong")).toBeNull();
  });
});

describe("EventMessage", () => {
  const base = {
    id: "e1",
    timestamp: new Date("2026-10-20T07:21:00.000Z"),
    channelId: "c1",
    serverId: "s1",
    reactions: [],
    replyMessage: null,
    mentioned: [],
  };

  it("shows a line about us as its own sentence, with no nick before it", () => {
    const { container } = render(
      <EventMessage
        message={{
          ...base,
          type: "nick",
          userId: "oldme",
          content: "You are now known as **newme**",
          isOwnEvent: true,
        }}
        showDate={false}
        onUsernameContextMenu={() => {}}
      />,
    );
    const text = container.querySelector(".flex-1")?.textContent;
    expect(text).toBe("You are now known as newme");
  });

  it("puts another user's nick before their line", () => {
    const { container } = render(
      <EventMessage
        message={{
          ...base,
          type: "nick",
          userId: "op",
          content: "is now known as **op2**",
        }}
        showDate={false}
        onUsernameContextMenu={() => {}}
      />,
    );
    const text = container.querySelector(".flex-1")?.textContent;
    expect(text).toBe("op is now known as op2");
  });
});
