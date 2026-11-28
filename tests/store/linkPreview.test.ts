import { afterEach, beforeEach, describe, expect, it } from "vitest";
import ircClient from "../../src/lib/ircClient";
import useStore from "../../src/store";
import type { Message } from "../../src/types";

const KEY = "srv-1-chan-1";

const message: Message = {
  id: "with-link",
  msgid: "with-link",
  type: "message",
  content: "look https://example.com/page",
  timestamp: new Date(),
  userId: "alice",
  channelId: "chan-1",
  serverId: "srv-1",
  reactions: [],
  replyMessage: null,
  mentioned: [],
};

function setup() {
  useStore.setState({
    servers: [
      {
        id: "srv-1",
        name: "TestServer",
        host: "irc.example.com",
        port: 6667,
        channels: [
          {
            id: "chan-1",
            name: "#general",
            topic: "",
            users: [],
            messages: [],
            isPrivate: false,
            serverId: "srv-1",
            unreadCount: 0,
            isMentioned: false,
          },
        ],
        privateChats: [],
        isConnected: true,
        users: [],
      },
    ],
    messages: { [KEY]: [message] },
  });
}

const feed = (line: string) =>
  (
    ircClient as unknown as {
      handleMessage: (data: string, serverId: string) => void;
    }
  ).handleMessage(`${line}\r\n`, "srv-1");

describe("link preview tags", () => {
  beforeEach(setup);

  it("shows preview text exactly as the server escaped it once", () => {
    feed(
      String.raw`@+reply=with-link;obsidianirc/link-preview-title=C:\\server;obsidianirc/link-preview-snippet=verify\syour\spassword :irc.example.com TAGMSG #general`,
    );
    const stored = useStore
      .getState()
      .messages[KEY].find((m) => m.msgid === "with-link");
    expect(stored?.linkPreviewTitle).toBe("C:\\server");
    expect(stored?.linkPreviewSnippet).toBe("verify your password");
  });
});

describe("link preview tags on other replies", () => {
  beforeEach(() => {
    setup();
    useStore.setState((state) => ({
      servers: state.servers.map((s) => ({
        ...s,
        privateChats: [
          {
            id: "pm-bob",
            username: "bob",
            serverId: "srv-1",
            unreadCount: 0,
            isMentioned: false,
          },
        ],
      })),
      messages: {
        ...state.messages,
        "srv-1-pm-bob": [
          { ...message, id: "pm-link", msgid: "pm-link", channelId: "pm-bob" },
        ],
      },
    }));
    (
      ircClient as unknown as {
        currentUsers: Map<string, { id: string; username: string }>;
      }
    ).currentUsers.set("srv-1", { id: "me", username: "me" });
  });
  afterEach(() => {
    (
      ircClient as unknown as { currentUsers: Map<string, unknown> }
    ).currentUsers.delete("srv-1");
  });

  it("reads the message a +draft/reply tag names", () => {
    feed(
      "@+draft/reply=with-link;obsidianirc/link-preview-title=Example :irc.example.com TAGMSG #general",
    );
    const stored = useStore
      .getState()
      .messages[KEY].find((m) => m.msgid === "with-link");
    expect(stored?.linkPreviewTitle).toBe("Example");
  });

  it("finds the private chat of a preview aimed at our nick", () => {
    feed(
      "@+reply=pm-link;obsidianirc/link-preview-title=Example :bob!u@h TAGMSG Me",
    );
    const stored = useStore
      .getState()
      .messages["srv-1-pm-bob"].find((m) => m.msgid === "pm-link");
    expect(stored?.linkPreviewTitle).toBe("Example");
  });
});
