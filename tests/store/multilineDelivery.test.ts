import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { E2EE_UNPROTECTED_TAG } from "../../src/lib/e2ee/messageFlags";
import { e2eeSessionKey } from "../../src/lib/e2ee/session";
import ircClient from "../../src/lib/ircClient";
import type { AppState } from "../../src/store";
import useStore from "../../src/store";
import type { PrivateChat } from "../../src/types";

// A draft/multiline message reaches the user the same way a single line does.
const serverId = "ml-srv";

const feed = (...lines: string[]) =>
  (
    ircClient as unknown as {
      handleMessage: (data: string, serverId: string) => void;
    }
  ).handleMessage(`${lines.join("\r\n")}\r\n`, serverId);

const multiline = (from: string, target: string, ...lines: string[]) =>
  feed(
    `@msgid=b-${lines.length};time=2026-11-28T10:00:00.000Z :${from}!u@h BATCH +ml draft/multiline ${target}`,
    ...lines.map((l) => `@batch=ml :${from}!u@h PRIVMSG ${target} :${l}`),
    `:${from}!u@h BATCH -ml`,
  );

const bobChat: PrivateChat = {
  id: "pm-bob",
  username: "bob",
  serverId,
  unreadCount: 0,
  isMentioned: false,
  isOnline: undefined,
  lastActivity: new Date("2026-11-27T10:00:00.000Z"),
};

function seed(privateChats: PrivateChat[] = []) {
  useStore.setState({
    servers: [
      {
        id: serverId,
        name: "test",
        host: "irc.test",
        port: 6697,
        channels: [
          {
            id: "chan-lobby",
            name: "#lobby",
            isPrivate: false,
            serverId,
            unreadCount: 0,
            isMentioned: false,
            messages: [],
            users: [],
          },
        ],
        privateChats,
        isConnected: true,
        users: [],
      },
    ],
    messages: {},
    mentionLog: [],
    e2eeSessions: {},
    processedMessageIds: new Set<string>(),
  } as unknown as Partial<AppState>);
}

const bob = () =>
  useStore
    .getState()
    .servers.find((s) => s.id === serverId)
    ?.privateChats?.find((pc) => pc.username === "bob");

describe("multiline delivery", () => {
  beforeEach(() => {
    const internals = ircClient as unknown as {
      currentUsers: Map<string, { id: string; username: string }>;
    };
    internals.currentUsers.set(serverId, { id: "me", username: "me" });
    ircClient.nicks.set(serverId, "me");
    vi.spyOn(ircClient, "sendRaw").mockImplementation(() => {});
    vi.spyOn(HTMLMediaElement.prototype, "play").mockResolvedValue();
  });
  afterEach(() => {
    vi.restoreAllMocks();
    ircClient.nicks.delete(serverId);
    (
      ircClient as unknown as { currentUsers: Map<string, unknown> }
    ).currentUsers.delete(serverId);
  });

  it("puts a multiline channel mention in the mentions inbox", () => {
    seed();
    multiline("alice", "#lobby", "hey me", "look at this");
    expect(
      useStore.getState().mentionLog.map((m) => [m.channelName, m.content]),
    ).toEqual([["#lobby", "hey me\nlook at this"]]);
  });

  it("watches the sender of a multiline PM that opens a new chat", () => {
    seed();
    const monitorAdd = vi
      .spyOn(ircClient, "monitorAdd")
      .mockImplementation(() => {});
    multiline("bob", "me", "first", "second");
    expect(bob()).toBeDefined();
    expect(monitorAdd).toHaveBeenCalledWith(serverId, ["bob"]);
  });

  it("marks the sender online and moves the chat up", () => {
    seed([bobChat]);
    multiline("bob", "me", "one", "two");
    expect(bob()?.isOnline).toBe(true);
    expect(new Date(bob()?.lastActivity ?? 0).toISOString()).toBe(
      "2026-11-28T10:00:00.000Z",
    );
  });

  it("flags a plaintext multiline PM during an encrypted session", () => {
    seed([bobChat]);
    useStore.setState({
      e2eeSessions: {
        [e2eeSessionKey(serverId, "bob")]: { status: "established" },
      },
    } as unknown as Partial<AppState>);
    multiline("bob", "me", "plain", "text");
    const row = useStore.getState().messages[`${serverId}-pm-bob`]?.[0];
    expect(row?.content).toBe("plain\ntext");
    expect(row?.tags?.[E2EE_UNPROTECTED_TAG]).toBe("1");
  });
});
