import { beforeEach, describe, expect, test, vi } from "vitest";
import ircClient from "../../src/lib/ircClient";
import { playNotificationSound } from "../../src/lib/notificationSounds";
import { showChatNotification } from "../../src/lib/notifications";
import { unreadTotals } from "../../src/lib/unreadMentions";
import useStore from "../../src/store";
import {
  registerServerReplyHandlers,
  reportServerReply,
  showCommandReply,
} from "../../src/store/handlers/serverReplies";

vi.mock("../../src/lib/notificationSounds", () => ({
  playNotificationSound: vi.fn(),
  shouldPlayNotificationSound: vi.fn(() => true),
}));

vi.mock("../../src/lib/notifications", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../src/lib/notifications")>()),
  showChatNotification: vi.fn(),
}));

const serverId = "s1";
const reply = {
  serverId,
  type: "fail" as const,
  command: "MARKREAD",
  code: "ACCOUNT_REQUIRED",
  message: "You need an account",
};

function seedServer() {
  useStore.setState({
    servers: [
      {
        id: serverId,
        name: "test",
        host: "irc.example.com",
        port: 443,
        channels: [],
        privateChats: [],
        isConnected: true,
        users: [],
      } as never,
    ],
    messages: {},
    serverAlerts: {},
    globalNotifications: [],
  });
}

function notices() {
  return useStore.getState().messages[`${serverId}-server-notices`] ?? [];
}

function expectQuiet() {
  const state = useStore.getState();
  expect(playNotificationSound).not.toHaveBeenCalled();
  expect(showChatNotification).not.toHaveBeenCalled();
  expect(state.globalNotifications).toHaveLength(0);
  expect(state.servers[0].channels.some((c) => c.isMentioned)).toBe(false);
  expect(state.servers[0].privateChats).toHaveLength(0);
}

describe("server notices", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    seedServer();
    vi.spyOn(ircClient, "getCurrentUser").mockReturnValue({
      username: "me",
    } as never);
  });

  test("counts a failure as a problem without a sound or a toast", () => {
    document.dispatchEvent(new KeyboardEvent("keydown"));
    reportServerReply(useStore, reply);
    reportServerReply(useStore, { ...reply, type: "note", message: "FYI" });
    expect(notices()).toHaveLength(2);
    expect(notices()[0].standardReplyType).toBe("FAIL");
    expect(useStore.getState().serverAlerts[serverId]).toBe(1);
    expectQuiet();
  });

  test("files a dropped connection as a note without counting it as a problem", () => {
    ircClient.triggerEvent("serverError", {
      serverId,
      message: "Closing Link: me[127.0.0.1] (Registration Timeout)",
    });
    expect(notices()).toHaveLength(1);
    expect(notices()[0].standardReplyType).toBe("NOTE");
    expect(useStore.getState().serverAlerts[serverId] ?? 0).toBe(0);
  });

  test("keeps a server's welcome notice naming a command quiet", () => {
    ircClient.triggerEvent("USERNOTICE", {
      serverId,
      mtags: undefined,
      sender: "irc.example.com",
      message: "   /CATFACT - Learn about cats, me",
      timestamp: new Date(),
    });
    expect(notices()[0].content).toContain("/CATFACT");
    expect(useStore.getState().serverAlerts[serverId]).toBeUndefined();
    expectQuiet();
  });

  test("keeps a server command's private reply quiet", () => {
    ircClient.triggerEvent("USERMSG", {
      serverId,
      mtags: undefined,
      sender: "irc.example.com",
      target: "me",
      message: "Cat Fact: me, cats sleep a lot",
      timestamp: new Date(),
    });
    expect(notices()).toHaveLength(1);
    expect(useStore.getState().serverAlerts[serverId]).toBeUndefined();
    expectQuiet();
  });
});

describe("server notices problem count", () => {
  test("clears once the user looks at the server notices", () => {
    seedServer();
    registerServerReplyHandlers(useStore);
    reportServerReply(useStore, reply);
    expect(useStore.getState().serverAlerts[serverId]).toBe(1);
    useStore.setState((state) => ({
      ui: {
        ...state.ui,
        isNarrowView: false,
        selectedServerId: serverId,
        perServerSelections: {
          ...state.ui.perServerSelections,
          [serverId]: {
            selectedChannelId: "server-notices",
            selectedPrivateChatId: null,
          },
        },
      },
    }));
    expect(useStore.getState().serverAlerts[serverId]).toBe(0);
  });
});

describe("the lines of connecting", () => {
  const feed = (id: string, ...lines: string[]) =>
    (
      ircClient as unknown as {
        handleMessage(data: string, serverId: string): void;
      }
    ).handleMessage(lines.join("\r\n"), id);
  const burst = [
    ":irc.example.com 001 me :Welcome to the Example network, me",
    ":irc.example.com 002 me :Your host is irc.example.com",
    ":irc.example.com 003 me :This server was created yesterday",
    ":irc.example.com 004 me irc.example.com ircd-1 iow beI",
    ":irc.example.com 005 me CHANTYPES=# :are supported by this server",
    ":irc.example.com 251 me :There are 3 users on 1 server",
    ":irc.example.com 252 me 0 :IRC Operators online",
    ":irc.example.com 254 me 2 :channels formed",
    ":irc.example.com 255 me :I have 3 clients and 0 servers",
    ":irc.example.com 265 me 3 3 :Current local users 3, max 3",
    ":irc.example.com 266 me 3 3 :Current global users 3, max 3",
    ":irc.example.com 375 me :- irc.example.com Message of the day -",
    ":irc.example.com 372 me :- First line of the day",
    ":irc.example.com 372 me :- Second line of the day",
    ":irc.example.com 376 me :End of /MOTD command.",
  ];
  const nothingUnread = () => {
    const state = useStore.getState();
    expect("unreadServerNotices" in state).toBe(false);
    expect(state.serverAlerts).toEqual({});
    expect(unreadTotals(state.servers)).toEqual({ unread: 0, mentions: 0 });
  };

  beforeEach(() => {
    vi.clearAllMocks();
    seedServer();
    vi.spyOn(ircClient, "sendRaw").mockImplementation(() => {});
    ircClient.nicks.set(serverId, "me");
    useStore.setState((state) => ({
      ui: { ...state.ui, selectedServerId: null, perServerSelections: {} },
    }));
  });

  test("files the welcome and the MOTD under the server notices and marks nothing", () => {
    feed(serverId, ...burst);
    const texts = notices().map((m) => m.content);
    expect(texts).toEqual(
      expect.arrayContaining([
        "This server was created yesterday",
        "There are 3 users on 1 server",
      ]),
    );
    const motd = texts.filter((t) => t.includes("line of the day"));
    expect(motd).toHaveLength(1);
    expect(motd[0]).toContain("First line of the day");
    expect(motd[0]).toContain("Second line of the day");
    nothingUnread();
  });

  test("marks nothing for server and channel notices, CTCP requests and notes", () => {
    feed(
      serverId,
      ...burst,
      ":irc.example.com NOTICE me :*** You are connected",
      ":bob!u@h NOTICE #test :hello channel",
      ":bob!u@h PRIVMSG me :\u0001VERSION\u0001",
      ":irc.example.com NOTE * SOMETHING :Just so you know",
    );
    const texts = notices().map((m) => m.content);
    for (const line of [
      "You are connected",
      "hello channel",
      "VERSION",
      "Just so you know",
    ])
      expect(texts).toContainEqual(expect.stringContaining(line));
    nothingUnread();
  });

  test("adds the lines of a reconnect and nothing else", () => {
    feed(serverId, ...burst);
    const before = notices().length;
    feed(serverId, ...burst);
    expect(notices().length).toBeGreaterThan(before);
    nothingUnread();
  });

  test("still counts a failure as a problem until the notices are seen", () => {
    feed(
      serverId,
      ...burst,
      ":irc.example.com FAIL MARKREAD INVALID_PARAMS :Bad timestamp",
    );
    expect(useStore.getState().serverAlerts[serverId]).toBe(1);
    useStore.setState((state) => ({
      ui: {
        ...state.ui,
        isNarrowView: false,
        selectedServerId: serverId,
        perServerSelections: {
          [serverId]: {
            selectedChannelId: "server-notices",
            selectedPrivateChatId: null,
          },
        },
      },
    }));
    expect(useStore.getState().serverAlerts[serverId]).toBe(0);
  });

  test("asks a bound bouncer network for its MOTD once and files it as one line", () => {
    const bound = "b1";
    useStore.setState((state) => ({
      servers: [
        ...state.servers,
        {
          ...state.servers[0],
          id: bound,
          bouncerServerId: "ctl",
          bouncerNetid: "7",
        },
      ],
    }));
    ircClient.nicks.set(bound, "me");
    const requestMotd = vi
      .spyOn(ircClient, "requestMotd")
      .mockImplementation(() => {});
    feed(
      bound,
      ":soju.example 001 me :Welcome",
      ":soju.example 422 me :Use /motd to read the message of the day",
    );
    expect(requestMotd).toHaveBeenCalledTimes(1);
    feed(
      bound,
      ":irc.example.com 375 me :- irc.example.com Message of the day -",
      ":irc.example.com 372 me :- First line of the day",
      ":irc.example.com 376 me :End of /MOTD command.",
    );
    const lines = (
      useStore.getState().messages[`${bound}-server-notices`] ?? []
    ).filter((m) => m.content.includes("line of the day"));
    expect(lines).toHaveLength(1);
    nothingUnread();
    ircClient.nicks.delete(bound);
  });
});

describe("the answer to a typed command", () => {
  const refusal = {
    serverId,
    type: "fail" as const,
    command: "QUERY",
    code: "USAGE",
    message: "Not run. Type it as /query <user>",
  };
  const inChat = () => useStore.getState().messages[`${serverId}-c1`] ?? [];

  beforeEach(() => {
    vi.clearAllMocks();
    seedServer();
  });

  test("is one row in the chat where it was typed, and nothing else", () => {
    showCommandReply(useStore, refusal, "c1");

    expect(inChat()).toMatchObject([
      {
        type: "standard-reply",
        channelId: "c1",
        standardReplyType: "FAIL",
        standardReplyCommand: "QUERY",
        standardReplyCode: "USAGE",
        standardReplyMessage: "Not run. Type it as /query <user>",
      },
    ]);
    const state = useStore.getState();
    expect(notices()).toHaveLength(0);
    expect(state.serverAlerts).toEqual({});
    expect(state.globalNotifications).toHaveLength(0);
    expect(playNotificationSound).not.toHaveBeenCalled();
  });

  test("goes below a line the server stamped ahead of the device clock", () => {
    const ahead = new Date(Date.now() + 60 * 60 * 1000);
    useStore.setState({
      messages: {
        [`${serverId}-c1`]: [
          { id: "m1", type: "message", content: "hi", timestamp: ahead },
        ] as never,
      },
    });

    showCommandReply(useStore, refusal, "c1");

    expect(inChat().map((m) => m.type)).toEqual(["message", "standard-reply"]);
    expect(new Date(inChat()[1].timestamp).getTime()).toBe(ahead.getTime() + 1);
  });
});
