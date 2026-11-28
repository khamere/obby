import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MessageItem } from "../../src/components/message/MessageItem";
import useStore from "../../src/store";
import type { Channel, Message, Server } from "../../src/types";

vi.mock("../../src/lib/ircClient", () => ({
  default: {
    getCurrentUser: vi.fn(() => ({ id: "u1", username: "me", isOnline: true })),
    getNick: vi.fn(() => "me"),
    hasCapability: vi.fn(() => true),
    on: vi.fn(),
    sendRaw: vi.fn(),
  },
}));

vi.mock("../../src/hooks/useIsTouchInput", () => ({
  useIsTouchInput: () => true,
}));

vi.mock("../../src/components/mobile/MessageBottomSheet", () => ({
  default: ({ copyText }: { copyText?: string }) => (
    <div data-testid="message-sheet-copy-text">{copyText}</div>
  ),
}));

const channel: Channel = {
  id: "channel1",
  name: "#general",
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
  host: "irc.test.com",
  port: 6667,
  channels: [channel],
  privateChats: [],
  isConnected: true,
  users: [],
};

const message: Message = {
  id: "m1",
  msgid: "m1",
  type: "message",
  content: "\x02see\x02 you at \x0304,015\x03",
  timestamp: new Date(),
  userId: "alice",
  channelId: "channel1",
  serverId: "server1",
  reactions: [],
  replyMessage: null,
  mentioned: [],
};

beforeEach(() => {
  useStore.setState({ servers: [server] });
});
afterEach(cleanup);

describe("MessageItem long-press sheet", () => {
  it("offers the message text without IRC formatting for copying", () => {
    render(
      <MessageItem
        message={message}
        showDate={false}
        showHeader
        setReplyTo={vi.fn()}
        onUsernameContextMenu={vi.fn()}
        onReactClick={vi.fn()}
        onReactionUnreact={vi.fn()}
        onOpenReactionModal={vi.fn()}
        onDirectReaction={vi.fn()}
        onRedactMessage={vi.fn()}
        serverId="server1"
        channelId="channel1"
      />,
    );
    expect(screen.getByTestId("message-sheet-copy-text").textContent).toBe(
      "see you at 5",
    );
  });
});
