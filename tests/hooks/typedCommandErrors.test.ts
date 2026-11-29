import { renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useMessageSending } from "../../src/hooks/useMessageSending";
import ircClient from "../../src/lib/ircClient";
import useStore from "../../src/store";
import type { Channel, PrivateChat, Server, User } from "../../src/types";

const SERVER = "s1";
const lounge = {
  id: "c1",
  name: "#lounge",
  users: [],
} as unknown as Channel;
const bob = { id: "pc-bob", username: "bob", serverId: SERVER } as PrivateChat;
const server = {
  id: SERVER,
  name: "net",
  channels: [lounge],
  privateChats: [bob],
  isConnected: true,
} as unknown as Server;
const me = { id: "me", username: "me", isOnline: true } as User;

type Place = "channel" | "private";

function run(text: string, place: Place = "channel") {
  const isChannel = place === "channel";
  const { result } = renderHook(() =>
    useMessageSending({
      selectedServerId: SERVER,
      selectedChannelId: isChannel ? lounge.id : null,
      selectedPrivateChatId: isChannel ? null : bob.id,
      selectedChannel: isChannel ? lounge : null,
      selectedPrivateChat: isChannel ? null : bob,
      currentUser: me,
      selectedColor: null,
      selectedFormatting: [],
      localReplyTo: null,
    }),
  );
  return result.current.sendMessage(text);
}

const receive = (...lines: string[]) =>
  (
    ircClient as unknown as {
      handleMessage(data: string, serverId: string): void;
    }
  ).handleMessage(`${lines.join("\r\n")}\r\n`, SERVER);

const replies = (chatId = lounge.id) =>
  (useStore.getState().messages[`${SERVER}-${chatId}`] ?? [])
    .filter((m) => m.type === "standard-reply")
    .map((m) => ({
      type: m.standardReplyType,
      command: m.standardReplyCommand,
      code: m.standardReplyCode,
      text: m.standardReplyMessage,
    }));
const serverNotices = () =>
  (useStore.getState().messages[`${SERVER}-server-notices`] ?? []).map(
    (m) => m.content,
  );

let sendRaw: ReturnType<typeof vi.spyOn>;
let capabilities: string[];

// The label we put on the last line we sent.
const sentLabel = () => {
  const line = sendRaw.mock.calls.at(-1)?.[1] as string;
  return /^@label=([^ ;]+) /.exec(line)?.[1];
};

beforeEach(() => {
  capabilities = ["labeled-response", "batch"];
  useStore.setState({
    servers: [server],
    messages: {},
    historyWindows: {},
  } as never);
  (ircClient as unknown as { servers: Map<string, unknown> }).servers.set(
    SERVER,
    {
      id: SERVER,
      name: "irc.test",
      channels: [{ name: "#lounge" }],
      capabilities,
    },
  );
  vi.spyOn(ircClient, "getNick").mockReturnValue("me");
  vi.spyOn(ircClient, "isSocketOpen").mockReturnValue(true);
  sendRaw = vi.spyOn(ircClient, "sendRaw").mockImplementation(() => {});
});

afterEach(() => {
  vi.restoreAllMocks();
  (ircClient as unknown as { servers: Map<string, unknown> }).servers.delete(
    SERVER,
  );
});

describe("an error that answers a command the user typed", () => {
  it("shows in the channel where /topic was typed", () => {
    run("/topic new words here");
    expect(sendRaw.mock.calls.at(-1)?.[1]).toMatch(
      /^@label=\S+ TOPIC #lounge :new words here$/,
    );

    receive(
      `@label=${sentLabel()} :irc.test 482 me #lounge :You're not channel operator`,
    );

    expect(replies()).toEqual([
      {
        type: "FAIL",
        command: "TOPIC",
        code: "482",
        text: "#lounge You're not channel operator",
      },
    ]);
    expect(serverNotices()).toEqual(["#lounge You're not channel operator"]);
  });

  it("shows in the private chat where an unknown command was typed", () => {
    run("/frobnicate now", "private");
    expect(sendRaw.mock.calls.at(-1)?.[1]).toMatch(
      /^@label=\S+ frobnicate now$/,
    );

    receive(
      `@label=${sentLabel()} :irc.test 421 me FROBNICATE :Unknown command`,
    );

    expect(replies(bob.id)).toEqual([
      expect.objectContaining({ code: "421", command: "FROBNICATE" }),
    ]);
    expect(replies()).toEqual([]);
  });

  it("shows an error from inside the labelled batch, and files the rest", () => {
    run("/invite carol");
    const label = sentLabel();

    receive(
      `@label=${label} :irc.test BATCH +r1 labeled-response`,
      "@batch=r1 :irc.test 461 me INVITE :Not enough parameters",
      "@batch=r1 :irc.test 705 me INVITE :Invites a user to a channel",
      ":irc.test BATCH -r1",
    );

    expect(replies()).toEqual([
      expect.objectContaining({ code: "461", command: "INVITE" }),
    ]);
    expect(serverNotices()).toEqual([
      "INVITE Not enough parameters",
      "INVITE Invites a user to a channel",
    ]);
  });

  it("shows a standard FAIL reply", () => {
    run("/setname New Name");
    receive(
      `@label=${sentLabel()} :irc.test FAIL SETNAME INVALID_REALNAME :Realname is not valid`,
    );

    expect(replies()).toEqual([
      expect.objectContaining({
        type: "FAIL",
        command: "SETNAME",
        code: "INVALID_REALNAME",
        text: "Realname is not valid",
      }),
    ]);
  });

  it("leaves an unlabelled error in Server Notices only", () => {
    run("/topic new words here");
    receive(":irc.test 482 me #lounge :You're not channel operator");

    expect(replies()).toEqual([]);
    expect(serverNotices()).toEqual(["#lounge You're not channel operator"]);
  });

  it("sends the command unlabelled on a server without labeled-response", () => {
    capabilities.splice(0);
    run("/frobnicate now");

    expect(sendRaw.mock.calls.at(-1)?.[1]).toBe("frobnicate now");
  });
});

describe("our JOIN inside a labelled reply", () => {
  it("adds the channel", () => {
    receive(
      "@label=x1 :irc.test BATCH +j1 labeled-response",
      "@batch=j1 :me!u@h JOIN #new",
      ":irc.test BATCH -j1",
    );

    expect(
      useStore.getState().servers[0].channels.map((c) => c.name),
    ).toContain("#new");
  });
});
