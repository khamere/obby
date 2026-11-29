import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { ServerList } from "../../../src/components/layout/ServerList";
import { muteServer, resetMutesForTests } from "../../../src/lib/mutes";
import useStore from "../../../src/store";
import type { Server } from "../../../src/types";

vi.setConfig({ testTimeout: 15_000 });

vi.mock("@tauri-apps/plugin-os", () => ({
  platform: vi.fn(() => "linux"),
}));

let isTouch = false;
vi.mock("../../../src/hooks/useIsTouchInput", () => ({
  useIsTouchInput: () => isTouch,
}));

const TOOLTIP = "Mark every chat on every network read";

const server = (id: string, unread: number, extra: Partial<Server> = {}) =>
  ({
    id,
    name: `Net ${id}`,
    host: `${id}.example`,
    port: 6697,
    channels: [
      {
        id: `${id}-c`,
        name: "#chat",
        isPrivate: false,
        serverId: id,
        unreadCount: unread,
        isMentioned: false,
        messages: [],
        users: [],
      },
    ],
    privateChats: [],
    users: [],
    isConnected: true,
    connectionState: "connected",
    ...extra,
  }) as Server;

const realMarkAllRead = useStore.getState().markAllRead;
const markAllRead = vi.fn();

function show(servers: Server[], expanded = false, selected = "s1") {
  useStore.setState((state) => ({
    servers,
    bouncers: {},
    markAllRead,
    ui: { ...state.ui, selectedServerId: selected },
  }));
  return render(<ServerList expanded={expanded} onToggleExpanded={() => {}} />)
    .container;
}

const row = (container: HTMLElement, id: string) =>
  container.querySelector(
    `.obby-server-row[aria-label="Net ${id}"]`,
  ) as HTMLElement;

describe("Read all and Mark as read in the server list", () => {
  beforeEach(() => {
    isTouch = false;
    resetMutesForTests();
    markAllRead.mockClear();
  });
  afterEach(() => {
    useStore.setState({ servers: [], markAllRead: realMarkAllRead });
    resetMutesForTests();
  });

  test("offers no Read all while nothing is shown as unread", () => {
    muteServer("s2", null);
    show([server("s1", 0), server("s2", 4)]);
    expect(screen.queryByLabelText(TOOLTIP)).toBeNull();
  });

  test("offers Read all as an icon, and with its name in the expanded list", () => {
    const collapsed = show([server("s1", 0), server("s2", 4)]);
    const button = within(collapsed).getByLabelText(TOOLTIP);
    expect(button).toHaveAttribute("title", TOOLTIP);
    expect(button).not.toHaveTextContent("Read all");
    fireEvent.click(button);
    expect(markAllRead).toHaveBeenCalledWith();

    const expanded = show([server("s1", 0), server("s2", 4)], true);
    const wide = within(expanded).getByLabelText(TOOLTIP);
    expect(wide).toHaveTextContent("Read all");
    expect(wide).toHaveAttribute("title", TOOLTIP);
  });

  test("opens Mark as read on a right-click of a row that shows unread", () => {
    const container = show([server("s1", 0), server("s2", 4)]);
    fireEvent.contextMenu(row(container, "s2"));
    fireEvent.click(screen.getByText("Mark as read"));
    expect(markAllRead).toHaveBeenCalledWith("s2");
  });

  test("opens Mark as read on a network inside a bouncer group", () => {
    const container = show([
      server("ctl", 0, { isBouncerControl: true }),
      server("n1", 2, { bouncerServerId: "ctl", bouncerNetid: "1" }),
    ]);
    fireEvent.contextMenu(row(container, "n1"));
    fireEvent.click(screen.getByText("Mark as read"));
    expect(markAllRead).toHaveBeenCalledWith("n1");
  });

  test("leaves the right-click alone on a row with nothing unread", () => {
    const container = show([server("s1", 0), server("s3", 0)]);
    const event = new MouseEvent("contextmenu", {
      bubbles: true,
      cancelable: true,
    });
    row(container, "s3").dispatchEvent(event);
    expect(event.defaultPrevented).toBe(false);
    expect(screen.queryByText("Mark as read")).toBeNull();
  });

  test("leaves the right-click alone on a read network inside a bouncer group", () => {
    const container = show([
      server("ctl", 0, { isBouncerControl: true }),
      server("n1", 0, { bouncerServerId: "ctl", bouncerNetid: "1" }),
      server("n2", 3, { bouncerServerId: "ctl", bouncerNetid: "2" }),
    ]);
    const event = new MouseEvent("contextmenu", {
      bubbles: true,
      cancelable: true,
    });
    row(container, "n1").dispatchEvent(event);
    expect(event.defaultPrevented).toBe(false);
    expect(screen.queryByText("Mark as read")).toBeNull();
  });

  test("on touch, opens no menu and lists Mark as read in the sheet while the row shows unread", () => {
    isTouch = true;
    vi.useFakeTimers();
    try {
      const container = show([server("s1", 3), server("s2", 0)], false, "s1");
      fireEvent.contextMenu(row(container, "s1"));
      expect(screen.queryByRole("menu")).toBeNull();
      const longPress = (id: string) => {
        fireEvent.touchStart(row(container, id), {
          touches: [{ clientX: 0, clientY: 0 }],
        });
        act(() => {
          act(() => {
            vi.advanceTimersByTime(1000);
          });
        });
        fireEvent.touchEnd(row(container, id));
      };
      longPress("s1");
      expect(screen.getByText("Mark as read")).toBeInTheDocument();
    } finally {
      vi.useRealTimers();
    }
  });

  test("on touch, leaves Mark as read out of the sheet when nothing is unread", () => {
    isTouch = true;
    vi.useFakeTimers();
    try {
      const container = show([server("s1", 0), server("s2", 2)], false, "s1");
      fireEvent.touchStart(row(container, "s1"), {
        touches: [{ clientX: 0, clientY: 0 }],
      });
      act(() => {
        vi.advanceTimersByTime(1000);
      });
      fireEvent.touchEnd(row(container, "s1"));
      expect(screen.getByText("Edit Server")).toBeInTheDocument();
      expect(screen.queryByText("Mark as read")).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });
});
