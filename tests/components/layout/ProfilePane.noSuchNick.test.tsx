import { act, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import ProfilePane from "../../../src/components/layout/ProfilePane";
import ircClient from "../../../src/lib/ircClient";
import useStore from "../../../src/store";

const target = { serverId: "server1", username: "ghost" };

const setupStore = (whoisData: unknown) => {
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
        privateChats: [],
        isConnected: true,
        connectionState: "connected",
      },
    ],
    whoisData: whoisData ? { server1: { ghost: whoisData } } : {},
  } as never);
};

describe("the profile of a nick that is not on the server", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it("stops loading once the server has said there is no such nick", () => {
    vi.spyOn(ircClient, "whois").mockImplementation(() => {});
    setupStore(undefined);

    render(<ProfilePane target={target} />);
    expect(screen.getByText("Loading WHOIS data...")).toBeTruthy();

    act(() => {
      ircClient.replayLines("server1", [
        ":irc.test 401 me ghost :No such nick",
      ]);
    });

    expect(screen.queryByText("Loading WHOIS data...")).toBeNull();
    expect(screen.getByText("Offline")).toBeTruthy();
  });

  it("asks the server again on the next open, since the nick may be back", () => {
    const whois = vi.spyOn(ircClient, "whois").mockImplementation(() => {});
    setupStore({
      nick: "ghost",
      specialMessages: [],
      timestamp: Date.now(),
      isComplete: true,
    });

    render(<ProfilePane target={target} />);

    expect(whois).toHaveBeenCalledWith("server1", "ghost");
  });

  it("keeps a fresh answer about a nick that is there without asking again", () => {
    const whois = vi.spyOn(ircClient, "whois").mockImplementation(() => {});
    setupStore({
      nick: "ghost",
      username: "gh",
      host: "host.example",
      specialMessages: [],
      timestamp: Date.now(),
      isComplete: true,
    });

    render(<ProfilePane target={target} />);

    expect(whois).not.toHaveBeenCalled();
  });
});
