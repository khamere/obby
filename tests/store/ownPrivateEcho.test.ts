import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import ircClient from "../../src/lib/ircClient";
import type { AppState } from "../../src/store";
import useStore from "../../src/store";
import { generateDeterministicId } from "../../src/store/helpers";
import * as storage from "../../src/store/localStorage";
import type { PrivateChat } from "../../src/types";

// Our own private message comes back from the server: the echo of a line we
// sent here, or a line we sent from another session of the same account.
const serverId = "own-echo-srv";

const feed = (...lines: string[]) =>
  (
    ircClient as unknown as {
      handleMessage: (data: string, serverId: string) => void;
    }
  ).handleMessage(`${lines.join("\r\n")}\r\n`, serverId);

function chat(username: string): PrivateChat {
  return {
    id: `pm-${username}`,
    username,
    serverId,
    unreadCount: 0,
    isMentioned: false,
  };
}

function seed(privateChats: PrivateChat[] = []) {
  useStore.setState({
    servers: [
      {
        id: serverId,
        name: "test",
        host: "irc.test",
        port: 6697,
        channels: [],
        privateChats,
        isConnected: true,
        users: [],
      },
    ],
    messages: {},
    processedMessageIds: new Set<string>(),
  } as unknown as Partial<AppState>);
}

const chats = () =>
  useStore.getState().servers.find((s) => s.id === serverId)?.privateChats ??
  [];

const rows = (chatId: string) =>
  (useStore.getState().messages[`${serverId}-${chatId}`] ?? []).map(
    (m) => `${m.userId}: ${m.content}`,
  );

const backing = new Map<string, string>();

describe("own private message echo", () => {
  beforeEach(() => {
    backing.clear();
    vi.mocked(window.localStorage.getItem).mockImplementation(
      (k: string) => backing.get(k) ?? null,
    );
    vi.mocked(window.localStorage.setItem).mockImplementation(
      (k: string, v: string) => {
        backing.set(k, v);
      },
    );
    const internals = ircClient as unknown as {
      currentUsers: Map<string, { id: string; username: string }>;
    };
    internals.currentUsers.set(serverId, { id: "me", username: "me" });
    ircClient.nicks.set(serverId, "me");
    vi.spyOn(ircClient, "sendRaw").mockImplementation(() => {});
    vi.spyOn(ircClient, "hasCapability").mockImplementation(
      (_id, cap) => cap === "echo-message",
    );
  });
  afterEach(() => {
    vi.restoreAllMocks();
    ircClient.nicks.delete(serverId);
    (
      ircClient as unknown as { currentUsers: Map<string, unknown> }
    ).currentUsers.delete(serverId);
  });

  it("lists the chat for a line we sent from another session", () => {
    seed();
    feed(
      "@msgid=e1;time=2026-11-28T10:00:00.000Z :me!u@h PRIVMSG bob :sent elsewhere",
    );
    const bob = chats().find((pc) => pc.username === "bob");
    expect(bob).toBeDefined();
    expect(rows(bob?.id ?? "")).toEqual(["me: sent elsewhere"]);
    expect(
      useStore.getState().ui.perServerSelections[serverId]
        ?.selectedPrivateChatId ?? null,
    ).toBeNull();
  });

  it("knows our own nick in any case", () => {
    seed([chat("bob")]);
    feed(
      "@msgid=e2;time=2026-11-28T10:00:00.000Z :ME!u@h PRIVMSG bob :shouted nick",
    );
    expect(chats().map((pc) => pc.username)).toEqual(["bob"]);
    expect(rows("pm-bob")).toEqual(["ME: shouted nick"]);
  });

  it("keeps the line of a chat the user closed without listing the chat again", () => {
    seed();
    storage.closedChats.record(
      serverId,
      "bob",
      new Date("2026-11-28T09:00:00.000Z"),
    );
    feed(
      "@msgid=e3;time=2026-11-28T10:00:00.000Z :me!u@h PRIVMSG bob :after close",
    );
    expect(chats()).toEqual([]);
    expect(storage.closedChats.closedAt(serverId, "bob")).toBeDefined();
    expect(rows(generateDeterministicId(serverId, "bob"))).toEqual([
      "me: after close",
    ]);
  });

  it("deletes the kept line of a closed chat when we delete it from another session", () => {
    seed();
    storage.closedChats.record(
      serverId,
      "bob",
      new Date("2026-11-28T09:00:00.000Z"),
    );
    feed(
      "@msgid=e7;time=2026-11-28T10:00:00.000Z :me!u@h PRIVMSG bob :regretted",
      ":me!u@h REDACT bob e7",
    );
    expect(
      useStore
        .getState()
        .messages[
          `${serverId}-${generateDeterministicId(serverId, "bob")}`
        ]?.map((m) => m.type),
    ).toEqual(["system"]);
  });

  it("lists the chat for a multiline message we sent from another session", () => {
    seed();
    feed(
      "@msgid=b1;time=2026-11-28T10:00:00.000Z :me!u@h BATCH +ml draft/multiline bob",
      "@batch=ml :me!u@h PRIVMSG bob :first",
      "@batch=ml :me!u@h PRIVMSG bob :second",
      ":me!u@h BATCH -ml",
    );
    const bob = chats().find((pc) => pc.username === "bob");
    expect(bob).toBeDefined();
    expect(rows(bob?.id ?? "")).toEqual(["me: first\nsecond"]);
  });

  it("lists no chat and keeps no row for a line that can carry a password", () => {
    seed();
    feed(
      "@msgid=e5;time=2026-11-28T10:00:00.000Z :me!u@h PRIVMSG bob :identify hunter2",
      "@msgid=e6;time=2026-11-28T10:00:01.000Z :me!u@h PRIVMSG NickServ :hello",
    );
    expect(chats()).toEqual([]);
    expect(Object.keys(useStore.getState().messages)).toEqual([]);
  });

  it("lists no chat for a line we sent to the ops of a channel", () => {
    seed();
    feed(
      "@msgid=e4;time=2026-11-28T10:00:00.000Z :me!u@h PRIVMSG @#ops :ops only",
    );
    expect(chats()).toEqual([]);
  });
});
