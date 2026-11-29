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
const modeRow = (setter: string, target: string, sec: number): Message => ({
  ...row("mode", setter, sec),
  content: `sets mode: +v ${target}`,
  modeChanges: [{ action: "+", mode: "v", arg: target, isStatus: true }],
});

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
const setCollapse = (collapseEvents: boolean) =>
  useStore.setState((state) => ({
    globalSettings: { ...state.globalSettings, collapseEvents },
  }));
const setRows = (rows: Message[], key = KEY) =>
  useStore.setState((state) => ({
    messages: { ...state.messages, [key]: rows },
  }));

const runRows = (c: HTMLElement) =>
  [...c.querySelectorAll("[data-event-run]")] as HTMLButtonElement[];
const singleQuits = (c: HTMLElement) =>
  c.querySelectorAll('[title="Quit the server"]');

describe("ChannelMessageList status runs", () => {
  beforeEach(() => {
    useStore.setState({ messages: {} });
    setServer();
    setCollapse(true);
  });

  it("shows three live quits as one line", () => {
    setRows([row("message", "a", -10), ...quits(3)]);
    const { container } = render(<ChannelMessageList {...props} />);
    const runs = runRows(container);
    expect(runs).toHaveLength(1);
    expect(runs[0].textContent).toContain("u0, u1, and u2 quit");
    expect(singleQuits(container)).toHaveLength(0);
  });

  it("leaves two quits as single rows", () => {
    setRows([row("message", "a", -10), ...quits(2)]);
    const { container } = render(<ChannelMessageList {...props} />);
    expect(runRows(container)).toHaveLength(0);
    expect(singleQuits(container)).toHaveLength(2);
  });

  it("names a mode change by a service in the line", () => {
    setRows([
      row("message", "a", -10),
      ...quits(2),
      modeRow("ChanServ", "bob", 5),
    ]);
    const { container } = render(<ChannelMessageList {...props} />);
    expect(runRows(container)[0].textContent).toContain(
      "u0 and u1 quit · ChanServ gave +v to bob",
    );
  });

  it("expands to the single rows and collapses again", () => {
    setRows([row("message", "a", -10), ...quits(12)]);
    const { container } = render(<ChannelMessageList {...props} />);
    fireEvent.click(runRows(container)[0]);
    expect(singleQuits(container)).toHaveLength(12);
    const button = runRows(container)[0];
    expect(button.getAttribute("aria-expanded")).toBe("true");
    expect(
      button.compareDocumentPosition(singleQuits(container)[0]) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    fireEvent.click(button);
    expect(singleQuits(container)).toHaveLength(0);
    expect(runRows(container)[0].getAttribute("aria-expanded")).toBe("false");
  });

  it("grows in place, collapsed or expanded", () => {
    const rows = [row("message", "a", -10), ...quits(3)];
    setRows(rows);
    const { container } = render(<ChannelMessageList {...props} />);
    act(() => setRows([...rows, row("quit", "u3", 3)]));
    expect(runRows(container)).toHaveLength(1);
    expect(runRows(container)[0].textContent).toContain(
      "u0, u1, and 2 others quit",
    );
    fireEvent.click(runRows(container)[0]);
    act(() => setRows([...rows, row("quit", "u3", 3), row("quit", "u4", 4)]));
    expect(runRows(container)).toHaveLength(1);
    expect(runRows(container)[0].getAttribute("aria-expanded")).toBe("true");
    expect(singleQuits(container)).toHaveLength(5);
  });

  it("keeps a run expanded when an older page chains onto its head", () => {
    const rows = quits(12, 10);
    setRows(rows);
    const { container } = render(<ChannelMessageList {...props} />);
    expect(singleQuits(container)).toHaveLength(1);
    fireEvent.click(runRows(container)[0]);
    act(() => setRows([row("message", "a", 0), ...quits(3, 7, "o"), ...rows]));
    expect(runRows(container)).toHaveLength(1);
    expect(runRows(container)[0].textContent).toContain(
      "o0, o1, and 13 others quit",
    );
    expect(runRows(container)[0].getAttribute("aria-expanded")).toBe("true");
    expect(singleQuits(container)).toHaveLength(15);
  });

  it("keeps the expanded button, and its focus, when an older page chains onto its head", () => {
    const rows = quits(12, 10);
    setRows(rows);
    const { container } = render(<ChannelMessageList {...props} />);
    runRows(container)[0].focus();
    fireEvent.click(runRows(container)[0]);
    const button = runRows(container)[0];
    expect(document.activeElement).toBe(button);
    act(() => setRows([row("message", "a", 0), ...quits(3, 7, "o"), ...rows]));
    expect(runRows(container)[0]).toBe(button);
    expect(button.isConnected).toBe(true);
    expect(document.activeElement).toBe(button);
    fireEvent.click(button);
    expect(document.activeElement).toBe(runRows(container)[0]);
    expect(runRows(container)[0].getAttribute("aria-expanded")).toBe("false");
  });

  it("counts the rows above the window", () => {
    setRows([row("message", "a", -10), ...quits(150)]);
    const { container } = render(<ChannelMessageList {...props} />);
    expect(runRows(container)).toHaveLength(1);
    expect(runRows(container)[0].textContent).toContain(
      "u0, u1, and 148 others quit",
    );
  });

  it("shows every row single when collapsing is switched off", () => {
    setCollapse(false);
    setRows([row("message", "a", -10), ...quits(12)]);
    const { container } = render(<ChannelMessageList {...props} />);
    expect(runRows(container)).toHaveLength(0);
    expect(singleQuits(container)).toHaveLength(12);
  });

  it("folds again when collapsing is switched back on", () => {
    setCollapse(false);
    setRows([row("message", "a", -10), ...quits(4)]);
    const { container } = render(<ChannelMessageList {...props} />);
    expect(runRows(container)).toHaveLength(0);
    act(() => setCollapse(true));
    expect(runRows(container)).toHaveLength(1);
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
    expect(runRows(container)).toHaveLength(0);
    expect(singleQuits(container)).toHaveLength(12);
  });

  it.each([
    [
      "our own part",
      { ...row("part", "tester", 10), isOwnEvent: true },
      '[title="Left the channel"]',
      [],
    ],
    [
      "a private-chat partner's quit",
      row("quit", "alice", 10),
      '[title="Quit the server"]',
      [alice],
    ],
  ] as const)("keeps %s single between two runs", (_, kept, selector, pcs) => {
    setServer([...pcs]);
    setRows([
      row("message", "a", -10),
      ...quits(3),
      kept,
      ...quits(3, 11, "v"),
    ]);
    const { container } = render(<ChannelMessageList {...props} />);
    const runs = runRows(container);
    expect(runs).toHaveLength(2);
    const single = container.querySelectorAll(selector);
    expect(single).toHaveLength(1);
    expect(
      runs[0].compareDocumentPosition(single[0]) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(
      runs[1].compareDocumentPosition(single[0]) &
        Node.DOCUMENT_POSITION_PRECEDING,
    ).toBeTruthy();
  });
});
