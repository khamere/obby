import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import {
  addressNick,
  type BridgedSender,
  bridgedSenders,
  channelProvider,
  type EmojiItem,
  emojiProvider,
  getActiveSlashQuery,
  mentionSlot,
  NO_BRIDGED_SENDERS,
  nickProvider,
  type SlashSuggestion,
  slashProvider,
  slashSuggestions,
  typedBotCommand,
  typedMentionProvider,
} from "../../../src/components/chat/completionProviders";
import type { CompletionProvider } from "../../../src/hooks/useCompletion";
import type { Channel, Message, Server, User } from "../../../src/types";

const users: User[] = [
  { id: "1", username: "alice", isOnline: true },
  { id: "2", username: "bob", isOnline: true },
  { id: "3", username: "Bobby", isOnline: false },
  { id: "4", username: "admin", isOnline: true },
];

function complete<T>(
  provider: CompletionProvider<T>,
  text: string,
  caret = text.length,
) {
  const range = provider.match(text, caret);
  if (!range) return null;
  const items = provider.getItems(range.query);
  if (items.length === 0) return null;
  const replacement = provider.accept(items[0], range, text);
  return `${text.slice(0, range.start)}${replacement}${text.slice(range.end)}`;
}

describe("nickProvider", () => {
  const nicks = nickProvider(users);

  it("adds a colon at the start of the message and a space mid-message", () => {
    expect(complete(nicks, "ali")).toBe("alice: ");
    expect(complete(nicks, "   ali")).toBe("   alice: ");
    expect(complete(nicks, "hey alice, tell bo")).toBe("hey alice, tell bob ");
  });

  it("completes only the part of the word before the caret", () => {
    expect(complete(nicks, "alice", 3)).toBe("alice: ce");
  });

  it("sorts case-insensitively and skips a nick typed out in full", () => {
    expect(nicks.getItems("BOB").map((u) => u.username)).toEqual(["Bobby"]);
    expect(nicks.getItems("bo").map((u) => u.username)).toEqual([
      "bob",
      "Bobby",
    ]);
    expect(nicks.getItems("a").map((u) => u.username)).toEqual([
      "admin",
      "alice",
    ]);
  });

  it("completes a nick typed after an @ or an opening bracket", () => {
    expect(complete(nicks, "@ali")).toBe("@alice ");
    expect(complete(nicks, "thanks @bo")).toBe("thanks @bob ");
    expect(complete(nicks, "(ali")).toBe("(alice ");
    expect(complete(nicks, '"ali')).toBe('"alice ');
    expect(nicks.match("hi @", 4)).toBeNull();
  });

  it("keeps a bracket that can start a nick", () => {
    const bracketed = nickProvider([
      { id: "9", username: "[bot]", isOnline: true },
      { id: "10", username: "{x}", isOnline: true },
    ]);
    expect(complete(bracketed, "[b")).toBe("[bot]: ");
    expect(complete(bracketed, "{")).toBe("{x}: ");
  });

  it("adds no second space before the text after the caret", () => {
    expect(complete(nicks, "ali world", 3)).toBe("alice: world");
    expect(complete(nicks, "hi bo there", 5)).toBe("hi bob there");
  });

  it("offers nothing on an empty word and every member for the picker", () => {
    expect(nicks.match("hello ", 6)).toBeNull();
    expect(nicks.getItems("")).toHaveLength(users.length);
  });
});

describe("typedMentionProvider", () => {
  const mentions = typedMentionProvider(nickProvider(users));

  it("opens without Tab once a character follows an @", () => {
    expect(mentions.manual).toBe(false);
    expect(mentions.match("hi @", 4)).toBeNull();
    expect(mentions.match("hi @a", 5)).toEqual({
      query: "a",
      start: 4,
      end: 5,
    });
    expect(complete(mentions, "@bo")).toBe("@bob ");
  });

  it("leaves a plain word and an @ inside a word to Tab", () => {
    expect(mentions.match("hi al", 5)).toBeNull();
    expect(mentions.match("mail a@b", 8)).toBeNull();
  });
});

describe("channelProvider", () => {
  const isChannel = (name: string) => "#&".includes(name[0]);
  const channels = channelProvider(
    ["#obby", "#Off-topic", "&local", "#help"],
    isChannel,
  );

  it("completes a channel name with a space after it", () => {
    expect(complete(channels, "join #ob")).toBe("join #obby ");
    expect(complete(channels, "#OF")).toBe("#Off-topic ");
    expect(complete(channels, "&")).toBe("&local ");
    expect(complete(channels, "see #he there", 7)).toBe("see #help there");
  });

  it("lists the channels in name order and skips one typed out in full", () => {
    expect(channels.getItems("#").map(String)).toEqual([
      "#help",
      "#obby",
      "#Off-topic",
    ]);
    expect(channels.getItems("#obby")).toEqual([]);
  });

  it("leaves words that are no channel name to the other providers", () => {
    expect(channels.match("hello ob", 8)).toBeNull();
    expect(channels.match("hello ", 6)).toBeNull();
  });

  it("leaves a prefix that no channel name starts with to the nick provider", () => {
    const anyPrefix = channelProvider(["#obby"], () => true);
    expect(anyPrefix.match("hi ^bo", 6)).toBeNull();
    expect(anyPrefix.match("hi #o", 5)).toEqual({
      query: "#o",
      start: 3,
      end: 5,
    });
  });
});

describe("mentionSlot", () => {
  it("puts the nick at the caret, apart from the word before it", () => {
    expect(mentionSlot("hello world", 5)).toEqual({
      start: 5,
      end: 5,
      lead: " ",
      afterAt: false,
    });
    expect(mentionSlot("hello ", 6).lead).toBe("");
    expect(mentionSlot("", 0).lead).toBe("");
  });

  it("covers the selection", () => {
    expect(mentionSlot("hello world", 6, 11)).toMatchObject({
      start: 6,
      end: 11,
      lead: "",
    });
  });

  it("completes an @word typed before the caret and keeps its @", () => {
    expect(mentionSlot("hi @al", 6)).toEqual({
      start: 4,
      end: 6,
      lead: "",
      afterAt: true,
    });
    expect(mentionSlot("@", 1)).toEqual({
      start: 1,
      end: 1,
      lead: "",
      afterAt: true,
    });
  });

  it("leaves an @ inside a word alone", () => {
    expect(mentionSlot("mail alice@example.com and ping ", 32)).toEqual({
      start: 32,
      end: 32,
      lead: "",
      afterAt: false,
    });
    expect(mentionSlot("mail a@b", 8)).toEqual({
      start: 8,
      end: 8,
      lead: " ",
      afterAt: false,
    });
  });
});

describe("addressNick", () => {
  it("addresses at the start of a line and names mid-line", () => {
    expect(addressNick("alice", "", "")).toBe("alice: ");
    expect(addressNick("alice", "hi ", "")).toBe("alice ");
  });

  it("adds no space before text that starts with one", () => {
    expect(addressNick("alice", "", " world")).toBe("alice:");
    expect(addressNick("alice", "hi ", " there")).toBe("alice");
    expect(addressNick("alice", "hi ", "x")).toBe("alice ");
  });
});

function line(userId: string, extra: Partial<Message> = {}): Message {
  return {
    id: `${userId}-${extra.bridgedVia ?? "plain"}`,
    type: "message",
    content: "hi",
    timestamp: new Date("2024-01-01T12:00:00Z"),
    userId,
    channelId: "channel1",
    serverId: "server1",
    reactions: [],
    replyMessage: null,
    mentioned: [],
    ...extra,
  };
}

describe("bridgedSenders", () => {
  const viaBot = { bridgedVia: "Bot" };

  it("lists each relayed person once, newest first, in the newest spelling", () => {
    expect(
      bridgedSenders([
        line("mara", viaBot),
        line("alice"),
        line("Tobi", viaBot),
        line("MARA", viaBot),
      ]),
    ).toEqual([
      { name: "MARA", via: "Bot" },
      { name: "Tobi", via: "Bot" },
    ]);
  });

  it("leaves out a web user who is on IRC under a wrapped nick", () => {
    expect(
      bridgedSenders([
        line("(Tobias)", { displayNick: "Tobias", bridgedVia: "web" }),
      ]),
    ).toEqual([]);
  });

  it("leaves out a name that would be sent as a command", () => {
    expect(bridgedSenders([line("/quit", viaBot)])).toEqual([]);
  });

  it("keeps the newest label for a name relayed from two places", () => {
    expect(
      bridgedSenders([
        line("mara", { bridgedVia: "Relay (site)" }),
        line("mara", { bridgedVia: "Relay (matrix)" }),
      ]),
    ).toEqual([{ name: "mara", via: "Relay (matrix)" }]);
  });

  it("stops at the most recent people once the limit is reached", () => {
    const lines = Array.from({ length: 60 }, (_, i) => line(`n${i}`, viaBot));
    const names = bridgedSenders(lines).map((s) => s.name);
    expect(names).toHaveLength(50);
    expect(names[0]).toBe("n59");
    expect(names[49]).toBe("n10");
    expect(bridgedSenders(lines, 2).map((s) => s.name)).toEqual(["n59", "n58"]);
  });

  it("hands back one shared empty list when nobody was relayed", () => {
    expect(bridgedSenders([])).toBe(NO_BRIDGED_SENDERS);
    expect(bridgedSenders([line("alice"), line("bob")])).toBe(
      NO_BRIDGED_SENDERS,
    );
  });
});

describe("nickProvider with bridged names", () => {
  const bridged: BridgedSender[] = [
    { name: "boris", via: "Bot" },
    { name: "boa", via: "Bot" },
    { name: "ALICE", via: "Bot" },
    { name: "mara", via: "Relay (site)" },
    { name: "Tobi.K|web", via: "Bot" },
    { name: "Ünal", via: "Bot" },
  ];
  const nicks = nickProvider(users, bridged);
  const item = (query: string) => nicks.getItems(query)[0];

  it("lists members first and bridged names after them, each block A-Z", () => {
    expect(nicks.getItems("bo").map((u) => u.username)).toEqual([
      "bob",
      "Bobby",
      "boa",
      "boris",
    ]);
  });

  it("keeps only the member's row for a bridged name spelled the same", () => {
    const found = nicks.getItems("ali");
    expect(found).toHaveLength(1);
    expect(found[0].id).toBe("1");
    expect(found[0].bridgedVia).toBeUndefined();

    const all = nicks.getItems("");
    expect(all).toHaveLength(users.length + 5);
    expect(new Set(all.map(nicks.getKey)).size).toBe(all.length);
    expect(nicks.getKey(item("mar"))).toBe("bridged:mara");
  });

  it("writes a bridged name like a nick and skips one typed out in full", () => {
    expect(complete(nicks, "mar")).toBe("mara: ");
    expect(complete(nicks, "hey mar")).toBe("hey mara ");
    expect(nicks.getItems("mara")).toEqual([]);
  });

  it("completes names with punctuation and letters outside ASCII as they are", () => {
    expect(complete(nicks, "tob")).toBe("Tobi.K|web: ");
    expect(complete(nicks, "ün")).toBe("Ünal: ");
  });

  it("marks a bridged row with the place it was relayed from", () => {
    const { unmount } = render(<div>{nicks.renderItem(item("mar"))}</div>);
    expect(screen.getByText("via Relay (site)")).toBeInTheDocument();
    unmount();

    render(<div>{nicks.renderItem(item("ali"))}</div>);
    expect(screen.queryByText(/^via /)).toBeNull();
  });

  it("offers the members alone when no bridged names are given", () => {
    expect(nickProvider(users).getItems("")).toHaveLength(users.length);
    expect(nickProvider(users, NO_BRIDGED_SENDERS).getItems("")).toEqual(
      nickProvider(users).getItems(""),
    );
  });
});

describe("emojiProvider", () => {
  const emojis: EmojiItem[] = [
    {
      unified: "1f600",
      short_names: ["grinning"],
      category: "Smileys",
      emoji: "😀",
    },
    {
      unified: "custom-p-party",
      short_names: ["party"],
      category: "Custom",
      emoji: ":party:",
      imageUrl: "https://example.test/party.png",
    },
  ];
  const provider = emojiProvider(emojis);

  it("replaces the :word before the caret with the emoji", () => {
    expect(complete(provider, "hi :grin")).toBe("hi 😀");
    expect(complete(provider, "hi :par")).toBe("hi :party:");
  });

  it("matches digits and signs after the colon", () => {
    expect(provider.match("ok :+1", 6)).toEqual({
      query: "+1",
      start: 3,
      end: 6,
    });
    expect(provider.match(":+1", 3)).toEqual({ query: "+1", start: 0, end: 3 });
  });

  it("leaves a colon inside a word as text", () => {
    expect(provider.match("at 12:30", 8)).toBeNull();
    expect(provider.match("host:8080", 9)).toBeNull();
    expect(provider.match("::", 2)).toBeNull();
  });

  it("starts a shortcode right after an emoji", () => {
    expect(complete(provider, "👍:grin")).toBe("👍😀");
  });

  it("claims a bare colon so Tab never falls through to nicks", () => {
    expect(provider.match("hi :", 4)).toEqual({ query: "", start: 3, end: 4 });
    expect(provider.getItems("")).toEqual([]);
  });
});

describe("slashProvider", () => {
  const commands: SlashSuggestion[] = [
    { name: "join", source: { kind: "client" } },
    { name: "roll", source: { kind: "bot", botNick: "dice" } },
    {
      name: "forecast",
      options: [{ name: "city", required: true }],
      source: { kind: "bot", botNick: "weather" },
    },
  ];

  it("matches only while the command name is typed", () => {
    expect(getActiveSlashQuery("/Jo", 3)).toBe("jo");
    expect(getActiveSlashQuery("/join #a", 8)).toBeNull();
    expect(getActiveSlashQuery("//join", 6)).toBeNull();
    expect(getActiveSlashQuery("hi /join", 8)).toBeNull();
  });

  it("fills the whole input, routing bot commands to their bot", () => {
    const provider = slashProvider(commands, vi.fn());
    expect(complete(provider, "/jo")).toBe("/join ");
    expect(complete(provider, "/ro")).toBe("/roll@dice ");
  });

  it("leaves Enter to the input once a command needing nothing more is typed", () => {
    const provider = slashProvider(
      [
        ...commands,
        { name: "rehash", source: { kind: "server" } },
        {
          name: "msg",
          options: [{ name: "user", required: true }],
          source: { kind: "client" },
        },
      ],
      vi.fn(),
    );
    const isComplete = (query: string) =>
      provider.isComplete?.(query, provider.getItems(query));
    expect(isComplete("rehash")).toBe(true);
    expect(isComplete("roll")).toBe(true);
    expect(isComplete("reh")).toBe(false);
    expect(isComplete("msg")).toBe(false);
    expect(isComplete("forecast")).toBe(false);
  });

  it("hands bot commands with options to the param form", () => {
    const onPickWithOptions = vi.fn();
    const provider = slashProvider(commands, onPickWithOptions);
    const range = { query: "fo", start: 0, end: 3 };
    expect(provider.accept(commands[2], range, "/fo")).toBeUndefined();
    expect(onPickWithOptions).toHaveBeenCalledWith(commands[2]);
  });
});

describe("slashSuggestions", () => {
  const channel = {
    users: [{ id: "h", username: "HelpBot", isOnline: true }],
  } as Channel;
  const server = {
    botCommands: {
      helpbot: [{ name: "help" }],
      dicebot: [{ name: "roll" }],
      away: [{ name: "ping" }],
    },
    bots: { dicebot: { scope: "server" } },
    cmdsAvailable: ["HELP", "kick", "roll"],
  } as unknown as Server;

  it("lists server commands ahead of channel bots present here and server bots anywhere", () => {
    const names = slashSuggestions(server, channel)
      .filter((s) => s.source.kind !== "client")
      .map((s) => `${s.source.kind}:${s.name}`);
    expect(names).toEqual([
      "server:HELP",
      "server:kick",
      "server:roll",
      "bot:roll",
      "bot:help",
    ]);
  });

  it("lists a network bot ahead of a directory channel bot ahead of any other bot", () => {
    const here = {
      users: ["plain", "listed", "network"].map((username) => ({
        id: username,
        username,
        isOnline: true,
      })),
    } as Channel;
    const ranked = {
      botCommands: {
        plain: [{ name: "pkg" }],
        listed: [{ name: "pkg" }],
        network: [{ name: "pkg" }],
      },
      bots: {
        plain: { bot_id: "draft-bot-cmds:plain", scope: "channel" },
        listed: { bot_id: "7", scope: "channel" },
        network: { bot_id: "9", scope: "server" },
      },
    } as unknown as Server;
    const bots = slashSuggestions(ranked, here)
      .filter((s) => s.source.kind === "bot")
      .map((s) => (s.source.kind === "bot" ? s.source.botNick : ""));
    expect(bots).toEqual(["network", "listed", "plain"]);
  });

  it("lists the operator commands with what they take only to an IRC operator", () => {
    const opers = ["sajoin", "sapart", "sanick", "samode", "kill"];
    expect(
      slashSuggestions(server, channel).some((s) => opers.includes(s.name)),
    ).toBe(false);
    const asOper = slashSuggestions(server, channel, true);
    const sapart = asOper.find((s) => s.name === "sapart");
    expect(sapart?.source).toEqual({ kind: "server" });
    expect(sapart?.options?.map((o) => o.name)).toEqual([
      "user",
      "channel",
      "reason",
    ]);
    for (const name of opers)
      expect(asOper.filter((s) => s.name === name)).toHaveLength(1);
  });

  it("lists an operator command once when the server advertises it too", () => {
    const advertised = {
      ...server,
      cmdsAvailable: ["SAPART", "kill"],
    } as Server;
    const names = slashSuggestions(advertised, channel, true).map((s) =>
      s.name.toLowerCase(),
    );
    expect(names.filter((n) => n === "sapart")).toHaveLength(1);
    expect(names.filter((n) => n === "kill")).toHaveLength(1);
  });

  it("drops channel bots and channel-only client commands outside a channel", () => {
    const outside = slashSuggestions(server, undefined);
    expect(outside.some((s) => s.name === "help")).toBe(false);
    expect(outside.some((s) => s.name === "whisper")).toBe(false);
    expect(
      slashSuggestions(server, channel).some((s) => s.name === "whisper"),
    ).toBe(true);
  });
});

describe("typedBotCommand", () => {
  const pkg = (botNick: string): SlashSuggestion => ({
    name: "pkg",
    options: [{ name: "repo", required: true }],
    source: { kind: "bot", botNick },
  });

  it("finds the bot command once a space follows its name", () => {
    expect(typedBotCommand("/pkg ", 5, [pkg("cloudbot")])?.source).toEqual({
      kind: "bot",
      botNick: "cloudbot",
    });
    expect(typedBotCommand("/pkg", 4, [pkg("cloudbot")])).toBeNull();
    expect(typedBotCommand("/pkg x", 6, [pkg("cloudbot")])).toBeNull();
  });

  it("takes the first-listed bot unless the bot is named", () => {
    const both = [pkg("a"), pkg("b")];
    expect(typedBotCommand("/pkg ", 5, both)?.source).toEqual({
      kind: "bot",
      botNick: "a",
    });
    expect(typedBotCommand("/pkg@B ", 7, both)?.source).toEqual({
      kind: "bot",
      botNick: "b",
    });
  });

  it("leaves a bare name the server offers to the server", () => {
    const server: SlashSuggestion = { name: "pkg", source: { kind: "server" } };
    expect(typedBotCommand("/pkg ", 5, [server, pkg("a")])).toBeNull();
    expect(typedBotCommand("/pkg@a ", 7, [server, pkg("a")])?.source).toEqual({
      kind: "bot",
      botNick: "a",
    });
  });

  it("leaves client commands to the client", () => {
    const me: SlashSuggestion = { name: "pkg", source: { kind: "client" } };
    expect(typedBotCommand("/pkg ", 5, [me, pkg("a")])).toBeNull();
  });
});

describe("the commands the client runs itself", () => {
  const appNames = [
    "query",
    "whois",
    "ignore",
    "unignore",
    "list",
    "clear",
    "close",
    "raw",
  ];
  const channel = { users: [] } as unknown as Channel;
  const server = { cmdsAvailable: ["LIST", "WHOIS", "HELP"] } as Server;

  it("hides the server's command of the same name", () => {
    const suggestions = slashSuggestions(server, channel);
    expect(
      suggestions.filter((s) => s.source.kind === "server").map((s) => s.name),
    ).toEqual(["HELP"]);
    for (const name of appNames)
      expect(
        suggestions.filter((s) => s.name.toLowerCase() === name),
      ).toMatchObject([{ source: { kind: "client" } }]);
  });

  it("describes close by what it closes", () => {
    const close = (inChannel: Channel | undefined) =>
      slashSuggestions(server, inChannel).find((s) => s.name === "close")
        ?.description;
    expect(close(channel)).toBe("Leave channel");
    expect(close(undefined)).toBe("Close conversation");
  });

  it("runs on Enter once the name is typed, except where an argument is required", () => {
    const provider = slashProvider(slashSuggestions(server, channel), vi.fn());
    const isComplete = (query: string) =>
      provider.isComplete?.(query, provider.getItems(query));
    for (const name of ["close", "clear", "list", "ignore", "whois"])
      expect(isComplete(name)).toBe(true);
    expect(isComplete("query")).toBe(false);
    expect(isComplete("raw")).toBe(false);
  });

  it("offers clear before close", () => {
    const provider = slashProvider(slashSuggestions(server, channel), vi.fn());
    expect(provider.getItems("cl").map((c) => c.name)).toEqual([
      "clear",
      "close",
    ]);
  });
});
