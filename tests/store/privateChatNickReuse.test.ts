import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import ircClient from "../../src/lib/ircClient";
import useStore from "../../src/store";
import {
  generateDeterministicId,
  newPrivateChatId,
} from "../../src/store/helpers";
import type { Server } from "../../src/types";
import { installLocalStorageBacking } from "../fixtures/localStorageBacking";

// A chat keeps its id when its peer changes nick. Someone else can then take
// the old nick and write to us, and that person must get a chat of their own.
const serverId = "reuse-srv";

function seed() {
  ircClient.nicks.set(serverId, "me");
  (
    ircClient as unknown as { currentUsers: Map<string, unknown> }
  ).currentUsers.set(serverId, { id: "me", username: "me", isOnline: true });
  const server = {
    id: serverId,
    name: "Example",
    host: "irc.example.org",
    port: 6697,
    isConnected: true,
    users: [],
    channels: [],
    privateChats: [],
    capabilities: [],
  } as unknown as Server;
  ircClient.servers.set(serverId, { ...server } as never);
  useStore.setState({
    servers: [server],
    messages: {},
    activeBatches: {},
    processedMessageIds: new Set(),
  });
}

function feed(line: string) {
  (
    ircClient as unknown as {
      handleMessage(data: string, serverId: string): void;
    }
  ).handleMessage(`${line}\r\n`, serverId);
}

const chats = () => useStore.getState().servers[0].privateChats ?? [];
const chat = (nick: string) => chats().find((pc) => pc.username === nick);
const texts = (nick: string) =>
  (useStore.getState().messages[`${serverId}-${chat(nick)?.id}`] ?? [])
    .filter((m) => m.type === "message")
    .map((m) => m.content);

describe("a nick taken over after its holder renamed", () => {
  beforeEach(() => {
    vi.spyOn(ircClient, "sendRaw").mockImplementation(() => {});
    seed();
  });
  afterEach(() => vi.restoreAllMocks());

  test("the new holder of the nick gets a chat of their own", () => {
    feed(":alice!u@one.example PRIVMSG me :hello from the first alice");
    feed(":alice!u@one.example NICK carol");
    feed(":alice!u@two.example PRIVMSG me :hello from the second alice");

    expect(chats().map((pc) => pc.username)).toEqual(["carol", "alice"]);
    expect(new Set(chats().map((pc) => pc.id)).size).toBe(2);
    expect(texts("carol")).toEqual(["hello from the first alice"]);
    expect(texts("alice")).toEqual(["hello from the second alice"]);
  });

  test("a chat reopened under the old nick after both chats close shows none of the first holder's lines", () => {
    installLocalStorageBacking();
    feed(":alice!u@one.example PRIVMSG me :hello from the first alice");
    feed(":alice!u@one.example NICK carol");
    feed(":alice!u@two.example PRIVMSG me :hello from the second alice");
    const { deletePrivateChat } = useStore.getState();
    deletePrivateChat(serverId, chat("carol")?.id ?? "");
    deletePrivateChat(serverId, chat("alice")?.id ?? "");

    feed(":alice!u@two.example PRIVMSG me :back again");

    expect(texts("alice")).toEqual(["back again"]);
  });

  test("our line to the old nick from another session stays out of the renamed chat", () => {
    installLocalStorageBacking();
    feed(":alice!u@one.example PRIVMSG me :hello from the first alice");
    feed(":alice!u@one.example NICK carol");
    feed(":alice!u@two.example PRIVMSG me :hello from the second alice");
    useStore.getState().deletePrivateChat(serverId, chat("alice")?.id ?? "");

    feed(":me!u@me.example PRIVMSG alice :sent from another session");

    expect(texts("carol")).toEqual(["hello from the first alice"]);
  });

  test("a chat with a nick no other chat had keeps the id its nick gives", () => {
    feed(":alice!u@one.example PRIVMSG me :hi");
    expect(chat("alice")?.id).toBe(generateDeterministicId(serverId, "alice"));
  });
});

describe("newPrivateChatId", () => {
  test("is the id the nick gives while no chat holds it", () => {
    expect(newPrivateChatId("s", "alice", [{ id: "other" }])).toBe(
      generateDeterministicId("s", "alice"),
    );
  });

  test("is another id while a renamed chat still holds it", () => {
    const taken = generateDeterministicId("s", "alice");
    const id = newPrivateChatId("s", "alice", [{ id: taken }]);
    expect(id).not.toBe(taken);
    expect(id).toMatch(/^[0-9a-f-]{36}$/);
  });
});
