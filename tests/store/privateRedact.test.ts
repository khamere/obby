import { afterEach, beforeEach, describe, expect, it } from "vitest";
import ircClient from "../../src/lib/ircClient";
import type { AppState } from "../../src/store";
import useStore from "../../src/store";
import { REDACTED_BY_TAG } from "../../src/store/helpers";
import type { Message } from "../../src/types";

// draft/message-redaction in a private chat: the server sends a peer's
// deletion with our nick as the target and our own with the peer's.
const serverId = "redact-srv";
const KEY = `${serverId}-pm-bob`;

const feed = (line: string) =>
  (
    ircClient as unknown as {
      handleMessage: (data: string, serverId: string) => void;
    }
  ).handleMessage(`${line}\r\n`, serverId);

const row = (msgid: string, userId: string): Message => ({
  id: msgid,
  msgid,
  type: "message",
  content: `said by ${userId}`,
  timestamp: new Date("2026-11-28T10:00:00.000Z"),
  userId,
  channelId: "pm-bob",
  serverId,
  reactions: [],
  replyMessage: null,
  mentioned: [],
});

describe("deleting a private message", () => {
  beforeEach(() => {
    useStore.setState({
      servers: [
        {
          id: serverId,
          name: "test",
          host: "irc.test",
          port: 6697,
          channels: [],
          privateChats: [
            {
              id: "pm-bob",
              username: "bob",
              serverId,
              unreadCount: 0,
              isMentioned: false,
            },
          ],
          isConnected: true,
          users: [],
        },
      ],
      messages: { [KEY]: [row("from-bob", "bob"), row("from-me", "me")] },
    } as unknown as Partial<AppState>);
    (
      ircClient as unknown as {
        currentUsers: Map<string, { id: string; username: string }>;
      }
    ).currentUsers.set(serverId, { id: "me", username: "me" });
  });
  afterEach(() => {
    (
      ircClient as unknown as { currentUsers: Map<string, unknown> }
    ).currentUsers.delete(serverId);
  });

  const types = () =>
    useStore.getState().messages[KEY].map((m) => [m.msgid, m.type]);

  it("removes the line the peer deleted", () => {
    feed(":bob!u@h REDACT Me from-bob");
    expect(types()).toEqual([
      ["from-bob", "system"],
      ["from-me", "message"],
    ]);
  });

  it("credits the deletion to the peer whatever the case of their nick", () => {
    feed(":BOB!u@h REDACT me from-bob");
    expect(useStore.getState().messages[KEY][0].tags?.[REDACTED_BY_TAG]).toBe(
      "sender",
    );
  });

  it("keeps the peer's credit when the deletion arrives again", () => {
    feed(":bob!u@h REDACT me from-bob");
    feed(":bob!u@h REDACT me from-bob");
    expect(useStore.getState().messages[KEY][0].tags?.[REDACTED_BY_TAG]).toBe(
      "sender",
    );
  });

  it("removes the line we deleted", () => {
    feed(":me!u@h REDACT bob from-me");
    expect(types()).toEqual([
      ["from-bob", "message"],
      ["from-me", "system"],
    ]);
  });
});
