import { act, fireEvent, render, screen } from "@testing-library/react";
import { createRef } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  ChannelMessageList,
  type ChannelMessageListHandle,
  DEFAULT_VISIBLE_MESSAGE_COUNT,
} from "../../../src/components/layout/ChannelMessageList";
import ircClient from "../../../src/lib/ircClient";
import useStore from "../../../src/store";
import { loadNewerMessages } from "../../../src/store/handlers/history";
import type { PrivateChat, Server } from "../../../src/types";

vi.mock("../../../src/lib/ircClient", () => ({
  default: {
    sendRaw: vi.fn(),
    requestChathistoryBefore: vi.fn(() => true),
    chathistoryPageSize: () => 50,
    isChannel: (_serverId: string, name?: string) =>
      !!name && "#&+!^$".includes(name[0]),
    on: vi.fn(),
    getCurrentUser: vi.fn(() => ({ id: "u1", username: "tester" })),
    getNick: vi.fn(() => "tester"),
    version: "1.0.0",
  },
}));

vi.mock("../../../src/store/handlers/history", async (importOriginal) => {
  const actual =
    await importOriginal<
      typeof import("../../../src/store/handlers/history")
    >();
  return { ...actual, loadNewerMessages: vi.fn(actual.loadNewerMessages) };
});

vi.mock("@tauri-apps/plugin-os", () => ({
  platform: vi.fn().mockResolvedValue("linux"),
}));

// PM props shared by the scroll and pagination regressions.
const defaultProps = {
  channelKey: "s1::pm:pm1",
  serverId: "s1",
  channelId: null as null,
  privateChatId: "pm1",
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

const makeMsg = (
  id: string,
  overrides?: Partial<import("../../../src/types").Message>,
): import("../../../src/types").Message => ({
  id,
  msgid: id,
  type: "message",
  content: `Content of ${id}`,
  timestamp: new Date("2024-01-01T12:00:00Z"),
  userId: "alice",
  channelId: "pm1",
  serverId: "s1",
  reactions: [],
  replyMessage: null,
  mentioned: [],
  ...overrides,
});

describe("private chat history pagination", () => {
  const makeServer = (overrides: Partial<Server> = {}): Server => ({
    id: "s1",
    name: "Pebble",
    host: "irc.pebble.example",
    port: 6697,
    isConnected: true,
    users: [],
    channels: [],
    privateChats: [
      {
        id: "pm1",
        username: "kestrel",
        serverId: "s1",
        unreadCount: 0,
        isMentioned: false,
      },
    ],
    capabilities: ["draft/chathistory"],
    ...overrides,
  });

  beforeEach(() => {
    vi.mocked(ircClient.requestChathistoryBefore).mockReset();
    useStore.setState({
      servers: [makeServer()],
      messages: { [defaultProps.channelKey]: [makeMsg("recent")] },
    });
  });

  it("shows one date separator when the first message of a day is an action", () => {
    const today = new Date(2026, 9, 10, 11, 16);
    useStore.setState({
      messages: {
        [defaultProps.channelKey]: [
          makeMsg("yesterday", { timestamp: new Date(2026, 9, 9, 21, 38) }),
          makeMsg("action", {
            timestamp: today,
            content: "\u0001ACTION waves\u0001",
          }),
        ],
      },
    });
    render(<ChannelMessageList {...defaultProps} />);
    expect(screen.getAllByText("October 10, 2026")).toHaveLength(1);
  });

  it.each([
    { capabilities: [] },
    { isConnected: false },
    { isBouncerControl: true },
    {
      privateChats: [
        {
          id: "pm1",
          username: "kestrel",
          serverId: "s1",
          unreadCount: 0,
          isMentioned: false,
          hasMoreHistory: false,
        },
      ],
    },
  ])("does not offer a server request when unavailable: %j", (overrides) => {
    useStore.setState({ servers: [makeServer(overrides)] });
    render(<ChannelMessageList {...defaultProps} />);
    expect(
      screen.queryByRole("button", { name: "Load older messages" }),
    ).toBeNull();
  });

  it("asks for an older page once for an empty chat, not on every render", () => {
    // No oldest message means the "page arrived" compare is on null; an
    // undefined-vs-null mismatch used to restart the request on each render.
    useStore.setState((state) => ({
      globalSettings: { ...state.globalSettings, keepHistory: false },
      servers: [
        makeServer({
          privateChats: [
            {
              id: "pm1",
              username: "kestrel",
              serverId: "s1",
              unreadCount: 0,
              isMentioned: false,
              hasMoreHistory: true,
            },
          ],
        }),
      ],
      messages: { [defaultProps.channelKey]: [] },
    }));
    const { container } = render(<ChannelMessageList {...defaultProps} />);
    const area = container.querySelector(".obby-chat-area");
    // jsdom lays nothing out; the loader skips a container with no height.
    if (area) {
      Object.defineProperty(area, "clientHeight", { value: 600 });
      Object.defineProperty(area, "scrollHeight", { value: 300 });
    }
    for (let i = 0; i < 5; i++) {
      // A store update with the chat still empty, as any live traffic causes.
      act(() => {
        useStore.setState({ messages: { [defaultProps.channelKey]: [] } });
      });
      act(() => {
        if (area) fireEvent.scroll(area);
      });
    }
    expect(
      vi.mocked(ircClient.requestChathistoryBefore).mock.calls.length,
    ).toBeLessThanOrEqual(1);
  });

  it("keeps the reading position when older PM messages are prepended", () => {
    useStore.setState({
      messages: {
        [defaultProps.channelKey]: Array.from({ length: 20 }, (_, i) =>
          makeMsg(`m-${i}`),
        ),
      },
    });
    const { container } = render(
      <ChannelMessageList
        {...defaultProps}
        initialScrollState={{ scrollTop: 80, visibleCount: 100 }}
      />,
    );
    const scroller = container.querySelector(".overflow-y-auto") as HTMLElement;
    Object.defineProperty(scroller, "clientHeight", {
      configurable: true,
      value: 100,
    });
    Object.defineProperty(scroller, "scrollHeight", {
      configurable: true,
      get: () => scroller.querySelectorAll("[data-message-id]").length * 20,
    });
    // Seed the measured height, then move away from the bottom.
    act(() =>
      useStore.setState({
        messages: {
          [defaultProps.channelKey]: [
            ...useStore.getState().messages[defaultProps.channelKey],
          ],
        },
      }),
    );
    scroller.scrollTop = 80;
    fireEvent.scroll(scroller);
    act(() =>
      useStore.setState({
        messages: {
          [defaultProps.channelKey]: [
            makeMsg("older"),
            ...useStore.getState().messages[defaultProps.channelKey],
          ],
        },
      }),
    );
    expect(scroller.scrollTop).toBe(100);
  });
});

describe("an older page at the message cap", () => {
  const ROW = 20;
  const restore: (() => void)[] = [];

  afterEach(() => {
    for (const undo of restore.splice(0)) undo();
  });

  // Rows sit one under another from the top of the list and move with its scroll position, as a browser lays them out.
  const layOutRows = (list: HTMLElement) => {
    const original = HTMLElement.prototype.getBoundingClientRect;
    HTMLElement.prototype.getBoundingClientRect = function (this: HTMLElement) {
      if (this === list) return new DOMRect(0, 0, 800, 300);
      if (!this.hasAttribute("data-message-id")) return original.call(this);
      const rows = [...list.querySelectorAll("[data-message-id]")];
      return new DOMRect(
        0,
        rows.indexOf(this) * ROW - list.scrollTop,
        800,
        ROW,
      );
    };
    restore.push(() => {
      HTMLElement.prototype.getBoundingClientRect = original;
    });
  };

  it.each([
    ["as many rows below as it adds above", 2],
    ["fewer rows below than it adds above", 3],
  ])("keeps the row being read in place when the page drops %s", (_, added) => {
    const rows = Array.from({ length: 60 }, (_, i) => makeMsg(`m-${i}`));
    useStore.setState({ messages: { [defaultProps.channelKey]: rows } });
    const { container } = render(
      <ChannelMessageList
        {...defaultProps}
        initialScrollState={{ scrollTop: 400, visibleCount: 100 }}
      />,
    );
    const list = container.querySelector(".obby-chat-area") as HTMLElement;
    Object.defineProperty(list, "clientHeight", {
      configurable: true,
      value: 300,
    });
    Object.defineProperty(list, "scrollHeight", {
      configurable: true,
      get: () => list.querySelectorAll("[data-message-id]").length * ROW,
    });
    layOutRows(list);
    // Seed the measured height, then read from the middle of the list.
    act(() =>
      useStore.setState({
        messages: { [defaultProps.channelKey]: [...rows] },
      }),
    );
    list.scrollTop = 400;
    fireEvent.scroll(list);
    expect(list.querySelector('[data-message-id="m-20"]')).not.toBeNull();

    act(() =>
      useStore.setState({
        messages: {
          [defaultProps.channelKey]: [
            ...Array.from({ length: added }, (_, i) => makeMsg(`older-${i}`)),
            ...rows.slice(0, -2),
          ],
        },
      }),
    );

    expect(list.scrollTop).toBe(400 + added * ROW);
  });

  it.each([
    ["drops as many rows below", 2, 2],
    ["drops fewer rows below", 3, 2],
    ["drops no rows", 3, 0],
  ])(
    "keeps a jump on its row when an older page landing during the scroll toward it %s",
    (_, added, dropped) => {
      const rows = Array.from({ length: 60 }, (_, i) => makeMsg(`m-${i}`));
      useStore.setState({ messages: { [defaultProps.channelKey]: rows } });
      const { container } = render(
        <ChannelMessageList
          {...defaultProps}
          initialScrollState={{ scrollTop: 800, visibleCount: 100 }}
        />,
      );
      const list = container.querySelector(".obby-chat-area") as HTMLElement;
      Object.defineProperty(list, "clientHeight", {
        configurable: true,
        value: 300,
      });
      Object.defineProperty(list, "scrollHeight", {
        configurable: true,
        get: () => list.querySelectorAll("[data-message-id]").length * ROW,
      });
      layOutRows(list);
      const offset = Object.getOwnPropertyDescriptor(
        HTMLElement.prototype,
        "offsetTop",
      );
      // The jump measures where its row sits from the row's offset in the list.
      Object.defineProperty(HTMLElement.prototype, "offsetTop", {
        configurable: true,
        get(this: HTMLElement) {
          if (!this.hasAttribute("data-message-id")) return 0;
          return (
            [...list.querySelectorAll("[data-message-id]")].indexOf(this) * ROW
          );
        },
      });
      restore.push(() => {
        if (offset)
          Object.defineProperty(HTMLElement.prototype, "offsetTop", offset);
      });
      // A smooth scroll moves the list over the next frames, an instant one at once.
      list.scrollTo = ((options: ScrollToOptions) => {
        if (options.behavior !== "smooth") list.scrollTop = options.top ?? 0;
      }) as typeof list.scrollTo;
      act(() =>
        useStore.setState({
          messages: { [defaultProps.channelKey]: [...rows] },
        }),
      );
      list.scrollTop = 800;
      fireEvent.scroll(list);

      act(() => useStore.getState().revealMessage("m-10"));
      // The smooth scroll toward the row is still on its way.
      list.scrollTop = 500;
      fireEvent.scroll(list);

      act(() =>
        useStore.setState({
          messages: {
            [defaultProps.channelKey]: [
              ...Array.from({ length: added }, (_, i) => makeMsg(`older-${i}`)),
              ...rows.slice(0, rows.length - dropped),
            ],
          },
        }),
      );

      // The row, below the rows added above it, is centred in the 300px list (jsdom gives it no height).
      expect(list.scrollTop).toBe((10 + added) * ROW - 150);
    },
  );
});

describe("an older page the server refuses", () => {
  const RETRY_WAIT_MS = 5_000;
  const requests = () =>
    vi.mocked(ircClient.requestChathistoryBefore).mock.calls.length;
  const updateChat = (update: Partial<PrivateChat>) =>
    act(() => {
      useStore.setState((state) => ({
        servers: state.servers.map((server) => ({
          ...server,
          privateChats: server.privateChats?.map((pc) => ({
            ...pc,
            ...update,
          })),
        })),
      }));
    });
  const liveTraffic = () =>
    act(() => {
      useStore.setState((state) => ({ ui: { ...state.ui } }));
    });
  const topPlaceholder = (area: Element) =>
    area.querySelector("[data-message-id]")?.parentElement?.firstElementChild;
  const isPlaceholderPulsing = (area: Element) => {
    const placeholder = topPlaceholder(area);
    expect(placeholder?.getAttribute("aria-hidden")).toBe("true");
    const shapes = [...(placeholder?.querySelectorAll("span:empty") ?? [])];
    expect(shapes.length).toBeGreaterThan(0);
    return shapes.some((shape) => shape.classList.contains("animate-pulse"));
  };
  const addMessage = (id: string, place: "above" | "below") =>
    act(() => {
      useStore.setState((state) => {
        const shown = state.messages[defaultProps.channelKey];
        return {
          messages: {
            ...state.messages,
            [defaultProps.channelKey]:
              place === "above"
                ? [makeMsg(id), ...shown]
                : [...shown, makeMsg(id)],
          },
        };
      });
    });

  const scrollToTopOfChat = () => {
    const { container } = render(<ChannelMessageList {...defaultProps} />);
    const area = container.querySelector(".obby-chat-area") as HTMLElement;
    // jsdom lays nothing out; the loader skips a container with no height.
    Object.defineProperty(area, "clientHeight", { value: 600 });
    Object.defineProperty(area, "scrollHeight", { value: 300 });
    act(() => {
      fireEvent.scroll(area);
    });
    expect(requests()).toBe(1);
    updateChat({ isLoadingHistory: true });
    return area;
  };

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.mocked(ircClient.requestChathistoryBefore).mockReset();
    vi.mocked(ircClient.requestChathistoryBefore).mockReturnValue(true);
    useStore.setState((state) => ({
      globalSettings: { ...state.globalSettings, keepHistory: false },
      servers: [
        {
          id: "s1",
          name: "Pebble",
          host: "irc.pebble.example",
          port: 6697,
          isConnected: true,
          isRegistered: true,
          users: [],
          channels: [],
          privateChats: [
            {
              id: "pm1",
              username: "kestrel",
              serverId: "s1",
              unreadCount: 0,
              isMentioned: false,
              hasMoreHistory: true,
            },
          ],
          capabilities: ["draft/chathistory"],
        },
      ],
      messages: { [defaultProps.channelKey]: [makeMsg("recent")] },
    }));
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("asks again when the reader scrolls after the wait, and never on its own", () => {
    const area = scrollToTopOfChat();
    updateChat({ isLoadingHistory: false, historyRefusedAt: Date.now() });

    for (let i = 0; i < 3; i++) liveTraffic();
    expect(requests()).toBe(1);
    act(() => {
      fireEvent.scroll(area);
    });
    expect(requests()).toBe(1);

    vi.advanceTimersByTime(RETRY_WAIT_MS);
    for (let i = 0; i < 3; i++) liveTraffic();
    expect(requests()).toBe(1);
    act(() => {
      fireEvent.scroll(area);
    });
    expect(requests()).toBe(2);
  });

  it("after a refused page, nothing is sent without a reader scroll", () => {
    scrollToTopOfChat();
    updateChat({ isLoadingHistory: false, historyRefusedAt: Date.now() });

    vi.advanceTimersByTime(RETRY_WAIT_MS * 2);
    act(() => {
      useStore.setState((state) => ({
        messages: {
          ...state.messages,
          [defaultProps.channelKey]: [
            ...state.messages[defaultProps.channelKey],
            makeMsg("said-while-waiting"),
          ],
        },
      }));
    });
    updateChat({ isLoadingHistory: true });
    updateChat({ isLoadingHistory: false });

    expect(requests()).toBe(1);
  });

  it("asks again when the reader turns the wheel in a chat too short to scroll", () => {
    const area = scrollToTopOfChat();
    updateChat({ isLoadingHistory: false, historyRefusedAt: Date.now() });

    vi.advanceTimersByTime(RETRY_WAIT_MS);
    act(() => {
      fireEvent.wheel(area, { deltaY: -100 });
    });
    expect(requests()).toBe(2);
  });

  it("waits again when the server refuses the second request too", () => {
    const area = scrollToTopOfChat();
    updateChat({ isLoadingHistory: false, historyRefusedAt: Date.now() });
    vi.advanceTimersByTime(RETRY_WAIT_MS);
    act(() => {
      fireEvent.scroll(area);
    });
    expect(requests()).toBe(2);
    updateChat({ isLoadingHistory: true });
    updateChat({ isLoadingHistory: false, historyRefusedAt: Date.now() });

    act(() => {
      fireEvent.scroll(area);
    });
    expect(requests()).toBe(2);
    vi.advanceTimersByTime(RETRY_WAIT_MS);
    act(() => {
      fireEvent.scroll(area);
    });
    expect(requests()).toBe(3);
  });

  it("stops asking once the page asked for again comes back empty", () => {
    const area = scrollToTopOfChat();
    updateChat({ isLoadingHistory: false, historyRefusedAt: Date.now() });
    vi.advanceTimersByTime(RETRY_WAIT_MS);
    act(() => {
      fireEvent.scroll(area);
    });
    expect(requests()).toBe(2);
    updateChat({ isLoadingHistory: true });
    updateChat({ isLoadingHistory: false });

    vi.advanceTimersByTime(RETRY_WAIT_MS);
    act(() => {
      fireEvent.scroll(area);
    });
    expect(requests()).toBe(2);
  });

  it("keeps the placeholder above the messages while the page can be asked for again", () => {
    const area = scrollToTopOfChat();
    updateChat({ isLoadingHistory: false, historyRefusedAt: Date.now() });

    expect(topPlaceholder(area)?.getAttribute("aria-hidden")).toBe("true");
  });

  it("pulses the placeholder while the older page is on its way", () => {
    const area = scrollToTopOfChat();

    expect(isPlaceholderPulsing(area)).toBe(true);
  });

  it("keeps the placeholder still once the server has refused the page", () => {
    const area = scrollToTopOfChat();
    updateChat({ isLoadingHistory: false, historyRefusedAt: Date.now() });

    expect(isPlaceholderPulsing(area)).toBe(false);
    liveTraffic();
    addMessage("said-after-the-refusal", "below");
    expect(isPlaceholderPulsing(area)).toBe(false);
  });

  it("keeps the placeholder still when the refusal lands after the loading state ends", () => {
    const area = scrollToTopOfChat();
    updateChat({ isLoadingHistory: false });
    updateChat({ historyRefusedAt: Date.now() });

    expect(isPlaceholderPulsing(area)).toBe(false);
  });

  it("pulses the placeholder again while the refused page is asked for again", () => {
    const area = scrollToTopOfChat();
    updateChat({ isLoadingHistory: false, historyRefusedAt: Date.now() });
    vi.advanceTimersByTime(RETRY_WAIT_MS);
    act(() => {
      fireEvent.scroll(area);
    });
    expect(requests()).toBe(2);

    expect(isPlaceholderPulsing(area)).toBe(true);
    updateChat({ isLoadingHistory: true });
    expect(isPlaceholderPulsing(area)).toBe(true);
    updateChat({ isLoadingHistory: false, historyRefusedAt: Date.now() });
    expect(isPlaceholderPulsing(area)).toBe(false);
  });

  it("pulses the placeholder again once older messages land above the refused page", () => {
    const area = scrollToTopOfChat();
    updateChat({ isLoadingHistory: false, historyRefusedAt: Date.now() });
    expect(isPlaceholderPulsing(area)).toBe(false);

    addMessage("older", "above");
    expect(topPlaceholder(area)?.getAttribute("aria-hidden")).toBe("true");
    expect(isPlaceholderPulsing(area)).toBe(true);
  });

  it("removes the placeholder when the refusal ends the offer", () => {
    const area = scrollToTopOfChat();
    updateChat({ isLoadingHistory: false, hasMoreHistory: false });

    expect(topPlaceholder(area)?.getAttribute("aria-hidden")).not.toBe("true");
    vi.advanceTimersByTime(RETRY_WAIT_MS);
    act(() => {
      fireEvent.scroll(area);
    });
    expect(requests()).toBe(1);
  });

  it("asks once for a page that came back empty, however often the reader scrolls", () => {
    const area = scrollToTopOfChat();
    updateChat({ isLoadingHistory: false });

    vi.advanceTimersByTime(RETRY_WAIT_MS);
    act(() => {
      fireEvent.scroll(area);
    });
    expect(requests()).toBe(1);
  });

  it("asks again for a page that came back empty once the chat offers older history anew", () => {
    const area = scrollToTopOfChat();
    updateChat({ isLoadingHistory: false, hasMoreHistory: false });
    updateChat({ hasMoreHistory: true });

    act(() => {
      fireEvent.scroll(area);
    });
    expect(requests()).toBe(2);
  });

  it("asks again for a page that came back empty after a reconnect", () => {
    const area = scrollToTopOfChat();
    updateChat({ isLoadingHistory: false });
    const connect = (isConnected: boolean) =>
      act(() => {
        useStore.setState((state) => ({
          servers: state.servers.map((server) => ({ ...server, isConnected })),
        }));
      });
    connect(false);
    connect(true);

    act(() => {
      fireEvent.scroll(area);
    });
    expect(requests()).toBe(2);
  });
});

describe("ChannelMessageList scroll state", () => {
  beforeEach(() => {
    useStore.setState({ messages: {}, servers: [] });
  });

  it("restores saved position when initialScrollState is provided", () => {
    const ref = createRef<ChannelMessageListHandle>();
    render(
      <ChannelMessageList
        {...defaultProps}
        ref={ref}
        initialScrollState={{ scrollTop: 350, visibleCount: 60 }}
      />,
    );

    const state = ref.current?.getScrollState();
    expect(state?.scrollTop).toBe(350);
    expect(state?.isAtBottom).toBe(false);
    expect(state?.visibleCount).toBe(60);
  });

  it("keeps the saved number of rows when a list is mounted again on a saved position", () => {
    useStore.setState({
      messages: {
        [defaultProps.channelKey]: Array.from({ length: 300 }, (_, i) =>
          makeMsg(`m-${i}`),
        ),
      },
    });
    const ref = createRef<ChannelMessageListHandle>();
    const { container } = render(
      <ChannelMessageList
        {...defaultProps}
        ref={ref}
        initialScrollState={{ scrollTop: 900, visibleCount: 250 }}
      />,
    );

    expect(ref.current?.getScrollState().visibleCount).toBe(250);
    expect(container.querySelectorAll("[data-message-id]")).toHaveLength(250);
  });

  it("marks at-bottom when initialScrollState is null (user was at bottom when they left)", () => {
    const ref = createRef<ChannelMessageListHandle>();
    render(
      <ChannelMessageList
        {...defaultProps}
        ref={ref}
        initialScrollState={null}
      />,
    );

    const state = ref.current?.getScrollState();
    expect(state?.isAtBottom).toBe(true);
  });

  it("marks at-bottom and uses default window size when initialScrollState is absent (first visit)", () => {
    const ref = createRef<ChannelMessageListHandle>();
    render(<ChannelMessageList {...defaultProps} ref={ref} />);

    const state = ref.current?.getScrollState();
    expect(state?.isAtBottom).toBe(true);
    expect(state?.visibleCount).toBe(DEFAULT_VISIBLE_MESSAGE_COUNT);
  });
});

describe("ChannelMessageList resized by the keyboard", () => {
  it("stays at the bottom when the list shrinks and grows back", () => {
    const observed: { callback: ResizeObserverCallback; target?: Element }[] =
      [];
    vi.stubGlobal(
      "ResizeObserver",
      class {
        entry: { callback: ResizeObserverCallback; target?: Element };
        constructor(callback: ResizeObserverCallback) {
          this.entry = { callback };
          observed.push(this.entry);
        }
        observe(target: Element) {
          this.entry.target = target;
        }
        disconnect() {}
      },
    );
    useStore.setState({
      messages: { [defaultProps.channelKey]: [makeMsg("m1"), makeMsg("m2")] },
      servers: [],
    });
    const { container } = render(<ChannelMessageList {...defaultProps} />);
    const list = container.firstElementChild as HTMLElement;
    let height = 600;
    let scrollTop = 400;
    Object.defineProperty(list, "clientHeight", { get: () => height });
    Object.defineProperty(list, "scrollHeight", { get: () => 1000 });
    Object.defineProperty(list, "scrollTop", {
      configurable: true,
      get: () => scrollTop,
      set: (value: number) => {
        scrollTop = Math.min(value, 1000 - height);
      },
    });
    const resizeList = (to: number) => {
      height = to;
      for (const { callback, target } of observed)
        if (target === list) act(() => callback([], {} as ResizeObserver));
    };

    resizeList(300);
    expect(scrollTop).toBe(700);
    resizeList(600);
    expect(scrollTop).toBe(400);
    vi.unstubAllGlobals();
  });
});

describe("a list a page covered while the chat came to offer older history", () => {
  const requests = () =>
    vi.mocked(ircClient.requestChathistoryBefore).mock.calls.length;
  const observed: { callback: ResizeObserverCallback; target?: Element }[] = [];

  // The list starts with no height, as it has while a page covers the chat.
  const renderCoveredList = (scrollHeight: number, savedScrollTop: number) => {
    const { container } = render(<ChannelMessageList {...defaultProps} />);
    const area = container.querySelector(".obby-chat-area") as HTMLElement;
    let height = 0;
    let scrollTop = savedScrollTop;
    Object.defineProperty(area, "clientHeight", { get: () => height });
    Object.defineProperty(area, "scrollHeight", {
      get: () => (height === 0 ? 0 : scrollHeight),
    });
    Object.defineProperty(area, "scrollTop", {
      configurable: true,
      get: () => (height === 0 ? 0 : scrollTop),
      set: (value: number) => {
        scrollTop = Math.max(0, Math.min(value, scrollHeight - height));
      },
    });
    const offerOlderHistory = () =>
      act(() => {
        useStore.setState((state) => ({
          servers: state.servers.map((server) => ({
            ...server,
            privateChats: server.privateChats?.map((pc) => ({
              ...pc,
              hasMoreHistory: true,
            })),
          })),
        }));
      });
    const uncover = () => {
      height = 600;
      for (const { callback, target } of observed)
        if (target === area) act(() => callback([], {} as ResizeObserver));
    };
    const resize = (to: number) => {
      height = to;
    };
    return { area, offerOlderHistory, uncover, resize };
  };

  const connect = (isConnected: boolean) =>
    act(() => {
      useStore.setState((state) => ({
        servers: state.servers.map((server) => ({ ...server, isConnected })),
      }));
    });

  beforeEach(() => {
    observed.length = 0;
    vi.stubGlobal(
      "ResizeObserver",
      class {
        entry: { callback: ResizeObserverCallback; target?: Element };
        constructor(callback: ResizeObserverCallback) {
          this.entry = { callback };
          observed.push(this.entry);
        }
        observe(target: Element) {
          this.entry.target = target;
        }
        disconnect() {}
      },
    );
    vi.mocked(ircClient.requestChathistoryBefore).mockReset();
    vi.mocked(ircClient.requestChathistoryBefore).mockReturnValue(true);
    useStore.setState((state) => ({
      globalSettings: { ...state.globalSettings, keepHistory: false },
      servers: [
        {
          id: "s1",
          name: "Pebble",
          host: "irc.pebble.example",
          port: 6697,
          isConnected: true,
          isRegistered: true,
          users: [],
          channels: [],
          privateChats: [
            {
              id: "pm1",
              username: "kestrel",
              serverId: "s1",
              unreadCount: 0,
              isMentioned: false,
              hasMoreHistory: false,
            },
          ],
          capabilities: ["draft/chathistory"],
        },
      ],
      messages: { [defaultProps.channelKey]: [makeMsg("recent")] },
    }));
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("asks nothing when the composer grows at the bottom and a scroll event lands before the list is pinned again", () => {
    const { area, offerOlderHistory, uncover, resize } = renderCoveredList(
      1000,
      400,
    );
    offerOlderHistory();
    uncover();
    fireEvent.scroll(area);
    expect(area.scrollTop).toBe(400);

    // The composer takes 100px from the list, and the event for our last pin arrives before the observers run.
    resize(500);
    fireEvent.scroll(area);
    for (const { callback, target } of observed)
      if (target === area) act(() => callback([], {} as ResizeObserver));

    expect(area.scrollTop).toBe(500);
    expect(requests()).toBe(0);
    area.scrollTop = 100;
    fireEvent.scroll(area);
    expect(requests()).toBe(1);
  });

  it("asks for the older page once the list is shown again with its top in view", () => {
    const { offerOlderHistory, uncover } = renderCoveredList(300, 0);
    offerOlderHistory();
    expect(requests()).toBe(0);

    uncover();
    expect(requests()).toBe(1);
  });

  it("asks nothing when the list is shown again at the bottom of a chat taller than the list", () => {
    const { offerOlderHistory, uncover } = renderCoveredList(4000, 3400);
    offerOlderHistory();

    uncover();
    expect(requests()).toBe(0);
  });

  it("asks nothing when the list is shown again with no older history on offer", () => {
    const { uncover } = renderCoveredList(300, 0);

    uncover();
    expect(requests()).toBe(0);
  });

  it("asks nothing on its own when the list is shown again while the connection is down", () => {
    const { offerOlderHistory, uncover } = renderCoveredList(300, 0);
    offerOlderHistory();
    connect(false);

    uncover();
    expect(requests()).toBe(0);
  });

  it("asks for the older page when the reader turns the wheel once the connection is back", () => {
    const { area, offerOlderHistory, uncover } = renderCoveredList(300, 0);
    offerOlderHistory();
    connect(false);
    uncover();
    connect(true);

    act(() => {
      fireEvent.wheel(area);
    });
    expect(requests()).toBe(1);
  });

  it("asks for the older page on its own once the server welcomes us after a reconnect", () => {
    const { offerOlderHistory, uncover } = renderCoveredList(300, 0);
    offerOlderHistory();
    const setLink = (isConnected: boolean, isRegistered: boolean) =>
      act(() => {
        useStore.setState((state) => ({
          servers: state.servers.map((server) => ({
            ...server,
            isConnected,
            isRegistered,
          })),
        }));
      });
    setLink(false, false);
    uncover();
    setLink(true, false);
    expect(requests()).toBe(0);

    setLink(true, true);
    expect(requests()).toBe(1);
  });

  it("asks for nothing while the server has not welcomed us yet and asks once it does", async () => {
    const { offerOlderHistory, uncover } = renderCoveredList(300, 0);
    offerOlderHistory();
    const setLink = (isRegistered: boolean) =>
      act(() => {
        useStore.setState((state) => ({
          servers: state.servers.map((server) => ({
            ...server,
            isConnected: true,
            isRegistered,
          })),
        }));
      });
    setLink(false);
    uncover();
    await act(async () => {});
    expect(requests()).toBe(0);

    setLink(true);
    expect(requests()).toBe(1);
  });

  // The placeholders above the first message are 150px tall and scroll with the rows.
  const scrollPlaceholdersBy = (scrolledPx: number) => {
    const placeholders = document.querySelector(
      '.obby-chat-area [aria-hidden="true"]',
    ) as HTMLElement;
    placeholders.getBoundingClientRect = () =>
      ({ bottom: 150 - scrolledPx }) as DOMRect;
  };

  it("asks for the older page when the list is shown again at the bottom with the top placeholders still in view", () => {
    const { offerOlderHistory, uncover } = renderCoveredList(620, 20);
    offerOlderHistory();
    scrollPlaceholdersBy(20);

    uncover();
    expect(requests()).toBe(1);
  });

  it("asks nothing when the list is shown again at the bottom with the top placeholders scrolled out of view", () => {
    const { offerOlderHistory, uncover } = renderCoveredList(900, 300);
    offerOlderHistory();
    scrollPlaceholdersBy(300);

    uncover();
    expect(requests()).toBe(0);
  });
});

describe("ChannelMessageList highlight", () => {
  beforeEach(() => {
    useStore.setState({
      messages: {
        "s1::pm:pm1": [makeMsg("msg-a"), makeMsg("msg-b"), makeMsg("msg-c")],
      },
      servers: [],
    });
  });

  it("applies highlight class to the matching message row", () => {
    const { container } = render(
      <ChannelMessageList {...defaultProps} highlightedMessageId="msg-b" />,
    );

    const highlighted = container.querySelector('[data-message-id="msg-b"]');
    const others = [
      container.querySelector('[data-message-id="msg-a"]'),
      container.querySelector('[data-message-id="msg-c"]'),
    ];

    expect(highlighted?.className).toContain("bg-primary/10");
    expect(highlighted?.className).toContain("ring-1");
    for (const el of others) {
      expect(el?.className).not.toContain("bg-primary/10");
    }
  });

  it("applies no highlight when highlightedMessageId is undefined", () => {
    const { container } = render(
      <ChannelMessageList {...defaultProps} highlightedMessageId={undefined} />,
    );

    for (const id of ["msg-a", "msg-b", "msg-c"]) {
      const el = container.querySelector(`[data-message-id="${id}"]`);
      expect(el?.className).not.toContain("bg-primary/10");
    }
  });
});

describe("ChannelMessageList jump to message", () => {
  const COUNT = DEFAULT_VISIBLE_MESSAGE_COUNT + 50;
  const many = Array.from({ length: COUNT }, (_, i) => makeMsg(`msg-${i}`));

  beforeEach(() => {
    vi.mocked(window.HTMLElement.prototype.scrollTo).mockClear();
    useStore.setState({ messages: { "s1::pm:pm1": many }, servers: [] });
    useStore.getState().clearMessageJump();
  });

  it("grows the window to reach an older message, then scrolls to it and flashes it", () => {
    const { container } = render(<ChannelMessageList {...defaultProps} />);
    expect(container.querySelector('[data-message-id="msg-5"]')).toBeNull();

    act(() => useStore.getState().revealMessage("msg-5"));

    const row = container.querySelector('[data-message-id="msg-5"]');
    expect(row).not.toBeNull();
    expect(row?.classList).toContain("jump-highlight");
    expect(window.HTMLElement.prototype.scrollTo).toHaveBeenCalledWith(
      expect.objectContaining({ behavior: "smooth" }),
    );
    expect(useStore.getState().ui.messageJump).toBeNull();
  });

  it("keeps the jumped row when the jump mounts the list", () => {
    const setTop = vi.spyOn(Element.prototype, "scrollTop", "set");
    const height = vi
      .spyOn(Element.prototype, "scrollHeight", "get")
      .mockReturnValue(5000);
    act(() => useStore.getState().revealMessage(`msg-${COUNT - 40}`));

    const { container } = render(<ChannelMessageList {...defaultProps} />);

    expect(
      container.querySelector(`[data-message-id="msg-${COUNT - 40}"]`)
        ?.classList,
    ).toContain("jump-highlight");
    expect(setTop).not.toHaveBeenCalledWith(5000);
    setTop.mockRestore();
    height.mockRestore();
  });

  it("grows the window to an older message when the jump mounts the list", () => {
    act(() => useStore.getState().revealMessage("msg-5"));

    const { container } = render(<ChannelMessageList {...defaultProps} />);

    expect(
      container.querySelector('[data-message-id="msg-5"]')?.classList,
    ).toContain("jump-highlight");
    expect(useStore.getState().ui.messageJump).toBeNull();
  });

  it("jumps to a loaded message when leaving an older window for the present", () => {
    const older = Array.from({ length: 20 }, (_, i) => makeMsg(`old-${i}`));
    useStore.setState({
      messages: { "s1::pm:pm1": older },
      historyWindows: { "s1::pm:pm1": { until: 0, present: many } },
    });
    const { container } = render(<ChannelMessageList {...defaultProps} />);
    const setTop = vi.spyOn(Element.prototype, "scrollTop", "set");
    const height = vi
      .spyOn(Element.prototype, "scrollHeight", "get")
      .mockReturnValue(5000);

    act(() => {
      useStore.setState({
        messages: { "s1::pm:pm1": many },
        historyWindows: {},
      });
      useStore.getState().revealMessage(`msg-${COUNT - 40}`);
    });

    expect(
      container.querySelector(`[data-message-id="msg-${COUNT - 40}"]`)
        ?.classList,
    ).toContain("jump-highlight");
    expect(setTop).not.toHaveBeenCalledWith(5000);
    setTop.mockRestore();
    height.mockRestore();
  });

  it("centres the jumped row once a hidden list is shown", () => {
    const observed: { callback: ResizeObserverCallback; target?: Element }[] =
      [];
    vi.stubGlobal(
      "ResizeObserver",
      class {
        entry: { callback: ResizeObserverCallback; target?: Element };
        constructor(callback: ResizeObserverCallback) {
          this.entry = { callback };
          observed.push(this.entry);
        }
        observe(target: Element) {
          this.entry.target = target;
        }
        disconnect() {}
      },
    );
    const { container } = render(<ChannelMessageList {...defaultProps} />);
    const list = container.firstElementChild as HTMLElement;
    let height = 0;
    Object.defineProperty(list, "clientHeight", { get: () => height });
    act(() => useStore.getState().revealMessage("msg-5"));
    const scrollTo = vi.mocked(window.HTMLElement.prototype.scrollTo);
    scrollTo.mockClear();

    height = 600;
    for (const { callback, target } of observed)
      if (target === list) act(() => callback([], {} as ResizeObserver));

    expect(scrollTo).toHaveBeenCalledWith(
      expect.objectContaining({ behavior: "auto" }),
    );
    vi.unstubAllGlobals();
  });

  it("lets go of the jumped row once the reader scrolls with the keyboard", () => {
    const { container } = render(<ChannelMessageList {...defaultProps} />);
    act(() => useStore.getState().revealMessage("msg-5"));
    const offsetTop = vi
      .spyOn(HTMLElement.prototype, "offsetTop", "get")
      .mockReturnValue(999);
    const scrollTo = vi.mocked(window.HTMLElement.prototype.scrollTo);
    scrollTo.mockClear();

    fireEvent.keyDown(container.querySelector(".overflow-y-auto") as Element, {
      key: "End",
    });
    act(() =>
      useStore.setState({
        messages: { "s1::pm:pm1": [...many, makeMsg("new")] },
      }),
    );

    expect(scrollTo).not.toHaveBeenCalledWith(
      expect.objectContaining({ behavior: "auto" }),
    );
    offsetTop.mockRestore();
  });

  it("jumps from a reply quote to the message it answers", () => {
    const original = many[COUNT - 3];
    useStore.setState({
      messages: {
        "s1::pm:pm1": [
          ...many,
          makeMsg("reply", { replyMessage: original, content: "agreed" }),
        ],
      },
    });
    const { container } = render(<ChannelMessageList {...defaultProps} />);

    fireEvent.click(
      container.querySelector(
        '[data-message-id="reply"] [data-reply-quote]',
      ) as Element,
    );

    expect(
      container.querySelector(`[data-message-id="${original.id}"]`)?.classList,
    ).toContain("jump-highlight");
  });
});

describe("ChannelMessageList history window", () => {
  const KEY = "s1-pm1";
  const props = { ...defaultProps, channelKey: KEY };
  const present = [makeMsg("now-1"), makeMsg("now-2")];
  const past = Array.from({ length: 101 }, (_, i) =>
    makeMsg(`past-${i}`, { timestamp: new Date(Date.UTC(2023, 0, 1, 0, i)) }),
  );
  const server = (isLoadingHistory = false) => ({
    id: "s1",
    name: "TestNet",
    channels: [],
    privateChats: [
      {
        id: "pm1",
        username: "bob",
        serverId: "s1",
        unreadCount: 0,
        isMentioned: false,
        isLoadingHistory,
      },
    ],
  });
  const showPast = () =>
    act(() => {
      useStore.setState({
        messages: { [KEY]: past },
        historyWindows: {
          [KEY]: {
            until: past[100].timestamp.getTime(),
            present,
            jumpId: 1,
          },
        },
      });
      useStore.getState().revealMessage("past-50");
    });

  beforeEach(() => {
    vi.mocked(window.HTMLElement.prototype.scrollTo).mockClear();
    vi.mocked(loadNewerMessages).mockReset();
    useStore.setState({
      messages: { [KEY]: present },
      historyWindows: {},
      globalNotifications: [],
      servers: [server()] as never,
    });
    useStore.getState().clearMessageJump();
  });

  it("flashes the message in a window that replaced the chat and offers the present", () => {
    const { container, getByRole } = render(<ChannelMessageList {...props} />);

    showPast();

    expect(
      container.querySelector('[data-message-id="past-50"]')?.classList,
    ).toContain("jump-highlight");
    fireEvent.click(getByRole("button", { name: "Scroll to bottom" }));
    expect(useStore.getState().historyWindows[KEY]).toBeUndefined();
    expect(container.querySelector('[data-message-id="now-2"]')).not.toBeNull();
  });

  it("counts the unread lines on the way back to the present", () => {
    useStore.setState({
      servers: [
        {
          ...server(),
          privateChats: [
            { ...server().privateChats[0], readMarker: "2023-06-01T00:00:00Z" },
          ],
        },
      ] as never,
    });
    const { getByRole } = render(<ChannelMessageList {...props} />);

    showPast();

    expect(getByRole("button", { name: "Scroll to bottom" }).textContent).toBe(
      "2",
    );
  });

  it("shows no count on the way back to the present when nothing is unread", () => {
    const { getByRole } = render(<ChannelMessageList {...props} />);

    showPast();

    expect(getByRole("button", { name: "Scroll to bottom" }).textContent).toBe(
      "",
    );
  });

  it("still jumps while a history request never finished", () => {
    useStore.setState({ servers: [server(true)] as never });
    const { container } = render(<ChannelMessageList {...props} />);

    showPast();

    expect(
      container.querySelector('[data-message-id="past-50"]')?.classList,
    ).toContain("jump-highlight");
  });

  const newer = Array.from({ length: 300 }, (_, i) =>
    makeMsg(`newer-${i}`, { timestamp: new Date(Date.UTC(2023, 0, 2, 0, i)) }),
  );
  const firstRow = (container: HTMLElement) =>
    container.querySelector("[data-message-id]");

  it("keeps the rows on screen when a newer page arrives below them", () => {
    const { container } = render(<ChannelMessageList {...props} />);
    showPast();
    const top = firstRow(container);

    act(() =>
      useStore.setState((state) => ({
        messages: { [KEY]: [...past, ...newer] },
        historyWindows: {
          [KEY]: {
            ...state.historyWindows[KEY],
            until: newer[newer.length - 1].timestamp.getTime(),
          },
        },
      })),
    );

    expect(container.querySelectorAll("[data-message-id]")).toHaveLength(400);
    expect(firstRow(container)).toBe(top);
    expect(top?.isConnected).toBe(true);
  });

  it("holds the reading position when the oldest rows are dropped", () => {
    const ROW_PX = 50;
    const { container } = render(<ChannelMessageList {...props} />);
    showPast();
    const list = container.firstElementChild as HTMLElement;
    let scrollTop = 3000;
    Object.defineProperty(list, "clientHeight", { value: 600 });
    Object.defineProperty(list, "scrollTop", {
      configurable: true,
      get: () => scrollTop,
      set: (value: number) => {
        scrollTop = value;
      },
    });
    const rect = vi
      .spyOn(HTMLElement.prototype, "getBoundingClientRect")
      .mockImplementation(function (this: HTMLElement) {
        const rows = [...list.querySelectorAll("[data-message-id]")];
        const index = rows.indexOf(this);
        const top = index < 0 ? 0 : index * ROW_PX - scrollTop;
        return { top, bottom: top + ROW_PX, height: ROW_PX } as DOMRect;
      });

    const rowCount = () => list.querySelectorAll("[data-message-id]").length;
    const before = rowCount();

    act(() => useStore.setState({ messages: { [KEY]: past.slice(50) } }));

    expect(scrollTop).toBe(3000 - (before - rowCount()) * ROW_PX);
    rect.mockRestore();
  });

  const ROW_PX = 50;
  // Gives the list a height and a scroll position, which jsdom leaves at zero.
  const layOut = (list: HTMLElement, start: number) => {
    const view = { scrollTop: start };
    Object.defineProperty(list, "clientHeight", { value: 600 });
    Object.defineProperty(list, "scrollHeight", {
      get: () => list.querySelectorAll("[data-message-id]").length * ROW_PX,
    });
    Object.defineProperty(list, "scrollTop", {
      get: () => view.scrollTop,
      set: (value: number) => {
        view.scrollTop = value;
      },
    });
    return view;
  };

  it("asks for a newer page that did not come only when the reader scrolls again after a wait", async () => {
    const { container } = render(<ChannelMessageList {...props} />);
    showPast();
    const list = container.firstElementChild as HTMLElement;
    const view = layOut(list, 2000);
    vi.mocked(loadNewerMessages).mockImplementation(
      async (_store, _serverId, _target, onMissed) => onMissed?.(),
    );

    view.scrollTop = 4000;
    await act(async () => {
      fireEvent.scroll(list);
    });
    for (let i = 0; i < 5; i++) await act(async () => {});

    expect(loadNewerMessages).toHaveBeenCalledTimes(1);

    await act(async () => {
      fireEvent.scroll(list);
    });
    expect(loadNewerMessages).toHaveBeenCalledTimes(1);

    const clock = vi.spyOn(Date, "now").mockReturnValue(Date.now() + 6000);
    await act(async () => {
      fireEvent.scroll(list);
    });
    clock.mockRestore();
    expect(loadNewerMessages).toHaveBeenCalledTimes(2);
  });

  it("keeps the reading position when scrolling down joins the window to the present", async () => {
    const ref = createRef<ChannelMessageListHandle>();
    const { container } = render(<ChannelMessageList {...props} ref={ref} />);
    showPast();
    const list = container.firstElementChild as HTMLElement;
    const view = layOut(list, 2000);
    const top = firstRow(container);
    vi.mocked(loadNewerMessages).mockImplementationOnce(async () => {
      useStore.setState({
        messages: { [KEY]: [...past, ...present] },
        historyWindows: {},
      });
    });

    fireEvent.wheel(list, { deltaY: 100 });
    view.scrollTop = 4000;
    await act(async () => {
      fireEvent.scroll(list);
    });

    expect(useStore.getState().historyWindows[KEY]).toBeUndefined();
    expect(container.querySelector('[data-message-id="now-2"]')).not.toBeNull();
    expect(firstRow(container)).toBe(top);
    expect(view.scrollTop).toBe(4000);
    expect(ref.current?.getScrollState().isAtBottom).toBe(false);
    expect(useStore.getState().ui.isChatAwayFromPresent).toBe(true);
  });

  it("starts on the row being read when the present reaches further back than the window", async () => {
    const earlier = Array.from({ length: 150 }, (_, i) =>
      makeMsg(`earlier-${i}`, {
        timestamp: new Date(Date.UTC(2022, 0, 1, 0, i)),
      }),
    );
    const { container } = render(<ChannelMessageList {...props} />);
    showPast();
    const list = container.firstElementChild as HTMLElement;
    const view = layOut(list, 2000);
    const top = firstRow(container);
    vi.mocked(loadNewerMessages).mockImplementationOnce(async () => {
      useStore.setState({
        messages: { [KEY]: [...earlier, ...past, ...present] },
        historyWindows: {},
      });
    });

    fireEvent.wheel(list, { deltaY: 100 });
    view.scrollTop = 4000;
    await act(async () => {
      fireEvent.scroll(list);
    });

    expect(useStore.getState().historyWindows[KEY]).toBeUndefined();
    expect(firstRow(container)).toBe(top);
    expect(top?.isConnected).toBe(true);
    expect(container.querySelector('[data-message-id^="earlier-"]')).toBeNull();
    expect(container.querySelector('[data-message-id="now-2"]')).not.toBeNull();
    expect(view.scrollTop).toBe(4000);
    expect(useStore.getState().ui.isChatAwayFromPresent).toBe(true);
  });

  const DATE_PX = 40;
  const rowsOf = (list: HTMLElement) => [
    ...list.querySelectorAll("[data-message-id]"),
  ];
  const heightOf = (row: Element) =>
    ROW_PX +
    ([...row.children].some((child) => child.classList.contains("mb-2"))
      ? DATE_PX
      : 0);
  // Gives every row a place on screen, a row with a date separator a taller one.
  const layOutRows = (list: HTMLElement, start: number) => {
    const view = { scrollTop: start };
    Object.defineProperty(list, "clientHeight", { value: 600 });
    Object.defineProperty(list, "scrollHeight", {
      get: () => rowsOf(list).reduce((sum, row) => sum + heightOf(row), 0),
    });
    Object.defineProperty(list, "scrollTop", {
      get: () => view.scrollTop,
      set: (value: number) => {
        view.scrollTop = value;
      },
    });
    const rect = vi
      .spyOn(HTMLElement.prototype, "getBoundingClientRect")
      .mockImplementation(function (this: HTMLElement) {
        if (this === list)
          return { top: 0, bottom: 600, height: 600 } as DOMRect;
        const all = rowsOf(list);
        const index = all.indexOf(this);
        if (index < 0) return { top: -1, bottom: -1, height: 0 } as DOMRect;
        const top =
          all.slice(0, index).reduce((sum, row) => sum + heightOf(row), 0) -
          view.scrollTop;
        return { top, bottom: top + heightOf(this), height: 0 } as DOMRect;
      });
    const topOf = (id: string) =>
      (
        list.querySelector(`[data-message-id="${id}"]`) as HTMLElement
      ).getBoundingClientRect().top;
    return { view, topOf, restore: () => rect.mockRestore() };
  };
  const at = (minute: number) => new Date(2023, 5, 1, 12, minute);
  const sameDayEarlier = makeMsg("earlier", { timestamp: at(0) });
  const read = Array.from({ length: 100 }, (_, i) =>
    makeMsg(`read-${i}`, { timestamp: at(i + 1) }),
  );
  const showRead = () =>
    act(() => {
      useStore.setState({
        messages: { [KEY]: read },
        historyWindows: {
          [KEY]: { until: read[99].timestamp.getTime(), present, jumpId: 1 },
        },
      });
    });
  const joinPastTheFirstRow = () =>
    useStore.setState({
      messages: { [KEY]: [sameDayEarlier, ...read, ...present] },
      historyWindows: {},
    });

  it("keeps the rows on screen where they are when the first row loses its date separator at the join", async () => {
    const { container } = render(<ChannelMessageList {...props} />);
    showRead();
    const list = container.firstElementChild as HTMLElement;
    const { view, topOf, restore } = layOutRows(list, 0);
    const hadDate = heightOf(rowsOf(list)[0]) === ROW_PX + DATE_PX;
    vi.mocked(loadNewerMessages).mockImplementationOnce(async () =>
      joinPastTheFirstRow(),
    );

    fireEvent.wheel(list, { deltaY: 100 });
    view.scrollTop = 4000;
    const before = topOf("read-90");
    await act(async () => {
      fireEvent.scroll(list);
    });
    const after = topOf("read-90");
    const hasDate = heightOf(rowsOf(list)[0]) === ROW_PX + DATE_PX;
    restore();

    expect(useStore.getState().historyWindows[KEY]).toBeUndefined();
    expect([hadDate, hasDate]).toEqual([true, false]);
    expect(before).toBe(DATE_PX + 90 * ROW_PX - 4000);
    expect(after).toBe(before);
  });

  it("holds the rows where they are at the join, also when the reader moved on while the page loaded", async () => {
    const { container } = render(<ChannelMessageList {...props} />);
    showRead();
    const list = container.firstElementChild as HTMLElement;
    const { view, topOf, restore } = layOutRows(list, 0);
    let answer = () => {};
    vi.mocked(loadNewerMessages).mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          answer = () => {
            joinPastTheFirstRow();
            resolve();
          };
        }),
    );
    fireEvent.wheel(list, { deltaY: 100 });
    view.scrollTop = 4000;
    await act(async () => {
      fireEvent.scroll(list);
    });

    view.scrollTop = 4200;
    const before = topOf("read-90");
    await act(async () => {
      answer();
    });
    const after = topOf("read-90");
    restore();

    expect(useStore.getState().historyWindows[KEY]).toBeUndefined();
    expect(after).toBe(before);
  });

  it("measures the bottom again once the window has joined the present", async () => {
    const ref = createRef<ChannelMessageListHandle>();
    const { container } = render(<ChannelMessageList {...props} ref={ref} />);
    showPast();
    const list = container.firstElementChild as HTMLElement;
    const view = layOut(list, 0);
    const arrived = Array.from({ length: 40 }, (_, i) => makeMsg(`live-${i}`));
    vi.mocked(loadNewerMessages).mockImplementationOnce(async () => {
      useStore.setState({
        messages: { [KEY]: [...past, ...arrived] },
        historyWindows: {},
      });
    });

    fireEvent.wheel(list, { deltaY: 100 });
    view.scrollTop = list.scrollHeight - 600;
    await act(async () => {
      fireEvent.scroll(list);
    });

    expect(useStore.getState().historyWindows[KEY]).toBeUndefined();
    expect(view.scrollTop).toBe(past.length * ROW_PX - 600);
    expect(ref.current?.getScrollState().isAtBottom).toBe(false);
    expect(
      screen.getByRole("button", { name: "Scroll to bottom" }),
    ).toBeTruthy();
  });

  const longPresent = Array.from({ length: 60 }, (_, i) => makeMsg(`now-${i}`));
  const showPastOver = (saved: typeof longPresent) =>
    act(() => {
      useStore.setState({
        messages: { [KEY]: past },
        historyWindows: {
          [KEY]: {
            until: past[100].timestamp.getTime(),
            present: saved,
            jumpId: 1,
          },
        },
      });
      useStore.getState().revealMessage("past-50");
    });

  it("lands a jump into the present on its row when it leaves a window", () => {
    useStore.setState({ messages: { [KEY]: longPresent } });
    const ref = createRef<ChannelMessageListHandle>();
    const { container } = render(<ChannelMessageList {...props} ref={ref} />);
    showPastOver(longPresent);
    const list = container.firstElementChild as HTMLElement;
    const view = layOut(list, 2000);

    act(() => {
      useStore.setState({
        messages: { [KEY]: longPresent },
        historyWindows: {},
      });
      useStore.getState().revealMessage("now-10");
    });

    expect(
      container.querySelector('[data-message-id="now-10"]')?.classList,
    ).toContain("jump-highlight");
    expect(view.scrollTop).toBe(2000);
    expect(ref.current?.getScrollState().isAtBottom).toBe(false);
  });

  it("keeps heading for a jumped-to row when its scroll starts at the bottom", () => {
    useStore.setState({ messages: { [KEY]: longPresent } });
    const { container } = render(<ChannelMessageList {...props} />);
    showPastOver(longPresent);
    const list = container.firstElementChild as HTMLElement;
    const view = layOut(list, 2000);
    act(() => {
      useStore.setState({
        messages: { [KEY]: longPresent },
        historyWindows: {},
      });
      useStore.getState().revealMessage("now-10");
    });

    view.scrollTop = list.scrollHeight - 600;
    const start = view.scrollTop;
    act(() => {
      fireEvent.scroll(list);
    });
    act(() => {
      useStore.setState({
        messages: { [KEY]: [...longPresent, makeMsg("late")] },
      });
    });

    expect(view.scrollTop).toBe(start);
  });

  it("lands a jump into the present that has to grow the list first", () => {
    const deepPresent = Array.from({ length: 200 }, (_, i) =>
      makeMsg(`deep-${i}`),
    );
    useStore.setState({ messages: { [KEY]: deepPresent } });
    const ref = createRef<ChannelMessageListHandle>();
    const { container } = render(<ChannelMessageList {...props} ref={ref} />);
    showPastOver(deepPresent);
    const list = container.firstElementChild as HTMLElement;
    const view = layOut(list, 2000);

    act(() => {
      useStore.setState({
        messages: { [KEY]: deepPresent },
        historyWindows: {},
      });
      useStore.getState().revealMessage("deep-10");
    });

    expect(
      container.querySelector('[data-message-id="deep-10"]')?.classList,
    ).toContain("jump-highlight");
    expect(view.scrollTop).toBe(2000);
    expect(ref.current?.getScrollState().isAtBottom).toBe(false);
  });

  it("lets go of a jumped-to row at the bottom once that row has been on screen", () => {
    useStore.setState({ messages: { [KEY]: longPresent } });
    const { container } = render(<ChannelMessageList {...props} />);
    const list = container.firstElementChild as HTMLElement;
    const { view, restore } = layOutRows(list, 500);
    act(() => useStore.getState().revealMessage("now-12"));

    view.scrollTop = list.scrollHeight - 600;
    act(() => {
      fireEvent.scroll(list);
    });
    act(() => {
      useStore.setState({
        messages: { [KEY]: [...longPresent, makeMsg("late")] },
      });
    });
    const end = list.scrollHeight;
    restore();

    expect(view.scrollTop).toBe(end);
  });

  it("lets go of a jumped-to row at the bottom once its scroll has brought it on screen", () => {
    useStore.setState({ messages: { [KEY]: longPresent } });
    const { container } = render(<ChannelMessageList {...props} />);
    const list = container.firstElementChild as HTMLElement;
    const { view, restore } = layOutRows(list, 0);
    view.scrollTop = list.scrollHeight - 600;
    act(() => useStore.getState().revealMessage("now-12"));
    const scroll = (top: number) => {
      view.scrollTop = top;
      act(() => {
        fireEvent.scroll(list);
      });
    };

    scroll(list.scrollHeight - 600);
    scroll(500);
    scroll(list.scrollHeight - 600);
    act(() => {
      useStore.setState({
        messages: { [KEY]: [...longPresent, makeMsg("late")] },
      });
    });
    const end = list.scrollHeight;
    restore();

    expect(view.scrollTop).toBe(end);
  });

  const deep = Array.from({ length: 250 }, (_, i) => makeMsg(`deep-${i}`));
  it.each([
    ["a row on screen", "deep-210"],
    ["a row the list has to grow for", "deep-100"],
  ])(
    "goes to the newest message and follows again when the reader sends after a jump to %s",
    (_, target) => {
      useStore.setState({ messages: { [KEY]: deep } });
      const ref = createRef<ChannelMessageListHandle>();
      const { container } = render(<ChannelMessageList {...props} ref={ref} />);
      const list = container.firstElementChild as HTMLElement;
      const view = layOut(list, 0);
      view.scrollTop = list.scrollHeight - 600;
      act(() => useStore.getState().revealMessage(target));
      expect(
        container.querySelector(`[data-message-id="${target}"]`)?.classList,
      ).toContain("jump-highlight");

      act(() => ref.current?.scrollToBottom());
      act(() => {
        useStore.setState({
          messages: { [KEY]: [...deep, makeMsg("own", { userId: "tester" })] },
        });
      });
      expect(view.scrollTop).toBe(list.scrollHeight);
      act(() => {
        useStore.setState((state) => ({
          messages: { [KEY]: [...state.messages[KEY], makeMsg("reply")] },
        }));
      });

      expect(view.scrollTop).toBe(list.scrollHeight);
      expect(ref.current?.getScrollState().isAtBottom).toBe(true);
    },
  );

  it("goes to the newest message when the present returns under a row held in the window", () => {
    useStore.setState({ messages: { [KEY]: longPresent } });
    const { container } = render(<ChannelMessageList {...props} />);
    showPastOver(longPresent);
    const list = container.firstElementChild as HTMLElement;
    const view = layOut(list, 2000);

    act(() => {
      useStore.setState({
        messages: { [KEY]: longPresent },
        historyWindows: {},
      });
    });

    expect(view.scrollTop).toBe(list.scrollHeight);
  });

  it("counts the chat as away from the present throughout a join at the window's end", async () => {
    const { container } = render(<ChannelMessageList {...props} />);
    showPast();
    const list = container.firstElementChild as HTMLElement;
    const view = layOut(list, 0);
    view.scrollTop = list.scrollHeight - 600;
    const arrived = Array.from({ length: 40 }, (_, i) => makeMsg(`live-${i}`));
    vi.mocked(loadNewerMessages).mockImplementationOnce(async () => {
      useStore.setState({
        messages: { [KEY]: [...past, ...arrived] },
        historyWindows: {},
      });
    });
    const seen: (boolean | undefined)[] = [];
    const stop = useStore.subscribe((state) =>
      seen.push(state.ui.isChatAwayFromPresent),
    );

    fireEvent.wheel(list, { deltaY: 100 });
    await act(async () => {
      fireEvent.scroll(list);
    });
    stop();

    expect(useStore.getState().historyWindows[KEY]).toBeUndefined();
    expect(seen).not.toContain(false);
    expect(useStore.getState().ui.isChatAwayFromPresent).toBe(true);
  });

  it("goes to the newest message from the button and stays there when the newer page answers late", async () => {
    const whole = [...past, ...present];
    useStore.setState({ messages: { [KEY]: whole } });
    const { container, getByRole } = render(<ChannelMessageList {...props} />);
    act(() => {
      useStore.setState({
        messages: { [KEY]: past },
        historyWindows: {
          [KEY]: {
            until: past[100].timestamp.getTime(),
            present: whole,
            jumpId: 1,
          },
        },
      });
    });
    const list = container.firstElementChild as HTMLElement;
    const view = layOut(list, 2000);
    let answer = () => {};
    vi.mocked(loadNewerMessages).mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          answer = resolve;
        }),
    );
    view.scrollTop = list.scrollHeight - 600;
    await act(async () => {
      fireEvent.scroll(list);
    });
    expect(loadNewerMessages).toHaveBeenCalledTimes(1);
    view.scrollTop = 2000;

    fireEvent.click(getByRole("button", { name: "Scroll to bottom" }));
    const atBottom = list.scrollHeight;
    expect(view.scrollTop).toBe(atBottom);
    await act(async () => {
      answer();
    });

    expect(useStore.getState().messages[KEY]).toBe(whole);
    expect(useStore.getState().historyWindows[KEY]).toBeUndefined();
    expect(loadNewerMessages).toHaveBeenCalledTimes(1);
    expect(view.scrollTop).toBe(atBottom);
  });

  it("goes to the newest message from the button when the present starts on the window's first row", () => {
    useStore.setState({ messages: { [KEY]: [...past, ...present] } });
    const { container, getByRole } = render(<ChannelMessageList {...props} />);
    act(() => {
      useStore.setState((state) => ({
        messages: { [KEY]: past },
        historyWindows: {
          [KEY]: {
            until: past[100].timestamp.getTime(),
            present: state.messages[KEY],
            jumpId: 1,
          },
        },
      }));
    });
    const list = container.firstElementChild as HTMLElement;
    const view = layOut(list, 2000);

    fireEvent.click(getByRole("button", { name: "Scroll to bottom" }));

    expect(view.scrollTop).toBe(list.scrollHeight);
  });

  it("shows a toast when the message has no row to scroll to", () => {
    const join = (id: string, username: string) =>
      makeMsg(id, { type: "join", userId: username, content: "" });
    useStore.setState({
      messages: { [KEY]: [join("join-1", "carol"), join("join-2", "dave")] },
    });
    render(<ChannelMessageList {...props} />);

    act(() => useStore.getState().revealMessage("join-1"));

    expect(useStore.getState().globalNotifications.at(-1)).toMatchObject({
      command: "SEARCH_JUMP",
      code: "not-found",
    });
  });
});

describe("New messages line", () => {
  const key = defaultProps.channelKey;
  const at = (minute: number) => new Date(`2024-01-01T12:0${minute}:00.000Z`);
  const server = {
    id: "s1",
    name: "s1",
    host: "irc.example",
    port: 6697,
    isConnected: true,
    connectionState: "connected",
    capabilities: ["draft/read-marker"],
    account: "me",
    channels: [],
    users: [],
    privateChats: [
      {
        id: "pm1",
        username: "alice",
        serverId: "s1",
        unreadCount: 1,
        isMentioned: false,
        readMarker: at(0).toISOString(),
      },
    ],
  } as unknown as import("../../../src/types").Server;

  const appendWhileAway = (message: import("../../../src/types").Message) =>
    act(() => {
      useStore.setState((state) => ({
        ui: { ...state.ui, isAppFocused: false },
        messages: { [key]: [...state.messages[key], message] },
      }));
    });

  beforeEach(() => {
    useStore.setState((state) => ({
      servers: [server],
      messages: {
        [key]: [
          makeMsg("read", { timestamp: at(0) }),
          makeMsg("unread", { timestamp: at(1) }),
        ],
      },
      ui: { ...state.ui, isAppFocused: true },
    }));
  });

  it("takes no height between messages, so the messages stay put when it goes", () => {
    const { container } = render(<ChannelMessageList {...defaultProps} />);
    expect(container.querySelector("[data-unread-line]")?.className).toContain(
      "h-0",
    );
  });

  it("clears when the user sends a message, even after switching away", () => {
    const { container } = render(<ChannelMessageList {...defaultProps} />);
    expect(container.querySelector("[data-unread-line]")).not.toBeNull();

    appendWhileAway(makeMsg("mine", { userId: "tester", timestamp: at(2) }));

    expect(container.querySelector("[data-unread-line]")).toBeNull();
  });

  it("stays when the user's own join lands while they are away", () => {
    const { container } = render(<ChannelMessageList {...defaultProps} />);

    appendWhileAway(
      makeMsg("rejoin", { type: "join", userId: "tester", timestamp: at(2) }),
    );

    expect(container.querySelector("[data-unread-line]")).not.toBeNull();
  });

  it("stays while the user is away and someone else writes", () => {
    const { container } = render(<ChannelMessageList {...defaultProps} />);

    appendWhileAway(makeMsg("more", { timestamp: at(2) }));

    expect(container.querySelector("[data-unread-line]")).not.toBeNull();
  });
});
