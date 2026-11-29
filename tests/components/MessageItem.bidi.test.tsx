import { readFileSync } from "node:fs";
import { join } from "node:path";
import { cleanup, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MessageItem } from "../../src/components/message/MessageItem";
import { EnhancedLinkWrapper } from "../../src/components/ui/LinkWrapper";
import { processMarkdownInText } from "../../src/lib/ircUtils";
import useStore from "../../src/store";
import type { Channel, Message, Server } from "../../src/types";

const currentUser = { id: "u1", username: "mattf", isOnline: true };

vi.mock("../../src/lib/ircClient", () => ({
  default: {
    getCurrentUser: vi.fn(() => ({
      id: "u1",
      username: "mattf",
      isOnline: true,
    })),
    getNick: vi.fn(() => "mattf"),
    hasCapability: vi.fn(() => false),
    on: vi.fn(),
    sendRaw: vi.fn(),
  },
}));

const mockChannel: Channel = {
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

const mockServer: Server = {
  id: "server1",
  name: "Test Server",
  host: "irc.test.com",
  port: 6667,
  channels: [mockChannel],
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

let idCounter = 0;
function makeMessage(overrides: Partial<Message> = {}): Message {
  idCounter++;
  return {
    id: `m${idCounter}`,
    msgid: `m${idCounter}`,
    type: "message",
    content: "some words",
    timestamp: new Date(),
    userId: "alice",
    channelId: "channel1",
    serverId: "server1",
    reactions: [],
    replyMessage: null,
    mentioned: [],
    ...overrides,
  };
}

// jsdom does not lay out bidi text, so we check that the app's stylesheet
// isolates every link and name in chat text, which is what keeps a sender's
// U+202E from reversing them.
const ISOLATING_RULES = readFileSync(
  join(__dirname, "../../src/index.css"),
  "utf8",
)
  .replace(/\/\*[\s\S]*?\*\//g, "")
  .match(/[^{}]+\{[^{}]*unicode-bidi:\s*isolate[^{}]*\}/g);

beforeEach(() => {
  useStore.setState({ servers: [mockServer] });
  const style = document.createElement("style");
  style.textContent = (ISOLATING_RULES ?? []).join("\n");
  document.head.appendChild(style);
});

afterEach(() => {
  cleanup();
  document.head.innerHTML = "";
  vi.clearAllMocks();
});

const isolated = (el: Element | null) =>
  !!el && getComputedStyle(el).unicodeBidi === "isolate";

describe("bidi isolation in chat text", () => {
  it("isolates links and addressed names in a message", () => {
    const { container } = render(
      <MessageItem
        message={makeMessage({
          content: "\u202Ebob: see https://example.com/x now",
          mentioned: ["bob"],
        })}
        {...baseProps}
      />,
    );
    expect(isolated(container.querySelector("a[href]"))).toBe(true);
    expect(isolated(container.querySelector(".addressed-name"))).toBe(true);
  });

  it("isolates a Markdown link", () => {
    const { container } = render(
      <EnhancedLinkWrapper>
        {processMarkdownInText(
          "\u202E**see** [example.com](https://evil.test/x)",
          false,
          true,
          "k",
        )}
      </EnhancedLinkWrapper>,
    );
    expect(isolated(container.querySelector("a[href]"))).toBe(true);
  });
});
