import { act, fireEvent, render } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ChannelMessageList } from "../../../src/components/layout/ChannelMessageList";
import useStore from "../../../src/store";
import type { Message, PrivateChat, Server } from "../../../src/types";

vi.mock("../../../src/lib/ircClient", () => ({
  default: {
    sendRaw: vi.fn(),
    requestChathistoryBefore: vi.fn(() => true),
    isChannel: (_serverId: string, name?: string) =>
      !!name && "#&+!^$".includes(name[0]),
    on: vi.fn(),
    getCurrentUser: vi.fn(() => ({ id: "u1", username: "tester" })),
    getNick: vi.fn(() => "tester"),
    version: "1.0.0",
  },
}));

vi.mock("@tauri-apps/plugin-os", () => ({
  platform: vi.fn().mockResolvedValue("linux"),
}));

const KEY = "s1-c1";
const props = {
  channelKey: KEY,
  serverId: "s1",
  channelId: "c1" as string | null,
  privateChatId: null as string | null,
  isActive: true,
  isMemberListVisible: false,
  onReply: vi.fn(),
  onUsernameContextMenu: vi.fn(),
  onIrcLinkClick: vi.fn(),
  onReactClick: vi.fn(),
  onReactionUnreact: vi.fn(),
  onOpenReactionModal: vi.fn(),
  onDirectReaction: vi.fn(),
  onRedactMessage: vi.fn(),
  onOpenProfile: vi.fn(),
  joinChannel: vi.fn(),
};

const at = (sec: number) => new Date(2026, 0, 10, 12, 0, 0, sec * 1000);
const row = (
  type: Message["type"],
  nick: string,
  sec: number,
  channelId = "c1",
): Message => ({
  id: `${nick}-${type}-${sec}`,
  type,
  content: type === "message" ? `line at ${sec}` : "",
  timestamp: at(sec),
  userId: nick,
  channelId,
  serverId: "s1",
  reactions: [],
  replyMessage: null,
  mentioned: [],
});
const quits = (n: number, from = 0, prefix = "u") =>
  Array.from({ length: n }, (_, i) => row("quit", `${prefix}${i}`, from + i));

const alice: PrivateChat = {
  id: "pm1",
  username: "alice",
  serverId: "s1",
  unreadCount: 0,
  isMentioned: false,
};
const setServer = (privateChats: PrivateChat[] = []) =>
  useStore.setState({
    servers: [
      {
        id: "s1",
        name: "Pebble",
        host: "irc.pebble.example",
        port: 6697,
        isConnected: true,
        users: [],
        channels: [
          {
            id: "c1",
            name: "#flood",
            users: [],
            isRead: true,
            unreadCount: 0,
            isMentioned: false,
            messages: [],
          },
        ],
        privateChats,
        capabilities: [],
      } as unknown as Server,
    ],
  });
const setRows = (rows: Message[], key = KEY) =>
  useStore.setState((state) => ({
    messages: { ...state.messages, [key]: rows },
  }));

const floodRows = (c: HTMLElement) =>
  [...c.querySelectorAll("[data-event-flood]")] as HTMLButtonElement[];
const singleQuits = (c: HTMLElement) =>
  c.querySelectorAll('[title="Quit the server"]');

describe("ChannelMessageList floods", () => {
  beforeEach(() => {
    useStore.setState({ messages: {} });
    setServer();
  });

  it("shows twelve live quits as one row", () => {
    setRows([
      row("message", "a", -30),
      row("message", "b", -20),
      row("message", "c", -10),
      ...quits(12),
    ]);
    const { container } = render(<ChannelMessageList {...props} />);
    const floods = floodRows(container);
    expect(floods).toHaveLength(1);
    expect(floods[0].textContent).toContain("12 quit");
    expect(singleQuits(container)).toHaveLength(0);
  });

  it("expands to the single rows and collapses again", () => {
    setRows([row("message", "a", -10), ...quits(12)]);
    const { container } = render(<ChannelMessageList {...props} />);
    fireEvent.click(floodRows(container)[0]);
    expect(singleQuits(container)).toHaveLength(12);
    const button = floodRows(container)[0];
    expect(button.getAttribute("aria-expanded")).toBe("true");
    expect(
      button.compareDocumentPosition(singleQuits(container)[0]) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    fireEvent.click(button);
    expect(singleQuits(container)).toHaveLength(0);
  });

  it("grows in place, collapsed or expanded", () => {
    const rows = [row("message", "a", -10), ...quits(12)];
    setRows(rows);
    const { container } = render(<ChannelMessageList {...props} />);
    act(() => setRows([...rows, row("quit", "u12", 12)]));
    expect(floodRows(container)).toHaveLength(1);
    expect(floodRows(container)[0].textContent).toContain("13 quit");
    fireEvent.click(floodRows(container)[0]);
    act(() =>
      setRows([...rows, row("quit", "u12", 12), row("quit", "u13", 13)]),
    );
    expect(floodRows(container)).toHaveLength(1);
    expect(floodRows(container)[0].getAttribute("aria-expanded")).toBe("true");
    expect(singleQuits(container)).toHaveLength(14);
  });

  it("keeps a flood expanded when an older page chains onto its head", () => {
    const rows = quits(12, 10);
    setRows(rows);
    const { container } = render(<ChannelMessageList {...props} />);
    expect(singleQuits(container)).toHaveLength(1);
    expect(floodRows(container)[0].textContent).toContain("11 quit");
    fireEvent.click(floodRows(container)[0]);
    act(() => setRows([row("message", "a", 0), ...quits(3, 7, "o"), ...rows]));
    expect(floodRows(container)).toHaveLength(1);
    expect(floodRows(container)[0].textContent).toContain("15 quit");
    expect(floodRows(container)[0].getAttribute("aria-expanded")).toBe("true");
    expect(singleQuits(container)).toHaveLength(15);
  });

  it("keeps the expanded button, and its focus, when an older page chains onto its head", () => {
    const rows = quits(12, 10);
    setRows(rows);
    const { container } = render(<ChannelMessageList {...props} />);
    floodRows(container)[0].focus();
    fireEvent.click(floodRows(container)[0]);
    const button = floodRows(container)[0];
    expect(document.activeElement).toBe(button);
    act(() => setRows([row("message", "a", 0), ...quits(3, 7, "o"), ...rows]));
    expect(floodRows(container)[0]).toBe(button);
    expect(button.isConnected).toBe(true);
    expect(document.activeElement).toBe(button);
    fireEvent.click(button);
    expect(document.activeElement).toBe(floodRows(container)[0]);
    expect(floodRows(container)[0].getAttribute("aria-expanded")).toBe("false");
  });

  it("counts the rows above the window", () => {
    setRows([row("message", "a", -10), ...quits(150)]);
    const { container } = render(<ChannelMessageList {...props} />);
    expect(floodRows(container)).toHaveLength(1);
    expect(floodRows(container)[0].textContent).toContain("150 quit");
  });

  it("folds nothing in a private chat", () => {
    const pmKey = "s1::pm:pm1";
    setServer([alice]);
    setRows(
      quits(12, 0).map((m) => ({ ...m, channelId: "pm1" })),
      pmKey,
    );
    const { container } = render(
      <ChannelMessageList
        {...props}
        channelKey={pmKey}
        channelId={null}
        privateChatId="pm1"
      />,
    );
    expect(floodRows(container)).toHaveLength(0);
    expect(singleQuits(container)).toHaveLength(12);
  });

  it.each([
    [
      "our own part",
      row("part", "tester", 10),
      '[title="Left the channel"]',
      [],
    ],
    [
      "a private-chat partner's quit",
      row("quit", "alice", 10),
      '[title="Quit the server"]',
      [alice],
    ],
  ] as const)(
    "keeps %s single between two floods",
    (_, kept, selector, pcs) => {
      setServer([...pcs]);
      setRows([
        row("message", "a", -10),
        ...quits(10),
        kept,
        ...quits(10, 11, "v"),
      ]);
      const { container } = render(<ChannelMessageList {...props} />);
      const floods = floodRows(container);
      expect(floods).toHaveLength(2);
      const single = container.querySelectorAll(selector);
      expect(single).toHaveLength(1);
      expect(
        floods[0].compareDocumentPosition(single[0]) &
          Node.DOCUMENT_POSITION_FOLLOWING,
      ).toBeTruthy();
      expect(
        floods[1].compareDocumentPosition(single[0]) &
          Node.DOCUMENT_POSITION_PRECEDING,
      ).toBeTruthy();
    },
  );
});
