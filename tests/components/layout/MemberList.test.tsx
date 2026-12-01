import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MemberList } from "../../../src/components/layout/MemberList";
import * as ircUtils from "../../../src/lib/ircUtils";
import {
  resetUserFilehostForTests,
  setUserFilehost,
} from "../../../src/lib/userFilehost";
import useStore from "../../../src/store";
import type { Channel, Server, User } from "../../../src/types";

vi.mock("@tauri-apps/plugin-os", () => ({
  platform: vi.fn().mockResolvedValue("linux"),
}));

// Each member row runs the realname through mircToHtml once per
// render, so its call count is the number of rows React rendered.
vi.mock("../../../src/lib/ircUtils", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("../../../src/lib/ircUtils")>();
  return {
    ...actual,
    mircToHtml: vi.fn(actual.mircToHtml),
  };
});

const member = (nick: string, status = ""): User => ({
  id: `u-${nick}`,
  username: nick,
  realname: `${nick} realname`,
  status,
  isOnline: true,
});

const me = member("me");
const members = [member("carol"), member("alice", "@"), member("bob"), me];

const bigChannel: Channel = {
  id: "chan-big",
  name: "#big",
  topic: "",
  isPrivate: false,
  serverId: "srv1",
  unreadCount: 0,
  isMentioned: false,
  messages: [],
  users: members,
};

const otherChannel: Channel = {
  ...bigChannel,
  id: "chan-other",
  name: "#other",
  users: [me],
};

const server: Server = {
  id: "srv1",
  name: "Test",
  host: "irc.example.test",
  port: 6697,
  channels: [bigChannel, otherChannel],
  privateChats: [],
  isConnected: true,
  users: [me],
  connectionState: "connected",
};

const rowRenders = () => vi.mocked(ircUtils.mircToHtml).mock.calls.length;

const updateServer = (fn: (s: Server) => Server) =>
  act(() => {
    useStore.setState((state) => ({
      servers: state.servers.map((s) => (s.id === "srv1" ? fn(s) : s)),
    }));
  });

describe("MemberList", () => {
  beforeEach(() => {
    useStore.setState({
      servers: [server],
      currentUser: me,
      ui: {
        ...useStore.getState().ui,
        selectedServerId: "srv1",
        perServerSelections: {
          srv1: { selectedChannelId: "chan-big", selectedPrivateChatId: null },
        },
      },
    });
    vi.mocked(ircUtils.mircToHtml).mockClear();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    localStorage.clear();
    resetUserFilehostForTests();
  });

  it("lists the open channel's members, ops first, then by nick", () => {
    const { container } = render(<MemberList />);
    const nicks = [...container.querySelectorAll("[data-username]")].map((el) =>
      el.getAttribute("data-username"),
    );
    expect(nicks).toEqual(["alice", "bob", "carol", "me"]);
  });

  it("gives each member's avatar and name a hook for custom CSS and scripts", () => {
    const { container } = render(<MemberList />);
    const row = container.querySelector('[data-username="bob"]');
    expect(row?.querySelector(".obby-member-avatar")?.textContent).toBe("B");
    expect(row?.querySelector(".obby-member-name")?.textContent).toContain(
      "bob",
    );
  });

  it("writes nothing to the console when a member is clicked", () => {
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    const { container } = render(<MemberList />);
    const row = container.querySelector('[data-username="bob"]');
    if (!row) throw new Error("no row for bob");
    fireEvent.click(row);
    expect(screen.getByText("Send Message")).toBeTruthy();
    expect(log).not.toHaveBeenCalled();
  });

  it("renders no member row again when another channel changes", () => {
    render(<MemberList />);
    expect(rowRenders()).toBe(members.length);
    vi.mocked(ircUtils.mircToHtml).mockClear();

    updateServer((s) => ({
      ...s,
      channels: s.channels.map((c) =>
        c.id === "chan-other" ? { ...c, unreadCount: c.unreadCount + 1 } : c,
      ),
    }));

    expect(rowRenders()).toBe(0);
  });

  it("renders only the member whose details changed", () => {
    render(<MemberList />);
    vi.mocked(ircUtils.mircToHtml).mockClear();

    updateServer((s) => ({
      ...s,
      channels: s.channels.map((c) =>
        c.id === "chan-big"
          ? {
              ...c,
              users: c.users.map((u) =>
                u.username === "bob" ? { ...u, realname: "Bob B" } : u,
              ),
            }
          : c,
      ),
    }));

    expect(rowRenders()).toBe(1);
    expect(screen.getByText("Bob B")).toBeTruthy();
  });

  it("renders no member row again when the member menu opens", () => {
    const { container } = render(<MemberList />);
    vi.mocked(ircUtils.mircToHtml).mockClear();
    const row = container.querySelector('[data-username="carol"]');
    if (!row) throw new Error("no row for carol");
    fireEvent.click(row);
    expect(screen.getByText("Send Message")).toBeTruthy();
    expect(rowRenders()).toBe(0);
  });

  it("renders no member row again when only the own user changes", () => {
    render(<MemberList />);
    vi.mocked(ircUtils.mircToHtml).mockClear();

    act(() => {
      useStore.setState((state) => ({
        currentUser: state.currentUser && {
          ...state.currentUser,
          modes: "i",
        },
      }));
    });

    expect(rowRenders()).toBe(0);
  });

  it("hides an avatar once the own upload host that trusted it is removed", () => {
    setUserFilehost({ url: "https://own.example.test", token: "", expiry: "" });
    updateServer((s) => ({
      ...s,
      channels: s.channels.map((c) =>
        c.id === "chan-big"
          ? {
              ...c,
              users: c.users.map((u) =>
                u.username === "bob"
                  ? {
                      ...u,
                      metadata: {
                        avatar: {
                          value: "https://own.example.test/bob.png",
                          visibility: "*",
                        },
                      },
                    }
                  : u,
              ),
            }
          : c,
      ),
    }));
    const { container } = render(<MemberList />);
    const avatar = () =>
      container.querySelector('img[src="https://own.example.test/bob.png"]');
    expect(avatar()).not.toBeNull();

    act(() => setUserFilehost({ url: "", token: "", expiry: "" }));

    expect(avatar()).toBeNull();
  });
});
