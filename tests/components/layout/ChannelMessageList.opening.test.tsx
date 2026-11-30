import { act, fireEvent, render } from "@testing-library/react";
import { StrictMode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ChannelMessageList } from "../../../src/components/layout/ChannelMessageList";
import ircClient from "../../../src/lib/ircClient";
import useStore from "../../../src/store";
import {
  loadNewerMessages,
  loadOlderMessages,
  showMessagesFromReadMarker,
} from "../../../src/store/handlers/history";
import type { Message, Server } from "../../../src/types";

vi.mock("../../../src/lib/ircClient", () => ({
  default: {
    sendRaw: vi.fn(),
    isChannel: (_serverId: string, name?: string) =>
      !!name && "#&+!^$".includes(name[0]),
    on: vi.fn(),
    getCurrentUser: vi.fn(() => ({ id: "u1", username: "tester" })),
    getNick: vi.fn(() => "tester"),
    requestChathistoryBefore: vi.fn(() => true),
    chathistoryPageSize: vi.fn(() => 50),
    version: "1.0.0",
  },
}));

vi.mock("@tauri-apps/plugin-os", () => ({
  platform: vi.fn().mockResolvedValue("linux"),
}));

vi.mock("../../../src/store/handlers/history", async (importOriginal) => ({
  ...(await importOriginal<
    typeof import("../../../src/store/handlers/history")
  >()),
  showMessagesFromReadMarker: vi.fn(),
  loadNewerMessages: vi.fn(),
  loadOlderMessages: vi.fn(async () => true),
}));

const KEY = "s1-pm1";
const at = (minute: number) =>
  new Date(Date.UTC(2024, 0, 1, 12, minute)).toISOString();
const message = (id: string, minute: number): Message => ({
  id,
  msgid: id,
  type: "message",
  content: id,
  timestamp: new Date(at(minute)),
  userId: "alice",
  channelId: "pm1",
  serverId: "s1",
  reactions: [],
  replyMessage: null,
  mentioned: [],
});

const server = (isLoadingHistory: boolean): Server => ({
  id: "s1",
  name: "s1",
  host: "irc.example",
  port: 6697,
  isConnected: true,
  isRegistered: true,
  capabilities: ["draft/read-marker"],
  account: "me",
  channels: [],
  users: [],
  privateChats: [
    {
      id: "pm1",
      username: "alice",
      serverId: "s1",
      unreadCount: 0,
      isMentioned: false,
      readMarker: at(0),
      hasMoreHistory: true,
      isLoadingHistory,
    },
  ],
});

const props = {
  channelKey: KEY,
  serverId: "s1",
  channelId: null,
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

const markerPage = vi.mocked(showMessagesFromReadMarker);
const isAwayFromPresent = () => useStore.getState().ui.isChatAwayFromPresent;
const setGeometry = (
  list: HTMLElement,
  scrollTop: number,
  scrollHeight = 1000,
) => {
  Object.defineProperty(list, "clientHeight", {
    configurable: true,
    value: 600,
  });
  Object.defineProperty(list, "scrollHeight", {
    configurable: true,
    value: scrollHeight,
  });
  Object.defineProperty(list, "scrollTop", {
    configurable: true,
    writable: true,
    value: scrollTop,
  });
};

describe("ChannelMessageList opening on the read marker", () => {
  beforeEach(() => {
    markerPage.mockReset();
    markerPage.mockReturnValue(new Promise(() => {}));
    useStore.setState((state) => ({
      servers: [server(false)],
      messages: { [KEY]: [message("new-1", 5), message("new-2", 6)] },
      historyWindows: {},
      ui: { ...state.ui, isAppFocused: true, isChatAwayFromPresent: false },
    }));
  });

  afterEach(() => vi.useRealTimers());

  it("asks for the marker page once, even when React runs effects twice", () => {
    render(
      <StrictMode>
        <ChannelMessageList {...props} />
      </StrictMode>,
    );

    expect(markerPage).toHaveBeenCalledTimes(1);
  });

  it("does not restart unread placement when a kept-alive chat is shown again", () => {
    const { rerender } = render(<ChannelMessageList {...props} />);
    expect(markerPage).toHaveBeenCalledTimes(1);

    rerender(<ChannelMessageList {...props} isActive={false} />);
    rerender(<ChannelMessageList {...props} isActive />);

    // Switching back must restore the preserved reading position, not start a
    // second read-marker request that later moves the viewport to its line.
    expect(markerPage).toHaveBeenCalledTimes(1);
  });

  it("keeps the restored position when an in-flight marker page settles", async () => {
    let resolveMarkerPage!: (loaded: boolean) => void;
    markerPage.mockImplementation(
      () => new Promise<boolean>((resolve) => (resolveMarkerPage = resolve)),
    );
    const { container, rerender } = render(<ChannelMessageList {...props} />);
    const list = container.firstElementChild as HTMLElement;
    setGeometry(list, 240);
    fireEvent.scroll(list);
    expect(markerPage).toHaveBeenCalledTimes(1);
    const isCurrent = markerPage.mock.calls[0][4] as () => boolean;

    rerender(<ChannelMessageList {...props} isActive={false} />);
    expect(isCurrent()).toBe(false);
    rerender(<ChannelMessageList {...props} isActive />);

    await act(async () => {
      resolveMarkerPage(true);
      await Promise.resolve();
    });

    expect(list.scrollTop).toBe(240);
    expect(markerPage).toHaveBeenCalledTimes(1);
  });

  it("returns to the bottom, not the top, when the chat is left before its line is placed", () => {
    const { container, rerender } = render(<ChannelMessageList {...props} />);
    const list = container.firstElementChild as HTMLElement;
    // The list never scrolled while visible, so no position was saved.
    setGeometry(list, 400);
    expect(list.dataset.opening).toBe("loading");

    rerender(<ChannelMessageList {...props} isActive={false} />);
    // A hidden list loses its scroll position.
    list.scrollTop = 0;
    rerender(<ChannelMessageList {...props} isActive />);

    expect(list.scrollTop).toBe(1000);
    expect(list.querySelector("[data-unread-line]")).not.toBeNull();
    expect(markerPage).toHaveBeenCalledTimes(1);
  });

  it("returns to the bottom when the marker page lands while the chat is hidden", async () => {
    let resolveMarkerPage!: (loaded: boolean) => void;
    markerPage.mockImplementation(
      () => new Promise<boolean>((resolve) => (resolveMarkerPage = resolve)),
    );
    const { container, rerender } = render(<ChannelMessageList {...props} />);
    const list = container.firstElementChild as HTMLElement;
    setGeometry(list, 400);

    rerender(<ChannelMessageList {...props} isActive={false} />);
    list.scrollTop = 0;
    await act(async () => {
      resolveMarkerPage(true);
      await Promise.resolve();
    });
    rerender(<ChannelMessageList {...props} isActive />);

    expect(list.scrollTop).toBe(1000);
    expect(list.dataset.opening).toBe("open");
    expect(markerPage).toHaveBeenCalledTimes(1);
  });

  it("stops waiting for a marker page that never lands and leaves the unread messages unread", () => {
    vi.useFakeTimers();
    useStore.setState({ servers: [server(true)] });
    const { container } = render(<ChannelMessageList {...props} />);
    expect(markerPage).not.toHaveBeenCalled();

    act(() => vi.advanceTimersByTime(4000));
    expect(markerPage).toHaveBeenCalledTimes(1);
    act(() => vi.advanceTimersByTime(15_000));
    expect(container.querySelector(".sticky")).not.toBeNull();

    const list = container.firstElementChild as HTMLElement;
    setGeometry(list, 0, 3000);
    const line = list.querySelector("[data-unread-line]") as HTMLElement;
    line.getBoundingClientRect = () => ({ top: 1000 }) as DOMRect;
    act(() => vi.advanceTimersByTime(1000));
    act(() => vi.advanceTimersByTime(50));

    expect(container.querySelector(".sticky")).toBeNull();
    expect(list.scrollTop).toBe(952);
    expect(isAwayFromPresent()).toBe(true);
  });

  it("drops a marker page that lands after the user went to the bottom", () => {
    const { container, getByRole } = render(<ChannelMessageList {...props} />);
    const isCurrent = markerPage.mock.calls[0][4] as () => boolean;
    const list = container.firstElementChild as HTMLElement;
    setGeometry(list, 0);
    fireEvent.scroll(list);

    fireEvent.click(getByRole("button", { name: "Scroll to bottom" }));

    expect(isCurrent()).toBe(false);
    expect(container.querySelector(".sticky")).toBeNull();
  });
});

describe("ChannelMessageList window below a held row", () => {
  it("loads newer rows while the row is held", async () => {
    vi.mocked(loadNewerMessages).mockResolvedValue();
    const rows = Array.from({ length: 20 }, (_, i) => message(`old-${i}`, i));
    useStore.setState((state) => ({
      servers: [server(false)],
      messages: { [KEY]: rows },
      historyWindows: {
        [KEY]: { until: Date.parse(at(19)), present: [], jumpId: 1 },
      },
      ui: { ...state.ui, isAppFocused: true },
    }));
    const { container } = render(<ChannelMessageList {...props} />);
    // The opening asks for the rows below the window, and we let that request settle first.
    await act(async () => {});
    act(() => useStore.getState().revealMessage("old-10"));
    vi.mocked(loadNewerMessages).mockClear();

    const list = container.firstElementChild as HTMLElement;
    setGeometry(list, 300);
    fireEvent.scroll(list);

    expect(loadNewerMessages).toHaveBeenCalledWith(
      useStore,
      "s1",
      "alice",
      expect.any(Function),
    );
  });
});

describe("ChannelMessageList late history", () => {
  const observers: ResizeObserverCallback[] = [];
  const readRows = (count: number) =>
    Array.from({ length: count }, (_, i) => message(`read-${i}`, i - count));
  const latestObserver = () => observers[observers.length - 2];

  beforeEach(() => {
    observers.length = 0;
    vi.stubGlobal(
      "ResizeObserver",
      class {
        constructor(callback: ResizeObserverCallback) {
          observers.push(callback);
        }
        observe() {}
        disconnect() {}
      },
    );
    markerPage.mockReset();
    markerPage.mockReturnValue(new Promise(() => {}));
    vi.mocked(loadOlderMessages).mockReset();
    vi.mocked(loadOlderMessages).mockResolvedValue(true);
    vi.mocked(loadNewerMessages).mockResolvedValue();
    useStore.setState((state) => ({
      servers: [server(false)],
      messages: { [KEY]: readRows(30) },
      historyWindows: {},
      ui: { ...state.ui, isAppFocused: true, isChatAwayFromPresent: false },
    }));
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it("keeps the placeholders past the wait while the newest page can still bring unread messages", () => {
    vi.useFakeTimers();
    useStore.setState({ servers: [server(true)] });
    const { container } = render(<ChannelMessageList {...props} />);

    act(() => vi.advanceTimersByTime(5000));
    expect(container.querySelector(".sticky")).not.toBeNull();
    expect(isAwayFromPresent()).toBe(true);

    act(() =>
      useStore.setState({
        servers: [server(false)],
        messages: { [KEY]: [...readRows(30), message("new-1", 5)] },
      }),
    );
    expect(container.querySelector(".sticky")).toBeNull();
    expect(container.querySelector("[data-unread-line]")).not.toBeNull();
  });

  it("opens after a while when the newest page never lands and places the line once it does", () => {
    vi.useFakeTimers();
    useStore.setState({ servers: [server(true)] });
    const { container } = render(<ChannelMessageList {...props} />);

    act(() => vi.advanceTimersByTime(20_000));
    expect(container.querySelector(".sticky")).toBeNull();

    const list = container.firstElementChild as HTMLElement;
    setGeometry(list, 400, 3000);
    act(() =>
      useStore.setState({
        messages: { [KEY]: [...readRows(30), message("new-1", 5)] },
      }),
    );
    act(() => vi.advanceTimersByTime(50));

    expect(list.querySelector("[data-unread-line]")).not.toBeNull();
    expect(list.scrollTop).toBe(352);
    expect(isAwayFromPresent()).toBe(true);
  });

  it("waits in a window until the messages after the line arrive", () => {
    vi.useFakeTimers();
    useStore.setState({
      messages: { [KEY]: [...readRows(30), message("new-1", 5)] },
      historyWindows: {
        [KEY]: { until: Date.parse(at(5)), present: [], jumpId: 1 },
      },
    });
    const { container } = render(<ChannelMessageList {...props} />);
    expect(container.querySelector(".sticky")).not.toBeNull();

    act(() => vi.advanceTimersByTime(4000));
    expect(container.querySelector(".sticky")).toBeNull();
  });

  it("asks for the rows below a window that ends on read messages", () => {
    vi.mocked(loadNewerMessages).mockClear();
    useStore.setState({
      messages: { [KEY]: readRows(30) },
      historyWindows: {
        [KEY]: { until: Date.parse(at(-1)), present: [], jumpId: 1 },
      },
    });
    const { container } = render(<ChannelMessageList {...props} />);

    expect((container.firstElementChild as HTMLElement).dataset.opening).toBe(
      "placing",
    );
    expect(loadNewerMessages).toHaveBeenCalledWith(
      useStore,
      "s1",
      "alice",
      expect.any(Function),
    );
  });

  it("waits in a window that ends on read messages until the unread ones arrive", () => {
    vi.useFakeTimers();
    useStore.setState({
      messages: { [KEY]: readRows(30) },
      historyWindows: {
        [KEY]: { until: Date.parse(at(-1)), present: [], jumpId: 1 },
      },
    });
    const { container } = render(<ChannelMessageList {...props} />);
    const list = container.firstElementChild as HTMLElement;
    setGeometry(list, 400, 3000);
    expect(list.dataset.opening).toBe("placing");

    const rect = vi
      .spyOn(HTMLElement.prototype, "getBoundingClientRect")
      .mockImplementation(function (this: HTMLElement) {
        const top = this.hasAttribute("data-unread-line") ? 1000 : 0;
        return { top, bottom: top } as DOMRect;
      });
    const unread = Array.from({ length: 30 }, (_, i) =>
      message(`new-${i}`, i + 1),
    );
    act(() =>
      useStore.setState({
        messages: { [KEY]: [...readRows(30), ...unread] },
        historyWindows: {
          [KEY]: { until: Date.parse(at(30)), present: [], jumpId: 1 },
        },
      }),
    );
    rect.mockRestore();

    expect(list.dataset.opening).toBe("open");
    expect(list.scrollTop).toBe(1352);
  });

  it("keeps the reading position when an older page lands after the wait", () => {
    vi.useFakeTimers();
    const { container } = render(<ChannelMessageList {...props} />);
    const list = container.firstElementChild as HTMLElement;
    setGeometry(list, 0);
    fireEvent.scroll(list);
    expect(loadOlderMessages).toHaveBeenCalled();
    act(() => useStore.setState({ servers: [server(true)] }));

    act(() => vi.advanceTimersByTime(11_000));
    act(() =>
      useStore.setState({
        servers: [server(false)],
        messages: { [KEY]: [message("older", -60), ...readRows(30)] },
      }),
    );

    expect(list.scrollTop).toBe(0);
  });

  it("keeps the new messages line where it opened when rows land above it", () => {
    const unread = Array.from({ length: 30 }, (_, i) =>
      message(`new-${i}`, i + 1),
    );
    useStore.setState({
      servers: [server(true)],
      messages: { [KEY]: [...readRows(30), ...unread] },
    });
    const { container } = render(<ChannelMessageList {...props} />);
    const list = container.firstElementChild as HTMLElement;
    setGeometry(list, 0, 3000);
    const line = list.querySelector("[data-unread-line]") as HTMLElement;
    line.getBoundingClientRect = () => ({ top: 1000 }) as DOMRect;
    act(() => useStore.setState({ servers: [server(false)] }));
    expect(list.scrollTop).toBe(952);

    Object.defineProperty(line, "offsetTop", {
      configurable: true,
      value: 500,
    });
    observers[observers.length - 1]([], {} as ResizeObserver);

    expect(list.scrollTop).toBe(1452);
  });

  it("loads older pages around a held row while placeholders show above it", () => {
    const { container } = render(<ChannelMessageList {...props} />);
    act(() => useStore.getState().revealMessage("read-20"));
    vi.mocked(loadOlderMessages).mockClear();
    const list = container.firstElementChild as HTMLElement;
    setGeometry(list, 0);
    const skeleton = list.querySelector('[aria-hidden="true"]') as HTMLElement;
    skeleton.getBoundingClientRect = () => ({ bottom: 200 }) as DOMRect;

    fireEvent.scroll(list);

    expect(loadOlderMessages).toHaveBeenCalled();
  });

  it("keeps the row at the top of the view in place when a preview above it grows", () => {
    const { container } = render(<ChannelMessageList {...props} />);
    const list = container.firstElementChild as HTMLElement;
    setGeometry(list, 100, 3000);
    list.getBoundingClientRect = () =>
      ({ top: 0, bottom: 600, left: 0, width: 800, height: 600 }) as DOMRect;
    // Rows 100px apart; a preview in row 0 grows by 50px and pushes the rest.
    let growth = 0;
    const rows = Array.from(
      list.querySelectorAll<HTMLElement>("[data-message-id]"),
    );
    rows.forEach((row, i) => {
      row.getBoundingClientRect = () => {
        const top = i * 100 + (i >= 1 ? growth : 0) - list.scrollTop;
        return { top, bottom: top + 100 } as DOMRect;
      };
    });
    latestObserver()([], {} as ResizeObserver);
    fireEvent.scroll(list);

    growth = 50;
    setGeometry(list, 100, 3050);
    latestObserver()([], {} as ResizeObserver);

    expect(list.scrollTop).toBe(150);
  });

  it("starts a short channel at the top once all history is loaded", () => {
    useStore.setState((state) => ({
      servers: [
        {
          ...server(false),
          privateChats: [
            { ...server(false).privateChats[0], hasMoreHistory: false },
          ],
        },
      ],
      ui: { ...state.ui, isChatAwayFromPresent: false },
    }));
    const { container } = render(<ChannelMessageList {...props} />);
    const list = container.firstElementChild as HTMLElement;
    const inner = list.querySelector(".flex-grow") as HTMLElement;
    expect(inner.firstElementChild?.textContent).toContain("read-0");
  });

  it("keeps the messages missed while disconnected unread after the reconnect", () => {
    vi.useFakeTimers();
    const { container } = render(<ChannelMessageList {...props} />);
    expect(container.querySelector("[data-unread-line]")).toBeNull();
    const offline = { ...server(false), isConnected: false };
    act(() => useStore.setState({ servers: [offline] }));
    act(() => useStore.setState({ servers: [server(false)] }));
    act(() =>
      useStore.setState({
        servers: [server(true)],
        messages: {
          [KEY]: [
            ...readRows(30),
            message("night-1", 5),
            message("night-2", 6),
          ],
        },
      }),
    );
    const list = container.firstElementChild as HTMLElement;
    setGeometry(list, 2400, 3000);
    const line = list.querySelector("[data-unread-line]") as HTMLElement;
    line.getBoundingClientRect = () => ({ top: -1400 }) as DOMRect;

    act(() => useStore.setState({ servers: [server(false)] }));

    expect(list.scrollTop).toBe(952);
    act(() => vi.advanceTimersByTime(50));
    expect(isAwayFromPresent()).toBe(true);
  });

  it("starts the line after what another client read while we were offline", () => {
    const { container } = render(<ChannelMessageList {...props} />);
    const offline = { ...server(false), isConnected: false };
    act(() => useStore.setState({ servers: [offline] }));
    act(() => useStore.setState({ servers: [server(false)] }));
    const readElsewhere = server(true);
    readElsewhere.privateChats = [
      { ...readElsewhere.privateChats[0], readMarker: at(5) },
    ];
    act(() =>
      useStore.setState({
        servers: [readElsewhere],
        messages: {
          [KEY]: [
            ...readRows(30),
            message("night-1", 5),
            message("night-2", 6),
          ],
        },
      }),
    );
    act(() =>
      useStore.setState({
        servers: [
          {
            ...readElsewhere,
            privateChats: readElsewhere.privateChats.map((pc) => ({
              ...pc,
              isLoadingHistory: false,
            })),
          },
        ],
      }),
    );

    const line = container.querySelector("[data-unread-line]");
    expect(line?.nextElementSibling?.textContent).toContain("night-2");
  });

  describe("with history not saved on this device", () => {
    const missed = (from: number, to: number) =>
      Array.from({ length: to - from + 1 }, (_, i) =>
        message(`missed-${from + i}`, from + i),
      );
    const pageLands = (messages: Message[]) => {
      act(() => useStore.setState({ servers: [server(true)] }));
      act(() =>
        useStore.setState({
          servers: [server(false)],
          messages: { [KEY]: messages },
        }),
      );
    };
    const reconnect = () => {
      act(() =>
        useStore.setState({
          servers: [{ ...server(false), isConnected: false }],
        }),
      );
      act(() => useStore.setState({ servers: [server(false)] }));
    };
    const askedBefore = () =>
      vi
        .mocked(ircClient.requestChathistoryBefore)
        .mock.calls.map(([, , , options]) => options?.msgid);

    beforeEach(() => {
      vi.mocked(ircClient.requestChathistoryBefore).mockClear();
      // A request shows the chat as loading until its page lands.
      vi.mocked(ircClient.requestChathistoryBefore).mockImplementation(() => {
        useStore.setState({ servers: [server(true)] });
        return true;
      });
      useStore.setState((state) => ({
        globalSettings: { ...state.globalSettings, keepHistory: false },
      }));
    });

    afterEach(() => {
      vi.mocked(ircClient.requestChathistoryBefore).mockImplementation(
        () => true,
      );
      useStore.setState((state) => ({
        globalSettings: { ...state.globalSettings, keepHistory: true },
      }));
    });

    it("pages back to the first message missed while disconnected and opens on it", () => {
      const { container } = render(<ChannelMessageList {...props} />);
      reconnect();

      pageLands([...readRows(30), ...missed(101, 150)]);
      expect(askedBefore()).toEqual(["missed-101"]);
      pageLands([...readRows(30), ...missed(51, 150)]);
      pageLands([...readRows(30), ...missed(1, 150)]);
      pageLands([...readRows(30), ...missed(1, 150)]);

      expect(askedBefore()).toEqual(["missed-101", "missed-51", "missed-1"]);
      const line = container.querySelector("[data-unread-line]");
      expect(line?.nextElementSibling?.textContent).toContain("missed-1");
    });

    it("stops paging at the cap and opens on the oldest missed message it holds", () => {
      const { container } = render(<ChannelMessageList {...props} />);
      reconnect();

      pageLands([...readRows(30), ...missed(551, 600)]);
      expect(askedBefore()).toEqual(["missed-551"]);
      pageLands([...readRows(30), ...missed(101, 600)]);

      expect(askedBefore()).toEqual(["missed-551"]);
      const line = container.querySelector("[data-unread-line]");
      expect(line?.nextElementSibling?.textContent).toContain("missed-101");
    });

    it("asks for nothing more when the newest page reaches what we held", () => {
      render(<ChannelMessageList {...props} />);
      reconnect();

      pageLands([...readRows(30), ...missed(1, 20)]);

      expect(askedBefore()).toEqual([]);
    });
  });

  it("leaves a reconnect with saved history to the gap fill", () => {
    vi.mocked(ircClient.requestChathistoryBefore).mockClear();
    render(<ChannelMessageList {...props} />);
    act(() =>
      useStore.setState({
        servers: [{ ...server(false), isConnected: false }],
      }),
    );
    act(() => useStore.setState({ servers: [server(false)] }));
    act(() => useStore.setState({ servers: [server(true)] }));
    act(() =>
      useStore.setState({
        servers: [server(false)],
        messages: {
          [KEY]: [
            ...readRows(30),
            ...Array.from({ length: 50 }, (_, i) =>
              message(`missed-${101 + i}`, 101 + i),
            ),
          ],
        },
      }),
    );

    expect(ircClient.requestChathistoryBefore).not.toHaveBeenCalled();
  });

  it("stops waiting for a rejoin page that never comes", () => {
    vi.useFakeTimers();
    render(<ChannelMessageList {...props} />);
    const offline = { ...server(false), isConnected: false };
    act(() => useStore.setState({ servers: [offline] }));
    act(() => useStore.setState({ servers: [server(false)] }));
    expect(isAwayFromPresent()).toBe(true);

    act(() => vi.advanceTimersByTime(4100));

    expect(isAwayFromPresent()).toBe(false);
  });

  it("follows the end of a list that shrank", () => {
    const { container } = render(<ChannelMessageList {...props} />);
    const list = container.firstElementChild as HTMLElement;
    setGeometry(list, 400, 1000);
    latestObserver()([], {} as ResizeObserver);

    setGeometry(list, 200, 800);
    latestObserver()([], {} as ResizeObserver);

    expect(list.scrollTop).toBe(800);
  });

  it("follows the end when the list grows as loading restarts the size watch", () => {
    const { container } = render(<ChannelMessageList {...props} />);
    const list = container.firstElementChild as HTMLElement;
    setGeometry(list, 400, 1000);
    latestObserver()([], {} as ResizeObserver);

    setGeometry(list, 400, 1150);
    act(() => useStore.setState({ servers: [server(true)] }));
    observers[observers.length - 1]([], {} as ResizeObserver);

    expect(list.scrollTop).toBe(1150);
  });
});

describe("ChannelMessageList opening a chat never read", () => {
  const neverRead = (hasMoreHistory: boolean): Server => {
    const base = server(false);
    return {
      ...base,
      privateChats: [
        { ...base.privateChats[0], readMarker: null, hasMoreHistory },
      ],
    };
  };
  const unreadRows = (from: number, count: number) =>
    Array.from({ length: count }, (_, i) =>
      message(`pm-${from + i}`, from + i),
    );
  const geometry: Array<[string, PropertyDescriptor]> = [
    ["clientHeight", { configurable: true, get: () => 600 }],
    [
      "scrollHeight",
      {
        configurable: true,
        // Each row adds its 20px to the list.
        get(this: HTMLElement) {
          return 1000 + 20 * this.querySelectorAll("[data-message-id]").length;
        },
      },
    ],
    [
      "getBoundingClientRect",
      {
        configurable: true,
        value(this: HTMLElement) {
          // The line sits at 1000px and the row pm-N at N * 20px down the list.
          const scrolled =
            this.closest<HTMLElement>("[data-opening]")?.scrollTop ?? 0;
          const row = /^pm-(\d+)$/.exec(this.dataset.messageId ?? "");
          const at = this.hasAttribute("data-unread-line")
            ? 1000
            : row
              ? Number(row[1]) * 20
              : scrolled;
          return { top: at - scrolled, bottom: at - scrolled } as DOMRect;
        },
      },
    ],
  ];

  beforeEach(() => {
    vi.stubGlobal(
      "ResizeObserver",
      class {
        observe() {}
        disconnect() {}
      },
    );
    for (const [name, descriptor] of geometry)
      Object.defineProperty(HTMLElement.prototype, name, descriptor);
    vi.mocked(loadOlderMessages).mockReset();
    vi.mocked(loadOlderMessages).mockResolvedValue(true);
    useStore.setState((state) => ({
      historyWindows: {},
      ui: { ...state.ui, isAppFocused: true, isChatAwayFromPresent: false },
    }));
  });

  afterEach(() => {
    vi.useRealTimers();
    for (const [name] of geometry)
      delete (HTMLElement.prototype as unknown as Record<string, unknown>)[
        name
      ];
    vi.unstubAllGlobals();
  });

  it("pages back to the first message and opens on it", () => {
    useStore.setState({
      servers: [neverRead(true)],
      messages: { [KEY]: unreadRows(51, 50) },
    });
    const { container } = render(<ChannelMessageList {...props} />);
    const list = container.firstElementChild as HTMLElement;
    expect(loadOlderMessages).toHaveBeenCalledTimes(1);
    expect(list.dataset.opening).toBe("placing");

    act(() => useStore.setState({ messages: { [KEY]: unreadRows(1, 100) } }));
    expect(loadOlderMessages).toHaveBeenCalledTimes(2);
    expect(list.dataset.opening).toBe("placing");

    // The next older page is empty, so the history ends with the first message on screen.
    act(() => useStore.setState({ servers: [neverRead(false)] }));

    expect(list.dataset.opening).toBe("open");
    const line = list.querySelector("[data-unread-line]");
    expect(line?.nextElementSibling?.textContent).toContain("pm-1");
    expect(list.scrollTop).toBe(952);
  });

  it("keeps paging back past the placeholder wait while pages keep coming", () => {
    vi.useFakeTimers();
    useStore.setState({
      servers: [neverRead(true)],
      messages: { [KEY]: unreadRows(351, 50) },
    });
    const { container } = render(<ChannelMessageList {...props} />);
    const list = container.firstElementChild as HTMLElement;
    expect(loadOlderMessages).toHaveBeenCalledTimes(1);

    act(() => vi.advanceTimersByTime(4500));
    act(() => useStore.setState({ messages: { [KEY]: unreadRows(301, 100) } }));

    expect(loadOlderMessages).toHaveBeenCalledTimes(2);
    expect(list.dataset.opening).toBe("placing");
  });

  it("opens on the oldest message it holds when an older page never arrives", () => {
    vi.useFakeTimers();
    useStore.setState({
      servers: [neverRead(true)],
      messages: { [KEY]: unreadRows(351, 50) },
    });
    const { container } = render(<ChannelMessageList {...props} />);
    const list = container.firstElementChild as HTMLElement;
    expect(loadOlderMessages).toHaveBeenCalledTimes(1);

    act(() => vi.advanceTimersByTime(20_000));

    expect(list.dataset.opening).toBe("open");
    const line = list.querySelector("[data-unread-line]");
    expect(line?.nextElementSibling?.textContent).toContain("pm-351");
  });

  it("keeps waiting past the placeholder wait while the newest page is still loading", () => {
    vi.useFakeTimers();
    const base = neverRead(true);
    useStore.setState({
      servers: [
        {
          ...base,
          privateChats: [{ ...base.privateChats[0], isLoadingHistory: true }],
        },
      ],
      messages: { [KEY]: unreadRows(351, 50) },
    });
    const { container } = render(<ChannelMessageList {...props} />);
    const list = container.firstElementChild as HTMLElement;

    act(() => vi.advanceTimersByTime(4500));

    expect(list.dataset.opening).toBe("placing");
  });

  it("opens on the oldest message it holds as soon as the server refuses the older page", async () => {
    vi.useFakeTimers();
    useStore.setState({
      servers: [neverRead(true)],
      messages: { [KEY]: unreadRows(351, 50) },
    });
    const { container } = render(<ChannelMessageList {...props} />);
    const list = container.firstElementChild as HTMLElement;
    expect(loadOlderMessages).toHaveBeenCalledTimes(1);
    // The request goes out before the server can answer it.
    await act(async () => {});

    const chatWith = (fields: Partial<Server["privateChats"][number]>) => {
      const base = neverRead(true);
      return {
        ...base,
        privateChats: [{ ...base.privateChats[0], ...fields }],
      };
    };
    act(() =>
      useStore.setState({ servers: [chatWith({ isLoadingHistory: true })] }),
    );
    act(() =>
      useStore.setState({
        servers: [
          chatWith({ isLoadingHistory: false, historyRefusedAt: Date.now() }),
        ],
      }),
    );

    expect(loadOlderMessages).toHaveBeenCalledTimes(1);
    expect(list.dataset.opening).toBe("open");
    const line = list.querySelector("[data-unread-line]");
    expect(line?.nextElementSibling?.textContent).toContain("pm-351");
  });

  it("keeps paging back when the loading flag drops before the older page is asked for", async () => {
    let sendRequest = (_isSent: boolean) => {};
    vi.mocked(loadOlderMessages).mockImplementationOnce(
      () =>
        new Promise<boolean>((resolve) => {
          sendRequest = resolve;
        }),
    );
    useStore.setState({
      servers: [neverRead(true)],
      messages: { [KEY]: unreadRows(351, 50) },
    });
    const { container } = render(<ChannelMessageList {...props} />);
    const list = container.firstElementChild as HTMLElement;
    expect(loadOlderMessages).toHaveBeenCalledTimes(1);

    const chatWith = (fields: Partial<Server["privateChats"][number]>) => {
      const base = neverRead(true);
      return {
        ...base,
        privateChats: [{ ...base.privateChats[0], ...fields }],
      };
    };
    // Another load of the chat ends while the older page is still being prepared.
    act(() =>
      useStore.setState({ servers: [chatWith({ isLoadingHistory: true })] }),
    );
    act(() =>
      useStore.setState({ servers: [chatWith({ isLoadingHistory: false })] }),
    );
    expect(list.dataset.opening).toBe("placing");

    await act(async () => sendRequest(true));
    act(() =>
      useStore.setState({ servers: [chatWith({ isLoadingHistory: true })] }),
    );
    act(() =>
      useStore.setState({
        servers: [chatWith({ isLoadingHistory: false })],
        messages: { [KEY]: unreadRows(301, 100) },
      }),
    );

    expect(loadOlderMessages).toHaveBeenCalledTimes(2);
    expect(list.dataset.opening).toBe("placing");
  });

  it("opens a long backlog on the oldest message it holds and leaves it unread", async () => {
    useStore.setState({
      servers: [neverRead(true)],
      messages: { [KEY]: unreadRows(451, 50) },
    });
    const { container } = render(<ChannelMessageList {...props} />);
    const list = container.firstElementChild as HTMLElement;
    expect(loadOlderMessages).toHaveBeenCalledTimes(1);

    act(() => useStore.setState({ messages: { [KEY]: unreadRows(1, 500) } }));

    expect(loadOlderMessages).toHaveBeenCalledTimes(1);
    expect(list.dataset.opening).toBe("open");
    const line = list.querySelector("[data-unread-line]");
    expect(line?.nextElementSibling?.textContent).toContain("pm-1");
    expect(list.scrollTop).toBe(952);
    // The bottom detection looks again two frames after the line is placed.
    await act(() => new Promise((resolve) => setTimeout(resolve, 20)));
    expect(isAwayFromPresent()).toBe(true);
  });

  it("keeps the line in view when the backlog grows long while the user is away", () => {
    useStore.setState((state) => ({
      servers: [neverRead(true)],
      messages: { [KEY]: unreadRows(451, 50) },
      ui: { ...state.ui, isAppFocused: false },
    }));
    const { container } = render(<ChannelMessageList {...props} />);
    const list = container.firstElementChild as HTMLElement;
    expect(loadOlderMessages).toHaveBeenCalledTimes(1);

    act(() => useStore.setState({ messages: { [KEY]: unreadRows(1, 500) } }));

    expect(list.dataset.opening).toBe("open");
    expect(list.scrollTop).toBe(952);
  });
});
