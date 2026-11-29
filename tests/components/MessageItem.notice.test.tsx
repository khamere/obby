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
  onRedactMessage: vi.fn(),
  serverId: "server1",
  channelId: "channel1",
};

function makeMessage(overrides: Partial<Message> = {}): Message {
  return {
    id: "m1",
    msgid: "m1",
    type: "notice",
    content: "build passed",
    timestamp: new Date(),
    userId: "bot",
    channelId: "channel1",
    serverId: "server1",
    reactions: [],
    replyMessage: null,
    mentioned: [],
    ...overrides,
  };
}

beforeEach(() => {
  useStore.setState({ servers: [server] });
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("a notice row", () => {
  it("says it is a notice in a channel", () => {
    render(<MessageItem message={makeMessage()} {...baseProps} />);
    expect(screen.getByText("build passed")).toBeInTheDocument();
    expect(screen.getByText("Notice")).toBeInTheDocument();
  });

  it("leaves a message unlabelled", () => {
    render(
      <MessageItem message={makeMessage({ type: "message" })} {...baseProps} />,
    );
    expect(screen.queryByText("Notice")).not.toBeInTheDocument();
  });

  it("leaves the notices of Server Notices unlabelled", () => {
    render(
      <MessageItem
        message={makeMessage({ channelId: "server-notices" })}
        {...baseProps}
        channelId={undefined}
      />,
    );
    expect(screen.queryByText("Notice")).not.toBeInTheDocument();
  });
});

describe("a line sent to a channel's ranks", () => {
  it("names the ranks it was sent to", () => {
    render(
      <MessageItem
        message={makeMessage({ type: "message", statusPrefix: "@" })}
        {...baseProps}
      />,
    );
    const label = screen.getByText("to @#chan");
    expect(label).toHaveAttribute(
      "title",
      "Only members with this rank or higher see this message",
    );
  });

  it("names nothing for a line to the whole channel", () => {
    render(
      <MessageItem message={makeMessage({ type: "message" })} {...baseProps} />,
    );
    expect(screen.queryByText(/^to /)).not.toBeInTheDocument();
  });
});
