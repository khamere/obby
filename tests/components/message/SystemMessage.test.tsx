import { i18n } from "@lingui/core";
import { render } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { SystemMessage } from "../../../src/components/message/SystemMessage";
import type { Message } from "../../../src/types";

const topicLine = (extra: Partial<Message>): Message => ({
  id: "topic-1",
  type: "system",
  userId: "op",
  content: "changed the topic to: welcome",
  timestamp: new Date(2026, 9, 20, 19, 21),
  channelId: "c1",
  serverId: "s1",
  reactions: [],
  replyMessage: null,
  mentioned: [],
  ...extra,
});

describe("SystemMessage", () => {
  afterEach(() => i18n.activate("en"));

  it("names who changed the topic", () => {
    const { container } = render(
      <SystemMessage message={topicLine({ actor: "op" })} />,
    );
    expect(container.textContent).toContain("op changed the topic to: welcome");
  });

  it("keeps the setter's nick on the line of the topic text", () => {
    const { container } = render(
      <SystemMessage message={topicLine({ actor: "op" })} />,
    );
    const wrapper = container.querySelector("[data-link-wrapper]");
    expect(wrapper?.parentElement?.className).toContain(
      "[&>[data-link-wrapper]]:inline",
    );
  });

  it("shows our own topic change as its own sentence", () => {
    const { container } = render(
      <SystemMessage
        message={topicLine({
          content: "You changed the topic to: welcome",
          isOwnEvent: true,
        })}
      />,
    );
    expect(container.textContent).toContain(
      "You changed the topic to: welcome",
    );
    expect(container.textContent).not.toContain("op ");
  });

  it("shows the time in the app's language", () => {
    i18n.load("de", {});
    i18n.activate("de");
    const { container } = render(<SystemMessage message={topicLine({})} />);
    expect(container.textContent).toContain("19:21");
    expect(container.textContent).not.toMatch(/PM/);
  });

  it("keeps the time on one line beside a long topic", () => {
    const { container } = render(
      <SystemMessage message={topicLine({ actor: "op" })} />,
    );
    const time = [...container.querySelectorAll("div")].find(
      (el) => el.children.length === 0 && /\d/.test(el.textContent ?? ""),
    );
    expect(time?.className).toContain("whitespace-nowrap");
    expect(time?.className).toContain("shrink-0");
  });
});
