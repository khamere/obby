import { act, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import ProfilePane from "../../../src/components/layout/ProfilePane";
import ircClient from "../../../src/lib/ircClient";
import useStore from "../../../src/store";

const target = { serverId: "server1", username: "bob" };

const answered = {
  nick: "bob",
  username: "b",
  host: "host.example",
  specialMessages: [],
  timestamp: Date.now(),
  isComplete: true,
};

// bob shares no channel with us, so the member lists know nothing about him.
const setupStore = (chat: object, whoisData?: object) => {
  useStore.setState({
    metadataGet: vi.fn(),
    servers: [
      {
        id: "server1",
        name: "Test",
        host: "irc.test.com",
        port: 6667,
        channels: [],
        users: [],
        privateChats: [
          {
            id: "pc1",
            username: "bob",
            serverId: "server1",
            unreadCount: 0,
            isPinned: false,
            isMentioned: false,
            lastActivity: new Date(),
            ...chat,
          },
        ],
        isConnected: true,
        connectionState: "connected",
      },
    ],
    whoisData: whoisData ? { server1: { bob: whoisData } } : {},
  } as never);
};

describe("the presence of a user who shares no channel with us", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    vi.spyOn(ircClient, "whois").mockImplementation(() => {});
  });

  it("is online when the WHOIS finds the user", () => {
    setupStore({}, answered);

    render(<ProfilePane target={target} />);

    expect(screen.getByText("Online")).toBeTruthy();
    expect(screen.queryByText("Offline")).toBeNull();
  });

  it("is offline once the server reports the private chat partner offline", () => {
    setupStore({ isOnline: true }, answered);
    render(<ProfilePane target={target} />);
    expect(screen.getByText("Online")).toBeTruthy();

    act(() => {
      ircClient.replayLines("server1", [":irc.test 731 me :bob"]);
    });

    expect(screen.getByText("Offline")).toBeTruthy();
  });

  it("follows the private chat while the WHOIS is still on its way", () => {
    setupStore({ isOnline: true });

    render(<ProfilePane target={target} />);

    expect(screen.getByText("Online")).toBeTruthy();
  });

  it("shows the away message the private chat holds", () => {
    setupStore(
      { isOnline: true, isAway: true, awayMessage: "gone fishing" },
      answered,
    );

    render(<ProfilePane target={target} />);

    expect(screen.getByText("Away")).toBeTruthy();
    expect(screen.getByText("gone fishing")).toBeTruthy();
  });

  it("is offline when the WHOIS finds no such nick", () => {
    setupStore(
      { isOnline: true },
      {
        nick: "bob",
        specialMessages: [],
        timestamp: Date.now(),
        isComplete: true,
      },
    );

    render(<ProfilePane target={target} />);

    expect(screen.getByText("Offline")).toBeTruthy();
  });
});
