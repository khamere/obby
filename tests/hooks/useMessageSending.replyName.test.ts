import { renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useMessageSending } from "../../src/hooks/useMessageSending";
import { parseMultilineLimits } from "../../src/lib/irc/multiline";
import ircClient from "../../src/lib/ircClient";
import type { FormattingType } from "../../src/lib/messageFormatter";
import { byteLength } from "../../src/lib/messageProtocol";
import { rainbowText } from "../../src/lib/rainbow";
import useStore from "../../src/store";
import { routeOutgoingPM } from "../../src/store/handlers/e2eeOutbound";
import type { Channel, Message, PrivateChat, Server } from "../../src/types";

// A line goes out only over an open connection.
beforeEach(() => {
  vi.spyOn(ircClient, "isSocketOpen").mockReturnValue(true);
});

vi.mock("../../src/store/handlers/e2eeOutbound", () => ({
  routeOutgoingPM: vi.fn(() => "none"),
}));

const me = { id: "me", username: "me", isOnline: true };
const channel = { id: "c1", name: "#lobby", users: [me] } as unknown as Channel;
const friend = { id: "p1", username: "friend" } as unknown as PrivateChat;
const server = {
  id: "s1",
  name: "net",
  channels: [channel],
  privateChats: [friend],
} as unknown as Server;

const target = (fields: Partial<Message>) => fields as Message;
const mara = target({ userId: "mara", bridgedVia: "Bot", msgid: "m1" });
const maraWithoutId = target({ userId: "mara", bridgedVia: "Bot" });
const bob = target({ userId: "bob", msgid: "m2" });

const REPLY_TO_MARA = "@+reply=m1;+draft/reply=m1 ";
const payload = (line: string) => line.slice(line.indexOf(" :") + 2);

interface SendOptions {
  caps?: string[];
  inPrivateChat?: boolean;
  color?: string | null;
  formatting?: FormattingType[];
}

function send(
  text: string,
  replyTo: Message | null,
  {
    caps = [],
    inPrivateChat = false,
    color = null,
    formatting = [],
  }: SendOptions = {},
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
  const sendRaw = vi
    .spyOn(ircClient, "sendRaw")
    .mockImplementation((_, line) => {
      lines.push(line);
    });
  const { result } = renderHook(() =>
    useMessageSending({
      selectedServerId: "s1",
      selectedChannelId: inPrivateChat ? null : "c1",
      selectedPrivateChatId: inPrivateChat ? "p1" : null,
      selectedChannel: inPrivateChat ? null : channel,
      selectedPrivateChat: inPrivateChat ? friend : null,
      currentUser: me,
      selectedColor: color,
      selectedFormatting: formatting,
      localReplyTo: replyTo,
    }),
  );
  result.current.sendMessage(text);
  return { lines, sendRaw };
}

const withSetting = (
  settings: Partial<ReturnType<typeof useStore.getState>["globalSettings"]>,
) =>
  useStore.setState((state) => ({
    globalSettings: { ...state.globalSettings, ...settings },
  }));

describe("a channel reply that starts with the person's name", () => {
  beforeEach(() => {
    vi.mocked(routeOutgoingPM).mockReturnValue("none");
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    vi.mocked(routeOutgoingPM).mockClear();
    withSetting({ nameInReplies: true, autoFallbackToSingleLine: true });
    useStore.setState({ servers: [server], messages: {} });
  });

  it("names a bridged person and keeps the reply tags", () => {
    expect(send("thanks", mara).lines).toEqual([
      `${REPLY_TO_MARA}PRIVMSG #lobby :mara: thanks`,
    ]);
  });

  it("names a bridged person whose line has no message id", () => {
    expect(send("thanks", maraWithoutId).lines).toEqual([
      "PRIVMSG #lobby :mara: thanks",
    ]);
  });

  it("sends a reply to an IRC user's line with a message id as typed", () => {
    expect(send("hello", bob).lines).toEqual([
      "@+reply=m2;+draft/reply=m2 PRIVMSG #lobby :hello",
    ]);
  });

  it("names an IRC user whose line has no message id", () => {
    expect(send("hello", target({ userId: "bob" })).lines).toEqual([
      "PRIVMSG #lobby :bob: hello",
    ]);
  });

  it("sends the text as typed when the setting is off", () => {
    withSetting({ nameInReplies: false });
    expect(send("thanks", mara).lines).toEqual([
      `${REPLY_TO_MARA}PRIVMSG #lobby :thanks`,
    ]);
  });

  it("adds no second name when the text opens with it", () => {
    const { lines } = send("mara: thanks", mara);
    expect(lines.map(payload)).toEqual(["mara: thanks"]);
  });

  it("sends an action as typed", () => {
    expect(send("/me waves", mara).lines).toEqual([
      `${REPLY_TO_MARA}PRIVMSG #lobby :\u0001ACTION waves\u0001`,
    ]);
  });

  it("sends a reply to a whisper as typed", () => {
    const whisper = target({
      userId: "bob",
      tags: { "+channel-context": "#lobby" },
    });
    expect(send("hello", whisper).lines).toEqual([
      "@+channel-context=#lobby;+draft/channel-context=#lobby PRIVMSG bob :hello",
    ]);
  });

  it("sends a reply in a private chat as typed", () => {
    const { lines } = send("hello", target({ userId: "friend" }), {
      inPrivateChat: true,
    });
    expect(lines).toEqual(["PRIVMSG friend :hello"]);
  });

  it("hands an encrypted private chat the text as typed", () => {
    vi.mocked(routeOutgoingPM).mockReturnValue("sent");
    const { sendRaw } = send("hello", target({ userId: "friend" }), {
      inPrivateChat: true,
    });
    expect(sendRaw).not.toHaveBeenCalled();
    expect(routeOutgoingPM).toHaveBeenCalledWith(
      "s1",
      "friend",
      "hello",
      undefined,
    );
  });

  it("counts the name toward the bytes of a line", () => {
    const { lines } = send("a".repeat(371), mara);
    expect(lines.map(payload)).toEqual([`mara: ${"a".repeat(371)}`]);
    expect(byteLength(payload(lines[0]))).toBe(377);
  });

  it("sends the name ahead of a word that fills a line by itself", () => {
    const { lines } = send("a".repeat(372), mara);
    expect(lines.map(payload)).toEqual(["mara:", "a".repeat(372)]);
    for (const line of lines) expect(line.startsWith(REPLY_TO_MARA)).toBe(true);
  });

  it("names the person on the first part of a long message only", () => {
    const text = Array(120).fill("word").join(" ");
    const parts = send(text, mara).lines.map(payload);
    expect(parts).toHaveLength(2);
    expect(parts[0].startsWith("mara: word")).toBe(true);
    expect(parts[1].startsWith("mara")).toBe(false);
    for (const part of parts) expect(byteLength(part)).toBeLessThanOrEqual(377);
    expect(parts.join(" ")).toBe(`mara: ${text}`);
  });

  it("names the person on the first line of a batch", () => {
    const { lines } = send("one\ntwo", mara, {
      caps: ["draft/multiline", "batch"],
    });
    expect(lines).toHaveLength(4);
    const id =
      /^@\+reply=m1;\+draft\/reply=m1 BATCH \+(\S+) draft\/multiline #lobby$/.exec(
        lines[0],
      )?.[1];
    expect(id).toBeTruthy();
    expect(lines.slice(1)).toEqual([
      `@batch=${id} PRIVMSG #lobby :mara: one`,
      `@batch=${id} PRIVMSG #lobby :two`,
      `BATCH -${id}`,
    ]);
  });

  it("names the person once on the line that joins the lines", () => {
    expect(send("one\ntwo", mara).lines).toEqual([
      `${REPLY_TO_MARA}PRIVMSG #lobby :mara: one two`,
    ]);
  });

  it("names the person on the first of the lines sent one by one", () => {
    withSetting({ autoFallbackToSingleLine: false });
    expect(send("one\ntwo", mara).lines).toEqual([
      `${REPLY_TO_MARA}PRIVMSG #lobby :mara: one`,
      `${REPLY_TO_MARA}PRIVMSG #lobby :two`,
    ]);
  });

  it("gives the name the colour and formatting of the text", () => {
    const { lines } = send("thanks", mara, {
      color: "#FF0000",
      formatting: ["bold"],
    });
    expect(lines).toHaveLength(1);
    expect(lines[0]).toContain(" PRIVMSG #lobby :\x0304\x02mara: thanks");
  });

  it("leaves the name uncoloured ahead of a rainbow", () => {
    const { lines } = send("/rainbow hi", mara);
    expect(lines.map(payload)).toEqual([`mara: ${rainbowText("hi")}`]);
  });

  it("shows the name on the line that waits for its echo", () => {
    vi.useFakeTimers();
    const { lines } = send("thanks", mara, {
      caps: ["labeled-response", "echo-message", "batch"],
    });
    expect(useStore.getState().messages["s1-c1"]).toMatchObject([
      { content: "mara: thanks", status: "pending" },
    ]);
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatch(
      /^@\+reply=m1;\+draft\/reply=m1;label=\S+ PRIVMSG #lobby :mara: thanks$/,
    );
  });

  it("sends a name that starts with a slash as text", () => {
    const quit = target({ userId: "/quit", bridgedVia: "Bot", msgid: "m1" });
    expect(send("hello", quit).lines.map(payload)).toEqual(["/quit: hello"]);
  });

  it("adds no name on a reply to a bridged person who carries our own nick", () => {
    const ownName = target({ userId: "me", bridgedVia: "Bot", msgid: "m1" });
    expect(send("thanks", ownName).lines.map(payload)).toEqual(["thanks"]);
  });
});
