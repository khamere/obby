import { act, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import ProfilePane from "../../../src/components/layout/ProfilePane";
import ircClient from "../../../src/lib/ircClient";
import useStore from "../../../src/store";

const target = { serverId: "server1", username: "bob" };
const bob = { id: "u-bob", username: "bob", isOnline: true };

const setupStore = () => {
  useStore.setState({
    metadataGet: vi.fn(),
    servers: [
      {
        id: "server1",
        name: "Test",
        host: "irc.test.com",
        port: 6667,
        channels: [
          {
            id: "c1",
            name: "#chan",
            topic: "",
            isPrivate: false,
            serverId: "server1",
            unreadCount: 0,
            isMentioned: false,
            messages: [],
            users: [bob],
          },
        ],
        users: [],
        privateChats: [],
        isConnected: true,
        connectionState: "connected",
      },
    ],
    whoisData: {
      server1: {
        bob: {
          nick: "bob",
          username: "b",
          host: "host.example",
          specialMessages: [],
          timestamp: Date.now(),
          isComplete: true,
        },
      },
    },
  } as never);
};

describe("the profile of a user who quits after a finished WHOIS", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    setupStore();
  });

  it("turns offline", () => {
    vi.spyOn(ircClient, "whois").mockImplementation(() => {});
    render(<ProfilePane target={target} />);
    expect(screen.getByText("Online")).toBeTruthy();

    act(() => {
      ircClient.replayLines("server1", [":bob!b@host.example QUIT :bye"]);
    });

    expect(screen.getByText("Offline")).toBeTruthy();
    expect(screen.queryByText("Loading WHOIS data...")).toBeNull();
  });

  it("asks the server again on the next open", () => {
    act(() => {
      ircClient.replayLines("server1", [":bob!b@host.example QUIT :bye"]);
    });
    const whois = vi.spyOn(ircClient, "whois").mockImplementation(() => {});

    render(<ProfilePane target={target} />);

    expect(whois).toHaveBeenCalledWith("server1", "bob");
    expect(screen.getByText("Offline")).toBeTruthy();
  });

  it("turns offline when the user leaves in a netsplit", () => {
    vi.spyOn(ircClient, "whois").mockImplementation(() => {});
    render(<ProfilePane target={target} />);
    expect(screen.getByText("Online")).toBeTruthy();

    act(() => {
      ircClient.replayLines("server1", [
        ":irc.test BATCH +ns netsplit a.net b.net",
        "@batch=ns :bob!b@host.example QUIT :a.net b.net",
        ":irc.test BATCH -ns",
      ]);
    });

    expect(screen.getByText("Offline")).toBeTruthy();
  });
});

describe("the profile of a user who changes nick after a finished WHOIS", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    setupStore();
  });

  it("turns offline for the old nick and asks again on the next open", () => {
    const whois = vi.spyOn(ircClient, "whois").mockImplementation(() => {});
    const { unmount } = render(<ProfilePane target={target} />);
    expect(screen.getByText("Online")).toBeTruthy();

    act(() => {
      ircClient.replayLines("server1", [":bob!b@host.example NICK bobby"]);
    });

    expect(screen.getByText("Offline")).toBeTruthy();
    unmount();
    whois.mockClear();
    render(<ProfilePane target={target} />);
    expect(whois).toHaveBeenCalledWith("server1", "bob");
  });

  it("keeps the answer when only the case changes", () => {
    act(() => {
      ircClient.replayLines("server1", [":bob!b@host.example NICK Bob"]);
    });
    const whois = vi.spyOn(ircClient, "whois").mockImplementation(() => {});

    render(<ProfilePane target={target} />);

    expect(whois).not.toHaveBeenCalled();
    expect(screen.getByText("Online")).toBeTruthy();
  });
});
