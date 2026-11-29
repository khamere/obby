import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MessageItem } from "../../src/components/message/MessageItem";
import { LONG_PRESS_DELAY_MS } from "../../src/hooks/useLongPress";
import { E2EE_UNDECRYPTABLE_TAG } from "../../src/lib/e2ee/messageFlags";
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

const renderRow = (row: Message) =>
  render(
    <MessageItem
      message={row}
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

const holdRow = (container: HTMLElement, id: string) => {
  const row = container.querySelector(`[data-message-id="${id}"]`);
  if (!row) throw new Error("message row not rendered");
  vi.useFakeTimers();
  fireEvent.touchStart(row, { touches: [{ clientX: 10, clientY: 10 }] });
  act(() => {
    vi.advanceTimersByTime(LONG_PRESS_DELAY_MS);
  });
  fireEvent.touchEnd(row);
  vi.useRealTimers();
};

beforeEach(() => {
  useStore.setState({ servers: [server] });
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("MessageItem long-press sheet", () => {
  it("copies the message text without IRC formatting and closes", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal("navigator", { ...navigator, clipboard: { writeText } });
    const { container } = renderRow(message);

    holdRow(container, "m1");
    fireEvent.click(screen.getByRole("button", { name: "Copy" }));

    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(writeText).toHaveBeenCalledWith("see you at 5");
  });

  it("offers no Copy for a replayed message it cannot decrypt", () => {
    const { container } = renderRow({
      ...message,
      id: "m2",
      msgid: "m2",
      content: "+OK ciphertext-carrier",
      tags: { [E2EE_UNDECRYPTABLE_TAG]: "1" },
    });

    holdRow(container, "m2");

    expect(screen.getByRole("dialog")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Copy" })).toBeNull();
  });
});
