import { fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, test, vi } from "vitest";
import { ServerList } from "../../../src/components/layout/ServerList";
import useStore from "../../../src/store";
import type { Server } from "../../../src/types";

// Loading the modules under test takes seconds on a busy machine, longer
// than the default timeout allows.
vi.setConfig({ testTimeout: 15_000 });

vi.mock("@tauri-apps/plugin-os", () => ({
  platform: vi.fn(() => "linux"),
}));

const connected = (server: Partial<Server>): Server => ({
  id: "direct",
  name: "Direct",
  host: "irc.example.com",
  port: 6697,
  channels: [],
  privateChats: [],
  users: [],
  isConnected: true,
  connectionState: "connected",
  ...server,
});

const servers = [
  connected({}),
  connected({ id: "bouncer", name: "soju", isBouncerControl: true }),
  connected({
    id: "network",
    name: "Network",
    bouncerServerId: "bouncer",
    bouncerNetid: "1",
  }),
];

function show(isNarrowView: boolean) {
  useStore.setState((state) => ({
    servers,
    bouncers: {},
    ui: {
      ...state.ui,
      isNarrowView,
      selectedServerId: null,
      perServerSelections: {},
      mobileViewActiveColumn: "serverList",
    },
  }));
}

describe("tapping the bouncer in the server rail", () => {
  afterEach(() => {
    useStore.setState((state) => ({
      servers: [],
      ui: {
        ...state.ui,
        isNarrowView: false,
        selectedServerId: null,
        pendingBouncerEdit: null,
        mobileViewActiveColumn: "serverList",
      },
    }));
  });

  test("on a phone opens the chat column, where its networks panel shows", () => {
    show(true);
    render(<ServerList expanded={false} onToggleExpanded={() => {}} />);
    fireEvent.click(screen.getByRole("button", { name: "Bouncer: soju" }));
    expect(useStore.getState().ui.selectedServerId).toBe("bouncer");
    expect(useStore.getState().ui.mobileViewActiveColumn).toBe("chatView");
  });

  test("on a phone, a plain server keeps the channel list in view", () => {
    show(true);
    render(<ServerList expanded={false} onToggleExpanded={() => {}} />);
    fireEvent.click(screen.getByRole("button", { name: "Direct" }));
    fireEvent.click(screen.getByRole("button", { name: "Network" }));
    expect(useStore.getState().ui.mobileViewActiveColumn).toBe("serverList");
  });

  test("on a wide layout leaves the columns alone", () => {
    show(false);
    render(<ServerList expanded={false} onToggleExpanded={() => {}} />);
    fireEvent.click(screen.getByRole("button", { name: "Bouncer: soju" }));
    expect(useStore.getState().ui.selectedServerId).toBe("bouncer");
    expect(useStore.getState().ui.mobileViewActiveColumn).toBe("serverList");
  });
});

describe("editing a bouncer network", () => {
  afterEach(() => {
    useStore.setState((state) => ({
      servers: [],
      ui: {
        ...state.ui,
        isNarrowView: false,
        selectedServerId: null,
        pendingBouncerEdit: null,
        mobileViewActiveColumn: "serverList",
      },
    }));
  });

  test("on a phone opens the chat column, where the edit form shows", () => {
    show(true);
    useStore.getState().editBouncerNetwork("network");
    const { ui } = useStore.getState();
    expect(ui.selectedServerId).toBe("bouncer");
    expect(ui.pendingBouncerEdit).toEqual({
      bouncerServerId: "bouncer",
      netid: "1",
    });
    expect(ui.mobileViewActiveColumn).toBe("chatView");
  });

  test("closes the chat the bouncer last showed, so the edit form shows", () => {
    show(true);
    useStore.setState((state) => ({
      ui: {
        ...state.ui,
        perServerSelections: {
          bouncer: {
            selectedChannelId: "server-notices",
            selectedPrivateChatId: null,
          },
        },
      },
    }));
    useStore.getState().editBouncerNetwork("network");
    expect(useStore.getState().ui.perServerSelections.bouncer).toMatchObject({
      selectedChannelId: null,
      selectedPrivateChatId: null,
    });
  });

  test("on a wide layout leaves the columns alone", () => {
    show(false);
    useStore.getState().editBouncerNetwork("network");
    expect(useStore.getState().ui.mobileViewActiveColumn).toBe("serverList");
  });
});
