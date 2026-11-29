import { renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useMessageSending } from "../../src/hooks/useMessageSending";
import { base64DecodeUtf8 } from "../../src/lib/base64";
import { parseMultilineLimits } from "../../src/lib/irc/multiline";
import ircClient from "../../src/lib/ircClient";
import { parseMessageTags } from "../../src/lib/ircUtils";
import useStore from "../../src/store";
import type {
  Channel,
  Message,
  PrivateChat,
  Server,
  User,
} from "../../src/types";

// A line goes out only over an open connection.
beforeEach(() => {
  vi.spyOn(ircClient, "isSocketOpen").mockReturnValue(true);
});

const bot = (username: string) => ({
  id: username,
  username,
  isOnline: true,
  isBot: true,
});

const channel = {
  id: "c1",
  name: "#lobby",
  users: [bot("_cloudbot"), bot("netbot")],
} as unknown as Channel;

const server = {
  id: "s1",
  name: "net",
  channels: [channel],
  privateChats: [],
  botCommands: {
    _cloudbot: [
      { name: "stats", options: [{ name: "domain", type: "string" }] },
      { name: "pkg" },
    ],
    netbot: [{ name: "pkg" }],
  },
  bots: {
    _cloudbot: { bot_id: "draft-bot-cmds:_cloudbot", scope: "channel" },
    netbot: { bot_id: "4", scope: "server" },
  },
  cmdsAvailable: ["stats"],
} as unknown as Server;

const me = { id: "me", username: "me", isOnline: true };

type Selection = Pick<
  Parameters<typeof useMessageSending>[0],
  | "selectedChannelId"
  | "selectedPrivateChatId"
  | "selectedChannel"
  | "selectedPrivateChat"
>;

const inLobby: Selection = {
  selectedChannelId: "c1",
  selectedPrivateChatId: null,
  selectedChannel: channel,
  selectedPrivateChat: null,
};

function runCommand(
  text: string,
  currentUser: User | null = null,
  selection: Selection = inLobby,
) {
  const { result } = renderHook(() =>
    useMessageSending({
      selectedServerId: "s1",
      ...selection,
      currentUser,
      selectedColor: null,
      selectedFormatting: [],
      localReplyTo: null,
    }),
  );
  result.current.sendMessage(text);
}

function sentBotCommand(sendRaw: ReturnType<typeof vi.spyOn>) {
  const line: string = sendRaw.mock.calls[0][1];
  const tag = /\+draft\/bot-cmd=(\S+)/.exec(line);
  return tag ? JSON.parse(base64DecodeUtf8(tag[1])) : null;
}

describe("slash commands shared by the server and bots", () => {
  beforeEach(() => {
    useStore.setState({ servers: [server] });
    vi.restoreAllMocks();
    vi.spyOn(ircClient, "isSocketOpen").mockReturnValue(true);
  });

  it("runs a bare name on the server", () => {
    const sendRaw = vi.spyOn(ircClient, "sendRaw").mockImplementation(() => {});
    runCommand("/stats Valware");
    expect(sendRaw).toHaveBeenCalledWith("s1", "stats Valware");
  });

  it("opens the profile on /whois even where the server lists whois", () => {
    const sendRaw = vi.spyOn(ircClient, "sendRaw").mockImplementation(() => {});
    const openProfile = vi.fn();
    const realOpenProfile = useStore.getState().openProfile;
    useStore.setState({
      servers: [{ ...server, cmdsAvailable: ["whois"] }],
      openProfile,
    });
    runCommand("/whois alice");
    useStore.setState({ openProfile: realOpenProfile });
    expect(openProfile).toHaveBeenCalledWith("s1", "alice");
    expect(sendRaw).not.toHaveBeenCalled();
  });

  it("sends the name to the bot it is addressed to", () => {
    const sendRaw = vi.spyOn(ircClient, "sendRaw").mockImplementation(() => {});
    runCommand("/stats@_cloudbot example.com");
    expect(sentBotCommand(sendRaw)).toMatchObject({
      name: "stats",
      bot: "_cloudbot",
    });
  });

  it("sends a bare name two bots offer to the network bot", () => {
    const sendRaw = vi.spyOn(ircClient, "sendRaw").mockImplementation(() => {});
    runCommand("/pkg");
    expect(sentBotCommand(sendRaw)).toMatchObject({
      name: "pkg",
      bot: "netbot",
    });
  });
});

describe("our own line on a server that echoes it", () => {
  const withCaps = (...caps: string[]) =>
    vi
      .spyOn(ircClient, "hasCapability")
      .mockImplementation((_, cap) => caps.includes(cap));
  const ownLines = () => useStore.getState().messages["s1-c1"] ?? [];

  beforeEach(() => {
    vi.useFakeTimers();
    useStore.setState({ servers: [server], messages: {} });
    vi.spyOn(ircClient, "sendRaw").mockImplementation(() => {});
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("shows it as pending and marks it not confirmed when no echo arrives", () => {
    withCaps("labeled-response", "echo-message", "batch");
    runCommand("hello", me);
    expect(ownLines()).toMatchObject([{ content: "hello", status: "pending" }]);

    vi.advanceTimersByTime(30_000);
    expect(ownLines()).toMatchObject([
      { content: "hello", status: "unconfirmed" },
    ]);
  });

  it("keeps it pending while it waits behind other lines", () => {
    withCaps("labeled-response", "echo-message", "batch");
    const hasWaitingLines = vi
      .spyOn(ircClient, "hasWaitingLines")
      .mockReturnValue(true);
    runCommand("hello", me);
    vi.advanceTimersByTime(30_000);
    expect(ownLines()).toMatchObject([{ content: "hello", status: "pending" }]);

    hasWaitingLines.mockReturnValue(false);
    vi.advanceTimersByTime(30_000);
    expect(ownLines()).toMatchObject([{ content: "hello", status: "pending" }]);
    vi.advanceTimersByTime(30_000);
    expect(ownLines()).toMatchObject([
      { content: "hello", status: "unconfirmed" },
    ]);
  });

  it("asks whether lines wait only once its own line is handed over", () => {
    withCaps("labeled-response", "echo-message", "batch");
    const calls: string[] = [];
    vi.spyOn(ircClient, "sendRaw").mockImplementation(() => {
      calls.push("sendRaw");
    });
    vi.spyOn(ircClient, "hasWaitingLines").mockImplementation(() => {
      calls.push("hasWaitingLines");
      return false;
    });
    runCommand("hello", me);
    expect(calls).toEqual(["sendRaw", "hasWaitingLines"]);
  });

  it("shows each part of a long line as a pending row with a label of its own", () => {
    withCaps("labeled-response", "echo-message", "batch");
    const sent: string[] = [];
    vi.spyOn(ircClient, "sendRaw").mockImplementation((_, line) => {
      sent.push(line);
    });
    // 200 Cyrillic letters are 400 bytes, and a line to #lobby carries 377.
    runCommand("д".repeat(200), me);

    const rows = ownLines();
    expect(rows).toHaveLength(2);
    expect(rows.map((m) => m.status)).toEqual(["pending", "pending"]);
    expect(new Set(rows.map((m) => m.pendingLabel)).size).toBe(2);
    expect(sent).toEqual(
      rows.map((m) => `@label=${m.pendingLabel} PRIVMSG #lobby :${m.content}`),
    );
    expect(rows.map((m) => m.content).join("")).toBe("д".repeat(200));
  });

  it("retries a failed line as a reply, with its formatting", () => {
    withCaps("labeled-response", "echo-message", "batch");
    const sent: string[] = [];
    vi.spyOn(ircClient, "sendRaw").mockImplementation((_, line) => {
      sent.push(line);
    });
    const { result } = renderHook(() =>
      useMessageSending({
        selectedServerId: "s1",
        ...inLobby,
        currentUser: me,
        selectedColor: null,
        selectedFormatting: ["bold"],
        localReplyTo: { id: "r", msgid: "r1", userId: "bob" } as Message,
      }),
    );
    result.current.sendMessage("hello");
    vi.advanceTimersByTime(30_000);
    const [row] = ownLines();
    expect(row.status).toBe("unconfirmed");

    useStore.getState().resendFailedMessage(row.id);

    const withoutLabel = (line: string) => line.replace(/label=[^ ;]+/, "");
    expect(sent).toHaveLength(2);
    expect(sent[0]).toContain("\x02");
    expect(sent[0]).toContain("+draft/reply=r1");
    expect(withoutLabel(sent[1])).toBe(withoutLabel(sent[0]));
  });

  it("waits for the echo before it shows the line", () => {
    withCaps("echo-message");
    runCommand("hello", me);
    expect(ownLines()).toEqual([]);
  });
});

// A message id is the server's own text, so it can hold the characters that
// end a tag value.
describe("a reply to a message whose id needs escaping", () => {
  const msgid = "id;1 x\\y";
  const replyTags = (line: string) =>
    parseMessageTags(line.slice(0, line.indexOf(" ")));
  const expectReplyTo = (line: string) =>
    expect(replyTags(line)).toMatchObject({
      "+reply": msgid,
      "+draft/reply": msgid,
    });

  function reply(text: string, caps: string[] = []) {
    useStore.setState({
      servers: [{ ...server, capabilities: caps }],
      messages: {},
    });
    vi.spyOn(ircClient, "hasCapability").mockImplementation((_, cap) =>
      caps.includes(cap),
    );
    const lines: string[] = [];
    vi.spyOn(ircClient, "sendRaw").mockImplementation((_, line) => {
      lines.push(line);
    });
    const { result } = renderHook(() =>
      useMessageSending({
        selectedServerId: "s1",
        ...inLobby,
        currentUser: me,
        selectedColor: null,
        selectedFormatting: [],
        localReplyTo: { msgid } as never,
      }),
    );
    result.current.sendMessage(text);
    return lines;
  }

  afterEach(() => {
    vi.restoreAllMocks();
    useStore.setState({ servers: [server], messages: {} });
  });

  it("names it on a single line", () => {
    const lines = reply("hello");

    expect(lines).toHaveLength(1);
    expectReplyTo(lines[0]);
    expect(lines[0].endsWith(" PRIVMSG #lobby :hello")).toBe(true);
  });

  it("names it on an action", () => {
    const lines = reply("/me waves");

    expect(lines).toHaveLength(1);
    expectReplyTo(lines[0]);
    expect(lines[0].endsWith(" PRIVMSG #lobby :\u0001ACTION waves\u0001")).toBe(
      true,
    );
  });

  it("names it on the batch of a multiline message", () => {
    const lines = reply("one\ntwo", ["draft/multiline", "batch"]);

    expect(lines[0]).toMatch(/ BATCH \+\S+ draft\/multiline #lobby$/);
    expectReplyTo(lines[0]);
  });

  const withJoining = (autoFallbackToSingleLine: boolean) =>
    useStore.setState((state) => ({
      globalSettings: { ...state.globalSettings, autoFallbackToSingleLine },
    }));

  it("names it on each line when the server has no batches", () => {
    withJoining(false);
    const lines = reply("one\ntwo");
    withJoining(true);

    expect(lines.map((line) => line.slice(line.indexOf(" ") + 1))).toEqual([
      "PRIVMSG #lobby :one",
      "PRIVMSG #lobby :two",
    ]);
    for (const line of lines) expectReplyTo(line);
  });

  it("reads a carriage return as a line break like any other", () => {
    withJoining(false);
    const lines = reply("one\rtwo\r\nthree");
    withJoining(true);

    expect(lines.map((line) => line.slice(line.indexOf(" ") + 1))).toEqual([
      "PRIVMSG #lobby :one",
      "PRIVMSG #lobby :two",
      "PRIVMSG #lobby :three",
    ]);
  });

  it("names it on the one line that joins the lines", () => {
    withJoining(true);
    const lines = reply("one\ntwo");

    expect(lines.map((line) => line.slice(line.indexOf(" ") + 1))).toEqual([
      "PRIVMSG #lobby :one two",
    ]);
    expectReplyTo(lines[0]);
  });
});

// A line only some ranks of the channel received (`@#lobby`) must not reach
// the whole channel through a reply to it.
describe("a reply to a line sent to a channel's ranks", () => {
  const opsLine = {
    id: "r1",
    msgid: "ops1",
    channelId: "c1",
    serverId: "s1",
    statusPrefix: "@",
  } as Message;
  const commands = (lines: string[]) =>
    lines.map((line) =>
      line.startsWith("@") ? line.slice(line.indexOf(" ") + 1) : line,
    );

  function reply(
    text: string,
    replyTo: Message | null,
    caps: string[] = [],
  ): string[] {
    useStore.setState({
      servers: [{ ...server, capabilities: caps }],
      messages: {},
    });
    vi.spyOn(ircClient, "hasCapability").mockImplementation((_, cap) =>
      caps.includes(cap),
    );
    const lines: string[] = [];
    vi.spyOn(ircClient, "sendRaw").mockImplementation((_, line) => {
      lines.push(line);
    });
    const { result } = renderHook(() =>
      useMessageSending({
        selectedServerId: "s1",
        ...inLobby,
        currentUser: me,
        selectedColor: null,
        selectedFormatting: [],
        localReplyTo: replyTo,
      }),
    );
    result.current.sendMessage(text);
    return lines;
  }

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    useStore.setState({ servers: [server], messages: {} });
  });

  it("sends a single line to the same ranks", () => {
    expect(commands(reply("hello", opsLine))).toEqual([
      "PRIVMSG @#lobby :hello",
    ]);
  });

  it("sends an action to the same ranks", () => {
    expect(commands(reply("/me waves", opsLine))).toEqual([
      "PRIVMSG @#lobby :\u0001ACTION waves\u0001",
    ]);
  });

  it("opens a multiline batch for the same ranks", () => {
    const lines = reply("one\ntwo", opsLine, ["draft/multiline", "batch"]);
    expect(lines[0]).toMatch(/ BATCH \+\S+ draft\/multiline @#lobby$/);
  });

  it("sends every line to the same ranks when the server has no batches", () => {
    useStore.setState((state) => ({
      globalSettings: {
        ...state.globalSettings,
        autoFallbackToSingleLine: false,
      },
    }));
    const lines = reply("one\ntwo", opsLine);
    useStore.setState((state) => ({
      globalSettings: {
        ...state.globalSettings,
        autoFallbackToSingleLine: true,
      },
    }));
    expect(commands(lines)).toEqual([
      "PRIVMSG @#lobby :one",
      "PRIVMSG @#lobby :two",
    ]);
  });

  it("marks our pending copy with the ranks and resends it to them", () => {
    vi.useFakeTimers();
    const lines = reply("hello", opsLine, [
      "labeled-response",
      "echo-message",
      "batch",
    ]);
    const [pending] = useStore.getState().messages["s1-c1"] ?? [];
    expect(pending).toMatchObject({ status: "pending", statusPrefix: "@" });
    vi.advanceTimersByTime(30_000);
    useStore.getState().resendFailedMessage(pending.id);
    expect(commands(lines)).toEqual([
      "PRIVMSG @#lobby :hello",
      "PRIVMSG @#lobby :hello",
    ]);
  });

  it("sends to the whole channel without a reply or for a line from another chat", () => {
    expect(commands(reply("hello", null))).toEqual(["PRIVMSG #lobby :hello"]);
    expect(
      commands(reply("hello", { ...opsLine, channelId: "elsewhere" })),
    ).toEqual(["PRIVMSG #lobby :hello"]);
  });
});

describe("a reply to a msgid with a line break", () => {
  const hostile = {
    id: "m1",
    msgid: "x\nNICK pwned",
    userId: "eve",
  } as unknown as Message;

  beforeEach(() => {
    useStore.setState({ servers: [server], messages: {} });
    vi.restoreAllMocks();
    vi.spyOn(ircClient, "isSocketOpen").mockReturnValue(true);
  });

  it.each(["hello", "/me waves"])("sends %s as one escaped line", (text) => {
    const sendRaw = vi.spyOn(ircClient, "sendRaw").mockImplementation(() => {});
    const { result } = renderHook(() =>
      useMessageSending({
        selectedServerId: "s1",
        selectedChannelId: "c1",
        selectedPrivateChatId: null,
        selectedChannel: channel,
        selectedPrivateChat: null,
        currentUser: me,
        selectedColor: null,
        selectedFormatting: [],
        localReplyTo: hostile,
      }),
    );
    result.current.sendMessage(text);
    expect(sendRaw).toHaveBeenCalledTimes(1);
    expect(sendRaw.mock.calls[0][1]).toMatch(
      /^@\+reply=x\\nNICK\\spwned;\+draft\/reply=x\\nNICK\\spwned PRIVMSG #lobby :/,
    );
  });
});

describe("a command with a line break", () => {
  const whisper = {
    id: "w1",
    msgid: "w1",
    userId: "bob",
    tags: { "+channel-context": "#lobby" },
  } as unknown as Message;
  const sent = (sendRaw: ReturnType<typeof vi.spyOn>) =>
    sendRaw.mock.calls.map(([, line]: string[]) => line);

  beforeEach(() => {
    vi.useFakeTimers();
    useStore.setState({ servers: [server], messages: {} });
    vi.restoreAllMocks();
    vi.spyOn(ircClient, "isSocketOpen").mockReturnValue(true);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("sends /whisper as one PRIVMSG per line", () => {
    const sendRaw = vi.spyOn(ircClient, "sendRaw").mockImplementation(() => {});
    runCommand("/whisper bob one\ntwo");
    expect(sent(sendRaw)).toEqual([
      "@+channel-context=#lobby;+draft/channel-context=#lobby PRIVMSG bob :one",
      "@+channel-context=#lobby;+draft/channel-context=#lobby PRIVMSG bob :two",
    ]);
  });

  it("sends /me in a whisper reply as one ACTION per line", () => {
    const sendRaw = vi.spyOn(ircClient, "sendRaw").mockImplementation(() => {});
    const { result } = renderHook(() =>
      useMessageSending({
        selectedServerId: "s1",
        selectedChannelId: "c1",
        selectedPrivateChatId: null,
        selectedChannel: channel,
        selectedPrivateChat: null,
        currentUser: me,
        selectedColor: null,
        selectedFormatting: [],
        localReplyTo: whisper,
      }),
    );
    result.current.sendMessage("/me one\ntwo");
    expect(sent(sendRaw)).toEqual([
      "@+channel-context=#lobby;+draft/channel-context=#lobby PRIVMSG bob :\u0001ACTION one\u0001",
      "@+channel-context=#lobby;+draft/channel-context=#lobby PRIVMSG bob :\u0001ACTION two\u0001",
    ]);
  });

  it("sends /msg as one PRIVMSG per line", () => {
    const sendRaw = vi.spyOn(ircClient, "sendRaw").mockImplementation(() => {});
    runCommand("/msg bob one\ntwo");
    expect(sent(sendRaw)).toEqual(["PRIVMSG bob :one", "PRIVMSG bob :two"]);
  });

  it("sends a server command on one line", () => {
    const sendRaw = vi.spyOn(ircClient, "sendRaw").mockImplementation(() => {});
    runCommand("/foo one\ntwo");
    expect(sent(sendRaw)).toEqual(["foo one two"]);
  });
});

describe("/msg typed in another buffer", () => {
  const bob = {
    id: "pm-bob",
    username: "bob",
    serverId: "s1",
    unreadCount: 0,
    isMentioned: false,
  } as PrivateChat;
  const nickServ = { ...bob, id: "pm-ns", username: "NickServ" };
  const lobbySelection = {
    selectedChannelId: "c1",
    selectedPrivateChatId: null,
  };
  const chats = () =>
    useStore.getState().servers[0].privateChats.map((chat) => chat.username);
  const rows = () =>
    Object.entries(useStore.getState().messages).flatMap(([buffer, list]) =>
      list.map((m) => `${buffer} ${m.userId}: ${m.content}`),
    );
  const privmsgs = (sendRaw: ReturnType<typeof vi.spyOn>) =>
    sendRaw.mock.calls
      .map(([, line]: string[]) => line)
      .filter((line: string) => line.startsWith("PRIVMSG"));

  function start(echoes: boolean, privateChats: PrivateChat[] = []) {
    useStore.setState((state) => ({
      servers: [{ ...server, privateChats }],
      messages: {},
      ui: {
        ...state.ui,
        selectedServerId: "s1",
        perServerSelections: { s1: lobbySelection },
      },
    }));
    vi.spyOn(ircClient, "hasCapability").mockImplementation(
      (_, cap) => echoes && cap === "echo-message",
    );
    vi.spyOn(ircClient, "getCurrentUser").mockReturnValue(me);
    return vi.spyOn(ircClient, "sendRaw").mockImplementation(() => {});
  }

  beforeEach(() => {
    vi.useFakeTimers();
    vi.restoreAllMocks();
    vi.spyOn(ircClient, "isSocketOpen").mockReturnValue(true);
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    useStore.setState((state) => ({
      servers: [server],
      messages: {},
      ui: { ...state.ui, selectedServerId: null, perServerSelections: {} },
    }));
  });

  it("lists the chat with the nick and keeps the channel open", () => {
    const sendRaw = start(true);
    runCommand("/msg bob hello", me);

    expect(privmsgs(sendRaw)).toEqual(["PRIVMSG bob :hello"]);
    expect(chats()).toEqual(["bob"]);
    expect(useStore.getState().ui.perServerSelections.s1).toMatchObject(
      lobbySelection,
    );
  });

  it("shows the server's echo in that chat and adds no line of its own", () => {
    start(true);
    runCommand("/msg bob hello", me);
    expect(rows()).toEqual([]);

    ircClient.triggerEvent("USERMSG", {
      serverId: "s1",
      mtags: { msgid: "echo-1" },
      sender: "me",
      target: "bob",
      message: "hello",
      timestamp: new Date("2026-01-01T12:00:00Z"),
    });

    const chatId = useStore.getState().servers[0].privateChats[0].id;
    expect(rows()).toEqual([`s1-${chatId} me: hello`]);
  });

  it("shows its own copy on a server that does not echo", () => {
    start(false);
    runCommand("/msg bob hello", me);

    const chatId = useStore.getState().servers[0].privateChats[0].id;
    expect(rows()).toEqual([`s1-${chatId} me: hello`]);
  });

  it("shows its own copy in a chat already listed on a server that does not echo", () => {
    start(false, [bob]);
    runCommand("/msg BOB hello", me);

    expect(chats()).toEqual(["bob"]);
    expect(rows()).toEqual(["s1-pm-bob me: hello"]);
  });

  it.each([
    "/msg NickServ identify hunter2",
    "/MSG nickserv IDENTIFY hunter2",
    "/ msg NickServ identify hunter2",
    "/msg NickServ help",
    "/msg bob identify hunter2",
    "/msg Q@CServe.example.org AUTH me hunter2",
    "/msg Q SET PASSWORD hunter2",
    "/msg Q NEWPASS old hunter2 hunter2",
    "/msg Q EMAIL hunter2 me@example.org me@example.org",
    "/msg x hunter2",
    "/msg GLOBAL hunter2",
    "/msg bob setpass hunter2",
    "/msg bob release me hunter2",
    "/msg bob authenticate hunter2",
    "/msg bob  oper me hunter2",
  ])("sends %j and puts it in no chat", (text) => {
    const sendRaw = start(false);
    runCommand(text, me);

    expect(privmsgs(sendRaw)).toHaveLength(1);
    expect(chats()).toEqual([]);
    expect(rows()).toEqual([]);
  });

  it.each([false, true])(
    "lists no chat when a later line can carry a password (echo-message %s)",
    (echoes) => {
      const sendRaw = start(echoes);
      runCommand("/msg bob hello\nAUTH me hunter2", me);

      expect(privmsgs(sendRaw)).toEqual([
        "PRIVMSG bob :hello",
        "PRIVMSG bob :AUTH me hunter2",
      ]);
      expect(chats()).toEqual([]);
      expect(rows()).toEqual([]);
    },
  );

  it("adds no copy of a password line to a service chat already listed", () => {
    const sendRaw = start(false, [nickServ]);
    runCommand("/msg NickServ identify hunter2", me);

    expect(privmsgs(sendRaw)).toEqual(["PRIVMSG NickServ :identify hunter2"]);
    expect(rows()).toEqual([]);
  });

  it("adds no copy of a line to a service chat already listed", () => {
    const sendRaw = start(false, [{ ...bob, id: "pm-q", username: "Q" }]);
    runCommand("/msg q EMAIL hunter2 me@example.org me@example.org", me);

    expect(privmsgs(sendRaw)).toHaveLength(1);
    expect(rows()).toEqual([]);
  });

  it("lists no chat for the server's echo of a message to a service", () => {
    start(true);
    runCommand("/msg Q EMAIL hunter2 me@example.org me@example.org", me);
    ircClient.triggerEvent("USERMSG", {
      serverId: "s1",
      mtags: { msgid: "echo-1" },
      sender: "me",
      target: "Q",
      message: "EMAIL hunter2 me@example.org me@example.org",
      timestamp: new Date("2026-01-01T12:00:00Z"),
    });

    expect(chats()).toEqual([]);
    expect(rows()).toEqual([]);
  });

  it.each([
    "#lobby",
    "#elsewhere",
    "@#lobby",
    "+#lobby",
    "%#lobby",
    "~#lobby",
    "bob,mara",
    "bob@irc.example.org",
    "$*.example.org",
    "irc.example.org",
    "me",
  ])("lists no private chat for a message to %s", (target) => {
    const sendRaw = start(false);
    runCommand(`/msg ${target} hello`, me);

    expect(privmsgs(sendRaw)).toEqual([`PRIVMSG ${target} :hello`]);
    expect(chats()).toEqual([]);
    expect(rows()).toEqual([]);
  });

  it("lists no private chat for a channel behind a status prefix that is no channel type", () => {
    const sendRaw = start(false);
    vi.spyOn(ircClient, "chantypes").mockReturnValue("#");
    runCommand("/msg +#lobby hello", me);

    expect(privmsgs(sendRaw)).toEqual(["PRIVMSG +#lobby :hello"]);
    expect(chats()).toEqual([]);
    expect(rows()).toEqual([]);
  });

  it("lists no chat when there is no text to send", () => {
    const sendRaw = start(false);
    runCommand("/msg bob", me);

    expect(privmsgs(sendRaw)).toEqual([]);
    expect(chats()).toEqual([]);
  });
});

describe("/join", () => {
  beforeEach(() => {
    useStore.setState({ servers: [server] });
    (ircClient as unknown as { servers: Map<string, unknown> }).servers.set(
      "s1",
      { channels: [] },
    );
  });

  afterEach(() => {
    (ircClient as unknown as { servers: Map<string, unknown> }).servers.delete(
      "s1",
    );
    vi.restoreAllMocks();
  });

  it("sends each channel's key", () => {
    const sendRaw = vi.spyOn(ircClient, "sendRaw").mockImplementation(() => {});
    runCommand("/join #secret,#open,#vault hunter2,,swordfish");
    const joins = sendRaw.mock.calls
      .map(([, line]) => line)
      .filter((line) => line.startsWith("JOIN"));
    expect(joins).toEqual([
      "JOIN #secret hunter2",
      "JOIN #open",
      "JOIN #vault swordfish",
    ]);
  });

  it.each([
    ["/join #vault hunter2", ["JOIN #vault hunter2"]],
    ["/join #vault :hunter2", ["JOIN #vault hunter2"]],
    ["/join #vault :two words", ["JOIN #vault :two words"]],
    ["/join #vault :two  words ", ["JOIN #vault :two  words"]],
    ["/join #vault :two words   ", ["JOIN #vault :two words"]],
    ["/join #vault hunter2\u00a0", ["JOIN #vault hunter2\u00a0"]],
    ["/join #vault :two words\u00a0 ", ["JOIN #vault :two words\u00a0"]],
    ["/join #vault :a\u2028b", ["JOIN #vault a\u2028b"]],
    ["/join #vault a\u2029b", ["JOIN #vault a\u2029b"]],
    ["/join #vault ::secret", ["JOIN #vault ::secret"]],
    ["/join #a,#b k1,k2", ["JOIN #a k1", "JOIN #b k2"]],
    ["/join #a,#b :k1,two words", ["JOIN #a k1", "JOIN #b :two words"]],
    ["/join #vault hunter2 extra", ["JOIN #vault hunter2"]],
    ["/join #vault", ["JOIN #vault"]],
  ])("%j sends what the same line sends as raw IRC", (text, lines) => {
    const sendRaw = vi.spyOn(ircClient, "sendRaw").mockImplementation(() => {});
    runCommand(text);
    const joins = sendRaw.mock.calls
      .map(([, line]) => line)
      .filter((line) => line.startsWith("JOIN"));
    expect(joins).toEqual(lines);
  });

  it("reads the key after repeated spaces", () => {
    const sendRaw = vi.spyOn(ircClient, "sendRaw").mockImplementation(() => {});
    runCommand("/join #secret   hunter2");
    expect(sendRaw).toHaveBeenCalledWith("s1", "JOIN #secret hunter2");
  });
});

describe("the /nick command", () => {
  beforeEach(() => {
    useStore.setState({ servers: [server] });
    vi.restoreAllMocks();
    vi.spyOn(ircClient, "isSocketOpen").mockReturnValue(true);
  });

  it("asks for the nick through the store so a confirmed change is saved", () => {
    const changeNick = vi
      .spyOn(ircClient, "changeNick")
      .mockImplementation(() => {});
    runCommand("/nick Valware2");
    expect(changeNick).toHaveBeenCalledWith("s1", "Valware2");
  });
});

describe("/topic", () => {
  beforeEach(() => {
    useStore.setState({ servers: [server] });
    vi.restoreAllMocks();
    vi.spyOn(ircClient, "isSocketOpen").mockReturnValue(true);
  });

  it("sends a topic with spaces as one trailing parameter", () => {
    const sendRaw = vi.spyOn(ircClient, "sendRaw").mockImplementation(() => {});
    runCommand("/topic #other Welcome to  the channel");
    expect(sendRaw).toHaveBeenCalledWith(
      "s1",
      "TOPIC #other :Welcome to  the channel",
    );
  });

  it("sets the current channel's topic when no channel is named", () => {
    const sendRaw = vi.spyOn(ircClient, "sendRaw").mockImplementation(() => {});
    runCommand("/topic Hello world");
    expect(sendRaw).toHaveBeenCalledWith("s1", "TOPIC #lobby :Hello world");
  });

  it("asks for the topic when none is given", () => {
    const sendRaw = vi.spyOn(ircClient, "sendRaw").mockImplementation(() => {});
    runCommand("/topic #other");
    expect(sendRaw).toHaveBeenCalledWith("s1", "TOPIC #other");
  });

  it("sends the command as typed from a private chat so the server can answer", () => {
    const sendRaw = vi.spyOn(ircClient, "sendRaw").mockImplementation(() => {});
    const mara = { id: "p1", username: "mara" } as PrivateChat;
    runCommand("/topic some text", null, {
      selectedChannelId: null,
      selectedPrivateChatId: "p1",
      selectedChannel: null,
      selectedPrivateChat: mara,
    });
    expect(sendRaw).toHaveBeenCalledWith("s1", "topic some text");
  });

  it("sends the command as typed from the server notices", () => {
    const sendRaw = vi.spyOn(ircClient, "sendRaw").mockImplementation(() => {});
    runCommand("/topic", null, {
      selectedChannelId: "server-notices",
      selectedPrivateChatId: null,
      selectedChannel: null,
      selectedPrivateChat: null,
    });
    expect(sendRaw).toHaveBeenCalledWith("s1", "topic");
  });

  describe("longer than the server keeps", () => {
    const rows = () =>
      (useStore.getState().messages["s1-c1"] ?? []).map(
        (m) => `${m.standardReplyType} ${m.standardReplyCode}`,
      );
    const send = (text: string) => {
      const { result } = renderHook(() =>
        useMessageSending({
          selectedServerId: "s1",
          ...inLobby,
          currentUser: me,
          selectedColor: null,
          selectedFormatting: [],
          localReplyTo: null,
        }),
      );
      return result.current.sendMessage(text);
    };

    beforeEach(() => {
      useStore.setState({ messages: {}, historyWindows: {} });
    });

    afterEach(() => {
      ircClient.isupportValues.delete("s1");
      useStore.setState({ messages: {} });
    });

    it("keeps a topic past TOPICLEN and says how long it may be", () => {
      ircClient.isupportValues.set("s1", new Map([["TOPICLEN", "10"]]));
      const sendRaw = vi
        .spyOn(ircClient, "sendRaw")
        .mockImplementation(() => {});

      expect(send("/topic Hello wonderful world")).toBe("withheld");
      expect(sendRaw).not.toHaveBeenCalled();
      expect(rows()).toEqual(["FAIL TOO_LONG"]);
    });

    it("counts TOPICLEN in bytes", () => {
      ircClient.isupportValues.set("s1", new Map([["TOPICLEN", "10"]]));
      const sendRaw = vi
        .spyOn(ircClient, "sendRaw")
        .mockImplementation(() => {});

      expect(send("/topic ééééé")).toBeUndefined();
      expect(send("/topic éééééé")).toBe("withheld");
      expect(sendRaw.mock.calls).toEqual([["s1", "TOPIC #lobby :ééééé"]]);
    });

    it("keeps a topic past the line limit where the server names no TOPICLEN", () => {
      const sendRaw = vi
        .spyOn(ircClient, "sendRaw")
        .mockImplementation(() => {});
      // "TOPIC #lobby :" and the line end leave 496 of the 512 bytes.
      const fits = "a".repeat(496);

      expect(send(`/topic ${fits}`)).toBeUndefined();
      expect(send(`/topic ${"é".repeat(249)}`)).toBe("withheld");
      expect(sendRaw.mock.calls).toEqual([["s1", `TOPIC #lobby :${fits}`]]);
      expect(rows()).toEqual(["FAIL TOO_LONG"]);
    });
  });
});

describe("a slash with no command name", () => {
  beforeEach(() => {
    useStore.setState({ servers: [server] });
    vi.restoreAllMocks();
    vi.spyOn(ircClient, "isSocketOpen").mockReturnValue(true);
  });

  it.each(["/", "/ ", "/   "])("sends nothing for %j", (text) => {
    const sendRaw = vi.spyOn(ircClient, "sendRaw").mockImplementation(() => {});
    runCommand(text);
    expect(sendRaw).not.toHaveBeenCalled();
  });
});

describe("text a command passes on", () => {
  const sent = (sendRaw: ReturnType<typeof vi.spyOn>) =>
    sendRaw.mock.calls.map(([, line]: string[]) => line);

  beforeEach(() => {
    useStore.setState({ servers: [server], messages: {} });
    vi.restoreAllMocks();
    vi.spyOn(ircClient, "isSocketOpen").mockReturnValue(true);
    (ircClient as unknown as { servers: Map<string, unknown> }).servers.set(
      "s1",
      { channels: [] },
    );
  });

  afterEach(() => {
    (ircClient as unknown as { servers: Map<string, unknown> }).servers.delete(
      "s1",
    );
    vi.restoreAllMocks();
    useStore.setState({ servers: [server], messages: {} });
  });

  it.each([
    ["//shrug  text", "PRIVMSG #lobby :/shrug  text"],
    ["//etc/hosts is broken", "PRIVMSG #lobby :/etc/hosts is broken"],
    ["//", "PRIVMSG #lobby :/"],
  ])("sends %j as a message that starts with one slash", (text, line) => {
    const sendRaw = vi.spyOn(ircClient, "sendRaw").mockImplementation(() => {});
    runCommand(text);
    expect(sent(sendRaw)).toEqual([line]);
  });

  it.each([
    ["/notice bob hello  big world", "notice bob :hello  big world"],
    ["/NOTICE #lobby hi all", "NOTICE #lobby :hi all"],
    ["/kick #lobby bob go away now", "kick #lobby bob :go away now"],
    ["/quit see you soon", "quit :see you soon"],
    ["/notice bob :already a trailing", "notice bob :already a trailing"],
    ["/notice bob hi", "notice bob :hi"],
    ["/kick #lobby bob", "kick #lobby bob"],
    ["/quit", "quit"],
  ])("sends %j with its last parameter whole", (text, line) => {
    const sendRaw = vi.spyOn(ircClient, "sendRaw").mockImplementation(() => {});
    runCommand(text);
    expect(sent(sendRaw)).toEqual([line]);
  });

  it.each([
    ["/part #other see you  all", "PART #other :see you  all"],
    ["/part bye for now", "PART #lobby :bye for now"],
    ["/part #other", "PART #other"],
    ["/part", "PART #lobby"],
    ["/part #other see\nyou", "PART #other :see you"],
    ["/part see\r\nyou", "PART #lobby :see you"],
  ])("sends %j with the reason", (text, line) => {
    const sendRaw = vi.spyOn(ircClient, "sendRaw").mockImplementation(() => {});
    runCommand(text);
    expect(sent(sendRaw)).toEqual([line]);
  });
});

describe("a command or a paste with nothing to send", () => {
  const friend = { id: "p1", username: "friend" } as unknown as PrivateChat;
  const inChat: Selection = {
    selectedChannelId: null,
    selectedPrivateChatId: "p1",
    selectedChannel: null,
    selectedPrivateChat: friend,
  };
  const rows = (chatId: string) =>
    (useStore.getState().messages[`s1-${chatId}`] ?? []).map((m) =>
      m.type === "standard-reply"
        ? `${m.standardReplyType} ${m.standardReplyCode}`
        : `${m.userId}: ${m.content}`,
    );
  const send = (text: string, selection: Selection = inLobby) => {
    const { result } = renderHook(() =>
      useMessageSending({
        selectedServerId: "s1",
        ...selection,
        currentUser: me,
        selectedColor: null,
        selectedFormatting: [],
        localReplyTo: null,
      }),
    );
    return result.current.sendMessage(text);
  };
  const withJoining = (autoFallbackToSingleLine: boolean) =>
    useStore.setState((state) => ({
      globalSettings: { ...state.globalSettings, autoFallbackToSingleLine },
    }));
  let sendRaw: ReturnType<typeof vi.spyOn>;
  const sent = () => sendRaw.mock.calls.map(([, line]: string[]) => line);

  beforeEach(() => {
    vi.useFakeTimers();
    vi.restoreAllMocks();
    useStore.setState({
      servers: [{ ...server, privateChats: [friend] }],
      messages: {},
      historyWindows: {},
    });
    vi.spyOn(ircClient, "hasCapability").mockReturnValue(false);
    vi.spyOn(ircClient, "isSocketOpen").mockReturnValue(true);
    sendRaw = vi.spyOn(ircClient, "sendRaw").mockImplementation(() => {});
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    withJoining(true);
    useStore.setState({ servers: [server], messages: {} });
  });

  it.each([
    ["/me", inLobby, "c1"],
    ["/me   ", inLobby, "c1"],
    ["/me", inChat, "p1"],
    ["/me   ", inChat, "p1"],
  ])("keeps %j and shows how to type it", (text, selection, chatId) => {
    expect(send(text, selection)).toBe("withheld");
    expect(sent()).toEqual([]);
    expect(rows(chatId)).toEqual(["FAIL USAGE"]);
  });

  it.each(["/nick two words", "/nick", "/nick   "])(
    "keeps %j, changes no nick and shows how to type it",
    (text) => {
      const changeNick = vi
        .spyOn(ircClient, "changeNick")
        .mockImplementation(() => {});
      expect(send(text)).toBe("withheld");
      expect(changeNick).not.toHaveBeenCalled();
      expect(rows("c1")).toEqual(["FAIL USAGE"]);
    },
  );

  it.each(["/part", "/part see you"])(
    "keeps %j typed outside a channel and shows how to type it",
    (text) => {
      expect(send(text, inChat)).toBe("withheld");
      expect(sent()).toEqual([]);
      expect(rows("p1")).toEqual(["FAIL USAGE"]);
    },
  );

  it("sends no blank line of a paste on a server without batches", () => {
    withJoining(false);
    send("one\n\n   \ntwo");
    expect(sent()).toEqual(["PRIVMSG #lobby :one", "PRIVMSG #lobby :two"]);
  });

  it("joins the lines of a paste around its blank lines with one space", () => {
    withJoining(true);
    send("one\n\n   \ntwo");
    expect(sent()).toEqual(["PRIVMSG #lobby :one two"]);
  });
});

describe("/rehash", () => {
  it("reaches the server", () => {
    useStore.setState({ servers: [server] });
    vi.restoreAllMocks();
    vi.spyOn(ircClient, "isSocketOpen").mockReturnValue(true);
    const sendRaw = vi.spyOn(ircClient, "sendRaw").mockImplementation(() => {});
    runCommand("/rehash");
    expect(sendRaw).toHaveBeenCalledWith("s1", "rehash");
  });
});

describe("client command names in any case", () => {
  beforeEach(() => {
    useStore.setState({ servers: [server] });
    vi.restoreAllMocks();
    vi.spyOn(ircClient, "isSocketOpen").mockReturnValue(true);
    (ircClient as unknown as { servers: Map<string, unknown> }).servers.set(
      "s1",
      { channels: [] },
    );
  });

  afterEach(() => {
    (ircClient as unknown as { servers: Map<string, unknown> }).servers.delete(
      "s1",
    );
    vi.restoreAllMocks();
  });

  it("joins on /JOIN", () => {
    const sendRaw = vi.spyOn(ircClient, "sendRaw").mockImplementation(() => {});
    runCommand("/JOIN #x,#y key");
    expect(sendRaw).toHaveBeenCalledWith("s1", "JOIN #x key");
    expect(sendRaw).toHaveBeenCalledWith("s1", "JOIN #y");
  });

  it("sends /Me as an action", () => {
    const sendRaw = vi.spyOn(ircClient, "sendRaw").mockImplementation(() => {});
    runCommand("/Me waves");
    expect(sendRaw).toHaveBeenCalledWith(
      "s1",
      "PRIVMSG #lobby :\u0001ACTION waves\u0001",
    );
  });

  it("sends an unknown command to the server as typed", () => {
    const sendRaw = vi.spyOn(ircClient, "sendRaw").mockImplementation(() => {});
    runCommand("/FOO Bar");
    expect(sendRaw).toHaveBeenCalledWith("s1", "FOO Bar");
  });
});

describe("a line longer in bytes than one message carries", () => {
  // 200 Cyrillic letters are 400 bytes, and a line to #lobby carries 377.
  const text = "д".repeat(200);
  const lineBytes = 377;
  const utf8 = new TextEncoder();
  const payload = (line: string) => line.slice(line.indexOf(" :") + 2);

  function send(message: string, caps: string[], limits?: string) {
    useStore.setState({
      servers: [{ ...server, capabilities: caps }],
      messages: {},
    });
    vi.spyOn(ircClient, "hasCapability").mockImplementation((_, cap) =>
      caps.includes(cap),
    );
    vi.spyOn(ircClient, "multilineLimits").mockReturnValue(
      parseMultilineLimits(limits),
    );
    const lines: string[] = [];
    vi.spyOn(ircClient, "sendRaw").mockImplementation((_, line) => {
      lines.push(line);
    });
    runCommand(message, me);
    return lines;
  }

  afterEach(() => {
    vi.restoreAllMocks();
    useStore.setState({ servers: [server], messages: {} });
  });

  it("goes out as one batch whose parts join back into the text", () => {
    const lines = send(text, ["draft/multiline", "batch"]);

    const batch = /^BATCH \+(\S+) draft\/multiline #lobby$/.exec(lines[0])?.[1];
    expect(batch).toBeTruthy();
    expect(lines.at(-1)).toBe(`BATCH -${batch}`);
    const parts = lines.slice(1, -1);
    expect(parts.length).toBeGreaterThan(1);
    expect(parts[0].startsWith(`@batch=${batch} PRIVMSG #lobby :`)).toBe(true);
    for (const part of parts.slice(1))
      expect(
        part.startsWith(
          `@batch=${batch};draft/multiline-concat PRIVMSG #lobby :`,
        ),
      ).toBe(true);
    for (const part of parts)
      expect(utf8.encode(payload(part)).length).toBeLessThanOrEqual(lineBytes);
    expect(parts.map(payload).join("")).toBe(text);
  });

  it("goes out as separate messages when the server's batch holds fewer bytes", () => {
    const lines = send(text, ["draft/multiline", "batch"], "max-bytes=256");

    expect(lines.some((line) => line.includes("BATCH"))).toBe(false);
    expect(lines.length).toBeGreaterThan(1);
    for (const line of lines) {
      expect(line.startsWith("PRIVMSG #lobby :")).toBe(true);
      expect(utf8.encode(payload(line)).length).toBeLessThanOrEqual(lineBytes);
    }
    expect(lines.map(payload).join("")).toBe(text);
  });

  it("goes out as separate messages on a server without batches", () => {
    const lines = send(text, []);

    expect(lines.length).toBeGreaterThan(1);
    for (const line of lines)
      expect(utf8.encode(payload(line)).length).toBeLessThanOrEqual(lineBytes);
    expect(lines.map(payload).join("")).toBe(text);
  });

  it("moves a typed link that fits a line whole to its own message", () => {
    const link = `https://example.org/${"a".repeat(350)}`;

    const lines = send(`look at this one ${link}`, []);

    expect(lines).toEqual([
      "PRIVMSG #lobby :look at this one",
      `PRIVMSG #lobby :${link}`,
    ]);
  });

  it("cuts a typed link wider than a line so the server accepts every part", () => {
    const link = `https://example.org/${"a".repeat(600)}`;

    const lines = send(`look at ${link} please`, []);

    expect(lines[0]).toBe("PRIVMSG #lobby :look at");
    expect(lines.slice(1).map(payload).join("").replace(/ /g, "")).toBe(
      `${link}please`,
    );
    for (const line of lines)
      expect(utf8.encode(payload(line)).length).toBeLessThanOrEqual(lineBytes);
  });
});

describe("a command whose text is longer in bytes than one message carries", () => {
  // A line to #lobby or to friend carries 377 bytes and a line to bob 380.
  const toLobby = 377;
  const toBob = 380;
  const utf8 = new TextEncoder();
  const bytes = (text: string) => utf8.encode(text).length;
  const payload = (line: string) => line.slice(line.indexOf(" :") + 2);
  const actionText = (line: string) => {
    const message = payload(line);
    return message.startsWith("\u0001ACTION ") && message.endsWith("\u0001")
      ? message.slice(8, -1)
      : undefined;
  };
  const hasLoneSurrogate = (text: string) =>
    /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/.test(
      text,
    );
  const whisperTags = "@+channel-context=#lobby;+draft/channel-context=#lobby ";
  // Each text names what joins its parts back: a cut between words takes the space with it.
  const texts: [string, string, string][] = [
    ["ASCII words", "the quick brown fox ".repeat(30).trim(), " "],
    ["CJK", "漢字仮名".repeat(75), ""],
    ["emoji", "\u{1F600}".repeat(200), ""],
    [
      "a mix of one- to four-byte characters",
      "aé漢\u{1F600}\u{1F600}".repeat(45),
      "",
    ],
  ];
  const friend = { id: "p1", username: "friend" } as unknown as PrivateChat;
  const inChat: Selection = {
    selectedChannelId: null,
    selectedPrivateChatId: "p1",
    selectedChannel: null,
    selectedPrivateChat: friend,
  };
  const whisper = {
    id: "w1",
    msgid: "w1",
    userId: "bob",
    tags: { "+channel-context": "#lobby" },
  } as unknown as Message;

  function send(
    text: string,
    selection: Selection = inLobby,
    localReplyTo: Message | null = null,
  ) {
    const lines: string[] = [];
    vi.spyOn(ircClient, "sendRaw").mockImplementation((_, line) => {
      lines.push(line);
    });
    const { result } = renderHook(() =>
      useMessageSending({
        selectedServerId: "s1",
        ...selection,
        currentUser: me,
        selectedColor: null,
        selectedFormatting: [],
        localReplyTo,
      }),
    );
    result.current.sendMessage(text);
    return lines;
  }

  beforeEach(() => {
    vi.useFakeTimers();
    vi.restoreAllMocks();
    vi.spyOn(ircClient, "isSocketOpen").mockReturnValue(true);
    useStore.setState({
      servers: [{ ...server, privateChats: [friend] }],
      messages: {},
    });
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    useStore.setState({ servers: [server], messages: {} });
  });

  it.each(texts)("sends /me with %s as complete actions", (_, text, joint) => {
    const lines = send(`/me ${text}`);

    expect(lines.length).toBeGreaterThan(1);
    for (const line of lines) {
      expect(line.startsWith("PRIVMSG #lobby :\u0001ACTION ")).toBe(true);
      expect(line.endsWith("\u0001")).toBe(true);
      expect(bytes(payload(line))).toBeLessThanOrEqual(toLobby);
      expect(hasLoneSurrogate(line)).toBe(false);
    }
    expect(lines.map(actionText).join(joint)).toBe(text);
  });

  it("shows one own action for a /me that goes to a private chat in parts", () => {
    const text = "aé漢\u{1F600}\u{1F600}".repeat(45);

    const lines = send(`/me ${text}`, inChat);

    expect(lines.length).toBeGreaterThan(1);
    for (const line of lines) {
      expect(line.startsWith("PRIVMSG friend :\u0001ACTION ")).toBe(true);
      expect(bytes(payload(line))).toBeLessThanOrEqual(toLobby);
    }
    expect(lines.map(actionText).join("")).toBe(text);
    expect(
      (useStore.getState().messages["s1-p1"] ?? []).map((m) => m.content),
    ).toEqual([`\u0001ACTION ${text}\u0001`]);
  });

  it("sends /me in a whisper reply as tagged actions sized for the user", () => {
    const text = "aé漢\u{1F600}\u{1F600}".repeat(45);

    const lines = send(`/me ${text}`, inLobby, whisper);

    expect(lines.length).toBeGreaterThan(1);
    for (const line of lines) {
      expect(line.startsWith(`${whisperTags}PRIVMSG bob :\u0001ACTION `)).toBe(
        true,
      );
      expect(bytes(payload(line))).toBeLessThanOrEqual(toBob);
    }
    expect(lines.map(actionText).join("")).toBe(text);
  });

  it("sizes a /me in a whisper reply for the user when their nick is longer than the channel name", () => {
    const longNick = "bartholomew-the-long";
    const fromLongNick = { ...whisper, userId: longNick } as Message;
    const text = "aé漢\u{1F600}\u{1F600}".repeat(45);

    const lines = send(`/me ${text}`, inLobby, fromLongNick);

    expect(lines.length).toBeGreaterThan(1);
    for (const line of lines) {
      expect(
        line.startsWith(`${whisperTags}PRIVMSG ${longNick} :\u0001ACTION `),
      ).toBe(true);
      expect(bytes(payload(line))).toBeLessThanOrEqual(
        toBob + "bob".length - longNick.length,
      );
    }
    expect(lines.map(actionText).join("")).toBe(text);
  });

  it.each(texts)("sends /msg with %s in parts", (_, text, joint) => {
    const lines = send(`/msg bob ${text}`);

    expect(lines.length).toBeGreaterThan(1);
    for (const line of lines) {
      expect(line.startsWith("PRIVMSG bob :")).toBe(true);
      expect(bytes(payload(line))).toBeLessThanOrEqual(toBob);
      expect(hasLoneSurrogate(line)).toBe(false);
    }
    expect(lines.map(payload).join(joint)).toBe(text);
  });

  it.each(texts)(
    "sends /whisper with %s in parts that each carry the channel",
    (_, text, joint) => {
      const lines = send(`/whisper bob ${text}`);

      expect(lines.length).toBeGreaterThan(1);
      for (const line of lines) {
        expect(line.startsWith(`${whisperTags}PRIVMSG bob :`)).toBe(true);
        expect(bytes(payload(line))).toBeLessThanOrEqual(toBob);
        expect(hasLoneSurrogate(line)).toBe(false);
      }
      expect(lines.map(payload).join(joint)).toBe(text);
    },
  );

  it("sends a typed reply to a whisper in parts that each carry the channel", () => {
    const text = "aé漢\u{1F600}\u{1F600}".repeat(45);

    const lines = send(text, inLobby, whisper);

    expect(lines.length).toBeGreaterThan(1);
    for (const line of lines) {
      expect(line.startsWith(`${whisperTags}PRIVMSG bob :`)).toBe(true);
      expect(bytes(payload(line))).toBeLessThanOrEqual(toBob);
    }
    expect(lines.map(payload).join("")).toBe(text);
  });

  it("sends a command that fits one message as it did", () => {
    expect(send("/me waves \u{1F600}")).toEqual([
      "PRIVMSG #lobby :\u0001ACTION waves \u{1F600}\u0001",
    ]);
    expect(send("/msg bob  two  spaces ")).toEqual([
      "PRIVMSG bob : two  spaces",
    ]);
    expect(send("/whisper bob hi \u{1F600}")).toEqual([
      `${whisperTags}PRIVMSG bob :hi \u{1F600}`,
    ]);
  });
});

describe("a long message from a nick longer than most", () => {
  const nick = "n".repeat(50);
  const prefix = `:${nick}!~ident@${"h".repeat(63)} `;
  const relayed = (line: string) =>
    new TextEncoder().encode(`${prefix}${line.replace(/^@\S+ /, "")}\r\n`)
      .length;
  const own = ircClient as unknown as {
    nicks: Map<string, string>;
    myIdents: Map<string, string>;
    myHosts: Map<string, string>;
  };

  beforeEach(() => {
    vi.useFakeTimers();
    vi.restoreAllMocks();
    useStore.setState({ servers: [server], messages: {} });
    vi.spyOn(ircClient, "hasCapability").mockReturnValue(false);
    vi.spyOn(ircClient, "isSocketOpen").mockReturnValue(true);
    own.nicks.set("s1", nick);
    own.myIdents.set("s1", "~ident");
    own.myHosts.set("s1", "h".repeat(63));
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    own.nicks.delete("s1");
    own.myIdents.delete("s1");
    own.myHosts.delete("s1");
    useStore.setState({ servers: [server], messages: {} });
  });

  it.each([
    ["a message", "word ".repeat(200).trim()],
    ["an action", `/me ${"word ".repeat(200).trim()}`],
    ["a /msg", `/msg bob ${"word ".repeat(200).trim()}`],
    ["a rainbow", `/rainbow ${"word ".repeat(60).trim()}`],
  ])("sends %s in parts the server relays whole", (_, text) => {
    const lines: string[] = [];
    vi.spyOn(ircClient, "sendRaw").mockImplementation((_, line) => {
      lines.push(line);
    });
    runCommand(text, me);

    expect(lines.length).toBeGreaterThan(1);
    for (const line of lines) expect(relayed(line)).toBeLessThanOrEqual(512);
  });

  it("sends each part of a long action as a whole action", () => {
    const lines: string[] = [];
    vi.spyOn(ircClient, "sendRaw").mockImplementation((_, line) => {
      lines.push(line);
    });
    runCommand(`/me ${"word ".repeat(200).trim()}`, me);

    const soh = "\u0001";
    for (const line of lines) {
      expect(line.startsWith(`PRIVMSG #lobby :${soh}ACTION `)).toBe(true);
      expect(line.endsWith(soh)).toBe(true);
      expect(line.slice(0, -1).split(soh)).toHaveLength(2);
    }
  });
});

describe("a long message with a colour and a style", () => {
  // A line to #lobby carries 377 bytes and a line to bob 380.
  const toLobby = 377;
  const toBob = 380;
  const red = "#FF0000";
  const words = "the quick brown fox ".repeat(40).trim();
  const utf8 = new TextEncoder();
  const bytes = (text: string) => utf8.encode(text).length;
  const payload = (line: string) => line.slice(line.indexOf(" :") + 2);
  const whisper = {
    id: "w1",
    msgid: "w1",
    userId: "bob",
    tags: { "+channel-context": "#lobby" },
  } as unknown as Message;

  function send(
    text: string,
    caps: string[],
    picked: { color: string | null; formatting: "bold"[] },
    localReplyTo: Message | null = null,
  ) {
    useStore.setState({
      servers: [{ ...server, capabilities: caps }],
      messages: {},
    });
    vi.spyOn(ircClient, "hasCapability").mockImplementation((_, cap) =>
      caps.includes(cap),
    );
    vi.spyOn(ircClient, "multilineLimits").mockReturnValue(
      parseMultilineLimits(undefined),
    );
    const lines: string[] = [];
    vi.spyOn(ircClient, "sendRaw").mockImplementation((_, line) => {
      lines.push(line);
    });
    const { result } = renderHook(() =>
      useMessageSending({
        selectedServerId: "s1",
        ...inLobby,
        currentUser: me,
        selectedColor: picked.color,
        selectedFormatting: picked.formatting,
        localReplyTo,
      }),
    );
    result.current.sendMessage(text);
    return lines;
  }

  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    useStore.setState({ servers: [server], messages: {} });
  });

  it("opens the colour and the style in every message on a server without batches", () => {
    const lines = send(words, [], { color: red, formatting: ["bold"] });

    expect(lines.length).toBeGreaterThan(1);
    for (const line of lines) {
      expect(payload(line).startsWith("\x0304\x02")).toBe(true);
      expect(bytes(payload(line))).toBeLessThanOrEqual(toLobby);
    }
    expect(
      lines
        .map((line) =>
          payload(line).replaceAll("\x0304", "").replaceAll("\x02", ""),
        )
        .join(" "),
    ).toBe(words);
  });

  it("resets and opens them again in every concat line of a batch", () => {
    const lines = send(words, ["draft/multiline", "batch"], {
      color: red,
      formatting: ["bold"],
    });

    const parts = lines.slice(1, -1);
    expect(lines[0]).toMatch(/^BATCH \+\S+ draft\/multiline #lobby$/);
    expect(parts.length).toBeGreaterThan(1);
    expect(payload(parts[0]).startsWith("\x0304\x02the ")).toBe(true);
    for (const part of parts.slice(1)) {
      expect(part).toContain(";draft/multiline-concat PRIVMSG #lobby :");
      expect(payload(part).startsWith("\x0F\x0304\x02")).toBe(true);
    }
    for (const part of parts)
      expect(bytes(payload(part))).toBeLessThanOrEqual(toLobby);
  });

  it("opens them in every part of a typed reply to a whisper", () => {
    const lines = send(
      words,
      [],
      { color: red, formatting: ["bold"] },
      whisper,
    );

    expect(lines.length).toBeGreaterThan(1);
    for (const line of lines) {
      expect(line).toContain(" PRIVMSG bob :\x0304\x02");
      expect(bytes(payload(line))).toBeLessThanOrEqual(toBob);
    }
  });

  it("opens a style typed into /me in every action", () => {
    const lines = send(`/me \x1D${words}\x1D`, [], {
      color: null,
      formatting: [],
    });

    expect(lines.length).toBeGreaterThan(1);
    for (const line of lines) {
      expect(line.startsWith("PRIVMSG #lobby :\u0001ACTION \x1D")).toBe(true);
      expect(line.endsWith("\u0001")).toBe(true);
      expect(bytes(payload(line))).toBeLessThanOrEqual(toLobby);
    }
  });

  it("opens a style typed into /msg in every part", () => {
    const lines = send(`/msg bob \x1F${words}\x1F`, [], {
      color: null,
      formatting: [],
    });

    expect(lines.length).toBeGreaterThan(1);
    for (const line of lines) {
      expect(line.startsWith("PRIVMSG bob :\x1F")).toBe(true);
      expect(bytes(payload(line))).toBeLessThanOrEqual(toBob);
    }
  });
});
