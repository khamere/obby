import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import ProfilePane from "../../../src/components/layout/ProfilePane";
import ircClient from "../../../src/lib/ircClient";
import useStore from "../../../src/store";

const openExternalUrl = vi.fn();
vi.mock("../../../src/lib/openUrl", () => ({
  openExternalUrl: (url: string) => openExternalUrl(url),
}));

const target = { serverId: "server1", username: "alice" };
const realJoinChannel = useStore.getState().joinChannel;

const setupStore = ({
  isNarrowView,
  whoisData,
}: {
  isNarrowView: boolean;
  whoisData?: unknown;
}) => {
  const state = useStore.getState();
  useStore.setState({
    ui: { ...state.ui, isNarrowView },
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
            username: "alice",
            serverId: "server1",
            unreadCount: 0,
            isPinned: false,
            isMentioned: false,
            lastActivity: new Date(),
          },
        ],
        isConnected: true,
        connectionState: "connected",
      },
    ],
    whoisData: whoisData ? { server1: { alice: whoisData } } : {},
  } as never);
};

describe("ProfilePane", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it("requests WHOIS and metadata for the target when it has no WHOIS data yet", () => {
    const whois = vi.spyOn(ircClient, "whois").mockImplementation(() => {});
    const metadataGet = vi.fn();
    useStore.setState({ metadataGet } as never);
    setupStore({ isNarrowView: false });

    render(<ProfilePane target={target} />);

    expect(whois).toHaveBeenCalledWith("server1", "alice");
    expect(metadataGet).toHaveBeenCalledWith(
      "server1",
      "alice",
      expect.arrayContaining(["avatar", "homepage"]),
    );
  });

  it("closes the pane from the back chevron on narrow screens", () => {
    vi.spyOn(ircClient, "whois").mockImplementation(() => {});
    const closeProfile = vi.fn();
    useStore.setState({ closeProfile } as never);
    setupStore({ isNarrowView: true });

    render(<ProfilePane target={target} />);
    fireEvent.click(screen.getByLabelText("Back"));

    expect(closeProfile).toHaveBeenCalled();
  });

  it("opens the private chat and closes the pane on narrow screens", () => {
    vi.spyOn(ircClient, "whois").mockImplementation(() => {});
    const selectPrivateChat = vi.fn();
    const closeProfile = vi.fn();
    useStore.setState({
      selectPrivateChat,
      closeProfile,
      openPrivateChat: vi.fn(),
    } as never);
    setupStore({ isNarrowView: true });

    render(<ProfilePane target={target} />);
    fireEvent.click(screen.getByText("Message"));

    expect(selectPrivateChat).toHaveBeenCalledWith("pc1", { navigate: true });
    expect(closeProfile).toHaveBeenCalled();
  });

  it("shows the detail of the session picked from the session tabs", () => {
    vi.spyOn(ircClient, "whois").mockImplementation(() => {});
    setupStore({
      isNarrowView: false,
      whoisData: {
        isComplete: true,
        timestamp: Date.now(),
        sessionCount: 2,
        sessions: [
          { ordinal: 1, ip: "192.0.2.1", idle: 5 },
          { ordinal: 2, ip: "198.51.100.7", idle: 9 },
        ],
      },
    });

    render(<ProfilePane target={target} />);
    expect(screen.getByText("192.0.2.1")).toBeTruthy();
    fireEvent.click(screen.getByText("Session 2"));
    expect(screen.getByText("198.51.100.7")).toBeTruthy();
  });

  it("shows the WHOIS the server stored under its own spelling of the nick", () => {
    const whois = vi.spyOn(ircClient, "whois").mockImplementation(() => {});
    setupStore({ isNarrowView: false });
    useStore.setState({
      whoisData: {
        server1: {
          Alice: {
            nick: "Alice",
            username: "al",
            host: "host.example",
            isComplete: true,
            timestamp: Date.now(),
          },
        },
      },
    } as never);

    render(<ProfilePane target={target} />);

    expect(screen.getByText("al@host.example")).toBeTruthy();
    expect(whois).not.toHaveBeenCalled();
  });

  it("reveals bidi controls in the homepage and opens the exact URL", async () => {
    vi.spyOn(ircClient, "whois").mockImplementation(() => {});
    setupStore({ isNarrowView: false });
    const homepage = "https://host/\u{202e}gpj.exe";
    const server = useStore.getState().servers[0];
    useStore.setState({
      servers: [
        {
          ...server,
          channels: [
            {
              id: "c1",
              name: "#test",
              users: [
                {
                  id: "u1",
                  username: "alice",
                  isOnline: true,
                  metadata: { homepage: { value: homepage } },
                },
              ],
            },
          ],
        },
      ],
    } as never);

    render(<ProfilePane target={target} />);
    fireEvent.click(screen.getByText("https://host/%E2%80%AEgpj.exe"));

    await waitFor(() =>
      expect(
        screen.getByText("Open Link").closest("a")?.getAttribute("href"),
      ).toBe(new URL(homepage).href),
    );
    fireEvent.click(screen.getByText("Open Link"));
    await waitFor(() => expect(screen.queryByText("Open Link")).toBeNull());
    expect(openExternalUrl).not.toHaveBeenCalled();
  });

  it("opens a channel we are in under a different case instead of joining it again", () => {
    vi.spyOn(ircClient, "whois").mockImplementation(() => {});
    const selectChannel = vi.fn();
    const joinChannel = vi.fn();
    useStore.setState({ selectChannel, joinChannel } as never);
    setupStore({
      isNarrowView: false,
      whoisData: {
        isComplete: true,
        timestamp: Date.now(),
        channels: "@#chan",
      },
    });
    const server = useStore.getState().servers[0];
    useStore.setState({
      servers: [
        { ...server, channels: [{ id: "c1", name: "#Chan", users: [] }] },
      ],
    } as never);

    render(<ProfilePane target={target} />);
    fireEvent.click(screen.getByTitle("Join #chan"));

    expect(selectChannel).toHaveBeenCalledWith("c1", { navigate: true });
    expect(joinChannel).not.toHaveBeenCalled();
  });

  it("opens the channel it joins", async () => {
    vi.spyOn(ircClient, "whois").mockImplementation(() => {});
    vi.spyOn(ircClient, "joinChannel").mockImplementation(
      (serverId, channelName) => ({
        id: "c2",
        name: channelName,
        serverId,
        isPrivate: false,
        unreadCount: 0,
        isMentioned: false,
        messages: [],
        users: [],
      }),
    );
    const selectChannel = vi.fn();
    useStore.setState({ selectChannel, joinChannel: realJoinChannel } as never);
    setupStore({
      isNarrowView: false,
      whoisData: {
        isComplete: true,
        timestamp: Date.now(),
        channels: "@#chan",
      },
    });

    render(<ProfilePane target={target} />);
    fireEvent.click(screen.getByTitle("Join #chan"));

    expect(ircClient.joinChannel).toHaveBeenCalled();
    await waitFor(() =>
      expect(selectChannel).toHaveBeenCalledWith("c2", { navigate: true }),
    );
  });

  // A web build over plain http from another host has no navigator.clipboard.
  it.each([
    ["the browser has no clipboard", undefined, false],
    ["the browser copies", { writeText: async () => {} }, true],
  ])("shows the copy tick only when %s", async (_case, clipboard, ticked) => {
    vi.spyOn(ircClient, "whois").mockImplementation(() => {});
    vi.stubGlobal("navigator", { ...navigator, clipboard });
    setupStore({
      isNarrowView: false,
      whoisData: {
        isComplete: true,
        timestamp: Date.now(),
        sessionCount: 1,
        sessions: [{ ordinal: 1, ip: "192.0.2.1", idle: 5 }],
      },
    });

    const { container } = render(<ProfilePane target={target} />);
    fireEvent.click(screen.getAllByRole("button", { name: "Copy" })[0]);
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(container.querySelector(".text-green-400") !== null).toBe(ticked);
    vi.unstubAllGlobals();
  });
});
