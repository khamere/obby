import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MessageItem } from "../../src/components/message/MessageItem";
import useStore from "../../src/store";
import type { Channel, Message, Server } from "../../src/types";

vi.mock("../../src/lib/ircClient", () => ({
  default: {
    getCurrentUser: vi.fn(() => ({
      id: "u1",
      username: "alice",
      isOnline: true,
    })),
    getNick: vi.fn(() => "alice"),
    hasCapability: vi.fn(() => false),
    on: vi.fn(),
    sendRaw: vi.fn(),
  },
}));

const channel: Channel = {
  id: "channel1",
  name: "#chan",
  topic: "",
  isPrivate: false,
  serverId: "server1",
  unreadCount: 0,
  isMentioned: false,
  messages: [],
  users: [],
};

const server: Server = {
  id: "server1",
  name: "Test Server",
  host: "irc.example.com",
  port: 6667,
  channels: [channel],
  privateChats: [],
  isConnected: true,
  users: [],
};

const baseProps = {
  showDate: false,
  showHeader: true,
  setReplyTo: vi.fn(),
  onUsernameContextMenu: vi.fn(),
  onReactClick: vi.fn(),
  onReactionUnreact: vi.fn(),
  onOpenReactionModal: vi.fn(),
  onDirectReaction: vi.fn(),
  serverId: "server1",
  channelId: "channel1",
};

const action = (content: string): Message => ({
  id: "m1",
  msgid: "m1",
  type: "message",
  content,
  timestamp: new Date("2026-11-01T10:00:00Z"),
  userId: "bob",
  channelId: "channel1",
  serverId: "server1",
  reactions: [],
  replyMessage: null,
  mentioned: [],
});

const actionRow = (container: HTMLElement) =>
  container.querySelector('[data-message-id="m1"] .italic');

beforeEach(() => {
  useStore.setState({ servers: [server] });
});

afterEach(() => {
  cleanup();
});

describe("an action from another client", () => {
  it("shows a colour as colour, without its digits or control codes", () => {
    const { container } = render(
      <MessageItem
        message={action("\u0001ACTION is \u000304red\u000f now\u0001")}
        {...baseProps}
      />,
    );

    const row = actionRow(container);
    expect(row?.textContent).toBe("bob is red now");
    const red = Array.from(row?.querySelectorAll("span") ?? []).find(
      (span) => span.textContent === "red",
    );
    expect(red?.style.color).not.toBe("");
  });

  it("makes a link clickable and opens it through the warning", () => {
    const { container } = render(
      <MessageItem
        message={action("\u0001ACTION reads https://example.com/page\u0001")}
        {...baseProps}
      />,
    );

    const link = actionRow(container)?.querySelector("a");
    expect(link?.getAttribute("href")).toBe("https://example.com/page");
    fireEvent.click(link as HTMLAnchorElement);
    expect(screen.getByRole("dialog")).toBeInTheDocument();
  });

  it("keeps the last character when the closing marker is missing", () => {
    const { container } = render(
      <MessageItem
        message={action("\u0001ACTION waves goodbye")}
        {...baseProps}
      />,
    );

    expect(actionRow(container)?.textContent).toBe("bob waves goodbye");
  });
});
