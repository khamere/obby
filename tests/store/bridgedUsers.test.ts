import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import {
  resetBridgeRulesForTests,
  saveOwnBridgeRules,
} from "../../src/lib/bridgeRules";
import ircClient from "../../src/lib/ircClient";
import { shouldShowMessageHeader } from "../../src/lib/messageGrouping";
import { upstreamHostForServer } from "../../src/lib/networkHost";
import type { AppState } from "../../src/store";
import useStore from "../../src/store";
import { countUnread } from "../../src/store/helpers";
import type { Channel, Server } from "../../src/types";

vi.mock("../../src/lib/notificationSounds", () => ({
  playNotificationSound: vi.fn(),
  shouldPlayNotificationSound: () => false,
}));

const SID = "s1";
const CID = "c1";
const KEY = `${SID}-${CID}`;

const file = (rules: unknown[]) => JSON.stringify({ version: 1, rules });
const ALDER = {
  host: "irc.alder.example",
  bot: "Bot",
  formats: ["[{nick}] {text}"],
};
const LANTERN = {
  host: "irc.lantern.example",
  nickFormat: "({nick})",
  label: "web",
};

const channel = (): Channel => ({
  id: CID,
  name: "#general",
  isPrivate: false,
  serverId: SID,
  unreadCount: 0,
  isMentioned: false,
  messages: [],
  users: [],
});

function setup(host: string, bridgedUsers = true) {
  useStore.setState((state) => ({
    servers: [
      {
        id: SID,
        name: "Test",
        host,
        port: 6697,
        isConnected: true,
        users: [],
        channels: [channel()],
        privateChats: [],
        capabilities: [],
      } as Server,
    ],
    messages: {},
    activeBatches: {},
    processedMessageIds: new Set(),
    globalSettings: { ...state.globalSettings, bridgedUsers },
  }));
}

function emit(
  sender: string,
  message: string,
  mtags?: Record<string, string>,
  timestamp = new Date(),
) {
  ircClient.triggerEvent("CHANMSG", {
    serverId: SID,
    mtags,
    sender,
    channelName: "#general",
    message,
    timestamp,
  });
}

const last = () => useStore.getState().messages[KEY]?.at(-1);

describe("bridged users in CHANMSG", () => {
  beforeEach(() => {
    vi.spyOn(ircClient, "sendRaw").mockImplementation(() => {});
    vi.spyOn(ircClient, "getCurrentUser").mockReturnValue({
      id: "u1",
      username: "me",
    } as never);
    resetBridgeRulesForTests();
    saveOwnBridgeRules(file([ALDER, LANTERN]));
    setup("irc.alder.example");
  });

  afterEach(() => {
    resetBridgeRulesForTests();
    vi.restoreAllMocks();
  });

  test("a matching bot line is stored as the person", () => {
    emit("Bot", "[mara] hi");
    expect(last()).toMatchObject({
      userId: "mara",
      content: "hi",
      bridgedVia: "Bot",
      bridgedOriginal: "[mara] hi",
    });
  });

  test("a bot line that matches no template stays the bot's", () => {
    emit("Bot", "Welcome aboard");
    expect(last()).toMatchObject({ userId: "Bot", content: "Welcome aboard" });
    expect(last()?.bridgedVia).toBeUndefined();
  });

  test("the bot tag does not follow the person", () => {
    emit("Bot", "[mara] hi", { bot: "", msgid: "m1" });
    expect(last()?.tags).toEqual({ msgid: "m1" });
  });

  test("my own nick through the bridge is not a mention", () => {
    emit("Bot", "[me] me: test");
    expect(last()).toMatchObject({
      userId: "me",
      bridgedVia: "Bot",
      mentioned: [],
    });
  });

  test("invisible characters in the name do not make a second person", () => {
    emit("Bot", "[mara] one");
    const plain = last();
    emit("Bot", "[m\u200Bara] two \u{1F468}\u200D\u{1F469}");
    const hidden = last();
    expect(hidden).toMatchObject({
      userId: "mara",
      content: "two \u{1F468}\u200D\u{1F469}",
      bridgedVia: "Bot",
      bridgedOriginal: "[m\u200Bara] two \u{1F468}\u200D\u{1F469}",
    });
    expect(plain && hidden && shouldShowMessageHeader(plain, hidden)).toBe(
      false,
    );
  });

  test("an ignore entry for the person covers a name with invisible characters", () => {
    const { ignoreList } = useStore.getState().globalSettings;
    useStore.setState((state) => ({
      globalSettings: { ...state.globalSettings, ignoreList: ["mara!*@*"] },
    }));
    emit("Bot", "[nilo] kept");
    emit("Bot", "[ma\u200Cra] dropped");
    const shown = last();
    useStore.setState((state) => ({
      globalSettings: { ...state.globalSettings, ignoreList },
    }));
    expect(shown).toMatchObject({ userId: "nilo", content: "kept" });
  });

  test("an ignore entry saved with the invisible characters covers the person", () => {
    const { ignoreList } = useStore.getState().globalSettings;
    useStore.setState((state) => ({
      globalSettings: {
        ...state.globalSettings,
        ignoreList: ["m\u200Bara!*@*"],
      },
    }));
    emit("Bot", "[nilo] kept");
    emit("Bot", "[m\u200Bara] dropped");
    emit("Bot", "[mara] dropped");
    emit("Bot", "[ma\u200Cra] dropped");
    const shown = last();
    useStore.setState((state) => ({
      globalSettings: { ...state.globalSettings, ignoreList },
    }));
    expect(shown).toMatchObject({ userId: "nilo", content: "kept" });
  });

  test("an ignore entry with invisible characters leaves a person on IRC alone", () => {
    const { ignoreList } = useStore.getState().globalSettings;
    useStore.setState((state) => ({
      globalSettings: {
        ...state.globalSettings,
        ignoreList: ["m\u200Bara!*@*"],
      },
    }));
    emit("mara", "from IRC");
    const shown = last();
    useStore.setState((state) => ({
      globalSettings: { ...state.globalSettings, ignoreList },
    }));
    expect(shown).toMatchObject({ userId: "mara", content: "from IRC" });
    expect(shown?.bridgedVia).toBeUndefined();
  });

  test("my own nick with invisible characters through the bridge is not a mention", () => {
    emit("Bot", "[m\u200Be] me: test");
    expect(last()).toMatchObject({
      userId: "me",
      bridgedVia: "Bot",
      mentioned: [],
    });
  });

  test("a name of only invisible characters stays the bot's line", () => {
    emit("Bot", "[\u200B] hi");
    expect(last()).toMatchObject({ userId: "Bot", content: "[\u200B] hi" });
    expect(last()?.bridgedVia).toBeUndefined();
  });

  test("a mention inside the stripped text still counts", () => {
    emit("Bot", "[mara] me: hi");
    expect(last()?.mentioned).toEqual(["me"]);
  });

  test("the setting off leaves lines untouched", () => {
    setup("irc.alder.example", false);
    emit("Bot", "[mara] hi");
    expect(last()).toMatchObject({ userId: "Bot", content: "[mara] hi" });
  });

  test("a wrapped nick gets a display nick and keeps its userId", () => {
    setup("irc.lantern.example");
    emit("(Tobias)", "o/");
    expect(last()).toMatchObject({
      userId: "(Tobias)",
      displayNick: "Tobias",
      bridgedVia: "web",
      content: "o/",
    });
    expect(last()?.bridgedOriginal).toBeUndefined();
  });
});

describe("bridged BBCode in CHANMSG", () => {
  beforeEach(() => {
    vi.spyOn(ircClient, "sendRaw").mockImplementation(() => {});
    vi.spyOn(ircClient, "getCurrentUser").mockReturnValue({
      id: "u1",
      username: "me",
    } as never);
    resetBridgeRulesForTests();
    saveOwnBridgeRules(file([{ ...ALDER, bbcode: true }]));
    setup("irc.alder.example");
  });

  afterEach(() => {
    resetBridgeRulesForTests();
    vi.restoreAllMocks();
  });

  const channelMentioned = () =>
    countUnread(useStore.getState().messages[KEY] ?? [], 0, "me", false)
      .isMentioned;

  test("a flagged bot line is stored converted, with the raw line kept", () => {
    const raw = "[mara] [b]hi[/b] [url=https://example.com/a]page[/url]";
    emit("Bot", raw);
    expect(last()).toMatchObject({
      userId: "mara",
      content: "\x02hi\x02 page (https://example.com/a)",
      bridgedOriginal: raw,
      bridgedVia: "Bot",
    });
  });

  test("a converted name is a mention", () => {
    emit("Bot", "[mara] [color=red]me[/color]: look");
    expect(last()?.mentioned).toEqual(["me"]);
    expect(channelMentioned()).toBe(true);
  });

  test("without the flag the tagged name is not a mention", () => {
    saveOwnBridgeRules(file([ALDER]));
    emit("Bot", "[mara] [color=red]me[/color]: look");
    expect(last()?.mentioned).toEqual([]);
    expect(channelMentioned()).toBe(false);
  });

  test("my own words through the bridge are not a mention", () => {
    emit("Bot", "[me] [b]me[/b]");
    expect(last()).toMatchObject({ userId: "me", mentioned: [] });
  });

  test("the setting off leaves the bot's line with its tags", () => {
    setup("irc.alder.example", false);
    emit("Bot", "[mara] [b]hi[/b]");
    expect(last()).toMatchObject({
      userId: "Bot",
      content: "[mara] [b]hi[/b]",
    });
  });

  test("the same line converts the same way, and a repeated msgid stays one row", () => {
    const raw =
      "[mara] [color=red]a[/color] [img]https://example.com/a.png[/img]";
    emit("Bot", raw, { msgid: "m1" });
    emit("Bot", raw, { msgid: "m2" });
    const rows = useStore.getState().messages[KEY] ?? [];
    expect(rows).toHaveLength(2);
    expect(rows[0].content).toBe(rows[1].content);
    emit("Bot", raw, { msgid: "m2" });
    expect(useStore.getState().messages[KEY]).toHaveLength(2);
  });
});

describe("upstreamHostForServer", () => {
  test("uses the bouncer network's host for a bound connection", () => {
    const state = {
      servers: [
        {
          id: SID,
          host: "bouncer.example",
          bouncerServerId: "b",
          bouncerNetid: "7",
        } as Server,
        { id: "s2", host: "IRC.Direct.example." } as Server,
      ],
      bouncers: {
        b: {
          networks: { "7": { attributes: { host: "irc.alder.example" } } },
        },
      },
    } as unknown as Pick<AppState, "servers" | "bouncers">;
    expect(upstreamHostForServer(state, SID)).toBe("irc.alder.example");
    expect(upstreamHostForServer(state, "s2")).toBe("irc.direct.example");
    expect(upstreamHostForServer(state, "nope")).toBe("");
  });
});

describe("split posts from a bridge in CHANMSG", () => {
  const LONG = `[mara] ${"word ".repeat(45)}`;
  const at = (ms: number) => new Date(Date.parse("2026-01-01T12:00:00Z") + ms);
  const rows = () =>
    (useStore.getState().messages[KEY] ?? []).map((m) => [
      m.userId,
      m.content.slice(0, 12),
      m.bridgedVia,
    ]);

  beforeEach(() => {
    vi.spyOn(ircClient, "sendRaw").mockImplementation(() => {});
    vi.spyOn(ircClient, "getCurrentUser").mockReturnValue({
      id: "u1",
      username: "me",
    } as never);
    resetBridgeRulesForTests();
    saveOwnBridgeRules(file([{ ...ALDER, continues: true }]));
    setup("irc.alder.example");
  });

  afterEach(() => {
    resetBridgeRulesForTests();
    vi.restoreAllMocks();
  });

  test("the rest of a long post is stored as the person, by the bot's own timestamps", () => {
    emit("Bot", LONG, undefined, at(0));
    emit("Bot", "and the rest", undefined, at(50));
    emit("Bot", "[nilo] hi", undefined, at(5000));
    emit("Bot", "Giveaway started", undefined, at(5200));
    expect(rows()).toEqual([
      ["mara", "word word wo", "Bot"],
      ["mara", "and the rest", "Bot"],
      ["nilo", "hi", "Bot"],
      ["Bot", "Giveaway sta", undefined],
    ]);
  });
});
