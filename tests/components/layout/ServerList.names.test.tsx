import { render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { ChannelList } from "../../../src/components/layout/ChannelList";
import { ServerList } from "../../../src/components/layout/ServerList";
import { BouncerDisconnectConfirmModal } from "../../../src/components/ui/BouncerDisconnectConfirmModal";
import ircClient from "../../../src/lib/ircClient";
import useStore from "../../../src/store";
import type { Server } from "../../../src/types";

// Loading the modules under test takes seconds on a busy machine, longer
// than the default timeout allows.
vi.setConfig({ testTimeout: 15_000 });

vi.mock("@tauri-apps/plugin-os", () => ({
  platform: vi.fn(() => "linux"),
}));

const login = (id: string, fields: Partial<Server> = {}): Server => ({
  id,
  name: "irc.example.com",
  networkName: "ExampleNet",
  host: "irc.example.com",
  port: 6697,
  channels: [],
  privateChats: [],
  users: [],
  isConnected: true,
  connectionState: "connected",
  isRegistered: true,
  ...fields,
});

const NICKS: Record<string, string> = { a: "alice", b: "bob", c: "carol" };

function show(servers: Server[], selectedServerId: string | null = null) {
  useStore.setState((state) => ({
    servers,
    bouncers: {},
    ui: {
      ...state.ui,
      selectedServerId,
      perServerSelections: {},
      disconnectConfirmTarget: null,
    },
  }));
}

describe("entries for the same network", () => {
  beforeEach(() => {
    vi.spyOn(ircClient, "getNick").mockImplementation((id) => NICKS[id]);
  });
  afterEach(() => {
    vi.restoreAllMocks();
    useStore.setState((state) => ({
      servers: [],
      bouncers: {},
      ui: {
        ...state.ui,
        selectedServerId: null,
        disconnectConfirmTarget: null,
      },
    }));
  });

  test("the rail shows a typed name, and the nick when two names match", () => {
    show([login("a"), login("b"), login("c", { name: "Work" })]);
    render(<ServerList expanded onToggleExpanded={() => {}} />);
    expect(
      screen.getByRole("button", { name: "ExampleNet (alice)" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "ExampleNet (bob)" }),
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Work" })).toBeInTheDocument();
  });

  test("the channel list header names the selected login", () => {
    show([login("a"), login("b")], "b");
    render(<ChannelList />);
    const header = screen.getByRole("heading", { level: 1 });
    expect(header).toHaveTextContent("ExampleNet (bob)");
  });

  test("the channel list header shows a typed name over NETWORK", () => {
    show([login("a", { name: "Work" })], "a");
    render(<ChannelList />);
    const header = screen.getByRole("heading", { level: 1 });
    expect(header.querySelector(".font-bold")).toHaveTextContent(/^Work$/);
    expect(within(header).getByText("ExampleNet")).toBeInTheDocument();
  });

  test("the bouncer disconnect dialog lists each network by its bouncer name", () => {
    const parent = login("bnc", {
      name: "soju",
      networkName: undefined,
      host: "soju.example",
      isBouncerControl: true,
    });
    const network = (id: string, netid: string): Server =>
      login(id, {
        name: "",
        host: "soju.example",
        bouncerServerId: "bnc",
        bouncerNetid: netid,
      });
    useStore.setState((state) => ({
      servers: [parent, network("a", "1"), network("b", "2")],
      bouncers: {
        bnc: {
          supported: true,
          networks: {
            "1": { netid: "1", attributes: { name: "example-main" } },
            "2": { netid: "2", attributes: { name: "example-alt" } },
          },
        } as never,
      },
      ui: { ...state.ui, disconnectConfirmTarget: "bnc" },
    }));
    render(<BouncerDisconnectConfirmModal />);
    expect(screen.getByText("example-main")).toBeInTheDocument();
    expect(screen.getByText("example-alt")).toBeInTheDocument();
  });
});
