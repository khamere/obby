import { render, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ChatArea } from "../../src/components/layout/ChatArea";
import useStore from "../../src/store";
import { defaultUIExtensions } from "../fixtures/uiState";

vi.mock("../../src/lib/ircClient", () => ({
  default: {
    sendRaw: vi.fn(),
    isChannel: (_serverId: string, name?: string) =>
      !!name && "#&+!^$".includes(name[0]),
    sendTyping: vi.fn(),
    on: vi.fn(),
    getCurrentUser: vi.fn(() => null),
    getNick: vi.fn(() => "tester"),
    hasCapability: vi.fn(() => false),
    waitingLines: vi.fn(() => ({ waiting: 0, total: 0 })),
    deleteHook: vi.fn(),
    version: "1.0.0",
  },
}));

vi.mock("@tauri-apps/plugin-os", () => ({
  platform: vi.fn().mockResolvedValue("linux"),
}));

const SERVER_LIST = /servers\.json$/;

const fetchMock = vi.fn(
  async (_input: RequestInfo | URL, _init?: RequestInit) =>
    new Response(
      JSON.stringify([
        {
          name: "Example Net",
          description: "A network",
          wss: "wss://irc.example.net",
          icon: "server-icons/example.png",
        },
      ]),
    ),
);

function setup(
  selectedServerId: string | null,
  savedIds: string[],
  savedFields: Record<string, unknown> = {},
) {
  vi.mocked(localStorage.getItem).mockImplementation((key: string) =>
    key === "savedServers"
      ? JSON.stringify(
          savedIds.map((id) => ({
            id,
            host: "irc.example.net",
            port: 443,
            channels: [],
            ...savedFields,
          })),
        )
      : null,
  );
  useStore.setState({
    servers: [],
    currentUser: null,
    ui: {
      ...useStore.getState().ui,
      messageJump: null,
      selectedServerId,
      perServerSelections: {},
      ...defaultUIExtensions,
    },
    messages: {},
    typingUsers: {},
  });
}

const serverListFetches = () =>
  fetchMock.mock.calls.filter(([url]) => SERVER_LIST.test(String(url)));

describe("ChatArea home screen", () => {
  beforeEach(() => {
    fetchMock.mockClear();
    vi.stubGlobal("fetch", fetchMock);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.mocked(localStorage.getItem).mockReset();
  });

  it("does not fetch the server list while a saved selection reconnects", async () => {
    setup("saved-server", ["saved-server"]);
    render(<ChatArea onToggleChanList={() => {}} isChanListVisible={true} />);
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(serverListFetches()).toHaveLength(0);
  });

  it("fetches the server list without a referrer when nothing is selected", async () => {
    setup(null, ["saved-server"]);
    const { container } = render(
      <ChatArea onToggleChanList={() => {}} isChanListVisible={true} />,
    );
    await waitFor(() => expect(serverListFetches()).toHaveLength(1));
    expect(serverListFetches()[0][1]).toMatchObject({
      referrerPolicy: "no-referrer",
    });
    await waitFor(() =>
      expect(
        container.querySelector('img[src$="server-icons/example.png"]'),
      ).not.toBeNull(),
    );
    expect(
      container
        .querySelector('img[src$="server-icons/example.png"]')
        ?.getAttribute("referrerpolicy"),
    ).toBe("no-referrer");
  });

  it("shows the server list when the selection names no saved server", async () => {
    setup("removed-server", ["saved-server"]);
    render(<ChatArea onToggleChanList={() => {}} isChanListVisible={true} />);
    await waitFor(() => expect(serverListFetches()).toHaveLength(1));
  });

  it("shows the server list while a saved bouncer network waits for its upstream", async () => {
    setup("bouncer-network", ["bouncer-network"], {
      bouncerServerId: "bouncer",
      bouncerNetid: "7",
    });
    render(<ChatArea onToggleChanList={() => {}} isChanListVisible={true} />);
    await waitFor(() => expect(serverListFetches()).toHaveLength(1));
  });

  it("does not fetch the server list when the deployment hides it", async () => {
    vi.stubGlobal("__HIDE_SERVER_LIST__", true);
    setup(null, []);
    render(<ChatArea onToggleChanList={() => {}} isChanListVisible={true} />);
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(serverListFetches()).toHaveLength(0);
  });
});
