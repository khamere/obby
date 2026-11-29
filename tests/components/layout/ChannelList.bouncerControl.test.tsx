import { render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ChannelList } from "../../../src/components/layout/ChannelList";
import useStore from "../../../src/store";
import type { Server } from "../../../src/types";

vi.setConfig({ testTimeout: 15_000 });

vi.mock("@tauri-apps/plugin-os", () => ({
  platform: vi.fn(() => "linux"),
}));

const SID = "s1";

// The bouncer control connection holds no channels and refuses chats, so its
// list must not offer to add either.
function showServer(fields: Partial<Server>) {
  useStore.setState((state) => ({
    servers: [
      {
        id: SID,
        name: "Example",
        host: "irc.example.com",
        port: 6697,
        channels: [],
        privateChats: [],
        users: [],
        isConnected: true,
        connectionState: "connected",
        ...fields,
      } as Server,
    ],
    messages: {},
    ui: {
      ...state.ui,
      selectedServerId: SID,
      perServerSelections: {
        [SID]: { selectedChannelId: null, selectedPrivateChatId: null },
      },
    },
  }));
  render(<ChannelList />);
}

describe("the add rows in the channel list", () => {
  afterEach(() => useStore.setState({ servers: [], messages: {} }));

  it("are offered on a network", () => {
    showServer({});
    expect(screen.getByText("add channel")).toBeInTheDocument();
    expect(screen.getByText("message someone")).toBeInTheDocument();
  });

  it("are not offered on the bouncer control connection", () => {
    showServer({ isBouncerControl: true });
    expect(screen.queryByText("add channel")).toBeNull();
    expect(screen.queryByText("message someone")).toBeNull();
  });
});
