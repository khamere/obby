import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { MessageReply } from "../../src/components/message/MessageReply";
import type { Message } from "../../src/types";

afterEach(cleanup);

const reply = (overrides: Partial<Message>): Message => ({
  id: "m",
  type: "message",
  content: "hi",
  timestamp: new Date("2026-01-01T12:00:00.000Z"),
  userId: "mara",
  channelId: "c",
  serverId: "s",
  reactions: [],
  replyMessage: null,
  mentioned: [],
  ...overrides,
});

describe("MessageReply", () => {
  it("names the ranks a reply goes to in the reply bar", () => {
    render(
      <MessageReply
        replyMessage={reply({ statusPrefix: "@" })}
        theme="discord"
        statusTarget="@#lobby"
        onClose={vi.fn()}
      />,
    );
    const label = screen.getByText("to @#lobby");
    expect(label).toHaveAttribute(
      "title",
      "Only members with this rank or higher see this message",
    );
  });

  it("keeps the bridge marker next to a bridged author", () => {
    render(
      <MessageReply
        replyMessage={reply({ bridgedVia: "Bot" })}
        theme="discord"
        onUsernameClick={vi.fn()}
        onReplyClick={vi.fn()}
      />,
    );
    expect(screen.getByText("mara")).toBeInTheDocument();
    expect(screen.getByText("via Bot")).toBeInTheDocument();
  });

  it("shows the unwrapped name for a web user and no marker for an IRC user", () => {
    const { unmount } = render(
      <MessageReply
        replyMessage={reply({
          userId: "(Tobias)",
          displayNick: "Tobias",
          bridgedVia: "web",
        })}
        theme="discord"
        onUsernameClick={vi.fn()}
        onReplyClick={vi.fn()}
      />,
    );
    expect(screen.getByText("Tobias")).toBeInTheDocument();
    expect(screen.getByText("Tobias").getAttribute("data-nick")).toBe("Tobias");
    expect(screen.getByText("Tobias").getAttribute("data-nick-kind")).toBe(
      "reply",
    );
    expect(screen.getByText("via web")).toBeInTheDocument();
    unmount();
    render(
      <MessageReply
        replyMessage={reply({})}
        theme="discord"
        onUsernameClick={vi.fn()}
        onReplyClick={vi.fn()}
      />,
    );
    expect(screen.queryByText(/^via /)).toBeNull();
  });

  const sentAs = () => document.querySelector("[data-reply-sent-as]");

  it("tells above the message box what a reply will start with", () => {
    render(
      <MessageReply
        replyMessage={reply({ bridgedVia: "Bot" })}
        theme="discord"
        onClose={vi.fn()}
        sentAs="mara"
      />,
    );
    expect(sentAs()).toHaveTextContent("Sent as mara: …");
  });

  it("says nothing above the message box when a reply goes out as typed", () => {
    render(
      <MessageReply
        replyMessage={reply({})}
        theme="discord"
        onClose={vi.fn()}
      />,
    );
    expect(sentAs()).toBeNull();
  });

  it("says nothing on the quote inside a sent reply", () => {
    render(
      <MessageReply
        replyMessage={reply({ bridgedVia: "Bot" })}
        theme="discord"
        onReplyClick={vi.fn()}
        sentAs="mara"
      />,
    );
    expect(sentAs()).toBeNull();
  });
});
