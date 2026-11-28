import { render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { ChannelList } from "../../../src/components/layout/ChannelList";
import useStore from "../../../src/store";
import type { Server } from "../../../src/types";

const server: Server = {
  id: "srv-stalled",
  name: "Stalled",
  host: "irc.example.com",
  port: 6697,
  channels: [],
  privateChats: [],
  users: [],
  isConnected: true,
  connectionState: "connected",
};

function showServer(overrides: Partial<Server>) {
  useStore.setState((state) => ({
    servers: [{ ...server, ...overrides }],
    ui: { ...state.ui, selectedServerId: server.id },
  }));
  render(<ChannelList />);
}

const headerSpinner = () =>
  screen
    .queryAllByRole("status", { name: "Connecting" })
    .find((el) => el.closest("h1"));

describe("ChannelList header connection state", () => {
  afterEach(() => {
    useStore.setState((state) => ({
      servers: [],
      ui: { ...state.ui, selectedServerId: null },
    }));
  });

  it("spins while the socket is open but the server has not welcomed us", () => {
    showServer({ isRegistered: false });
    expect(headerSpinner()).toBeDefined();
  });

  it("stops spinning once the server has welcomed us", () => {
    showServer({ isRegistered: true });
    expect(headerSpinner()).toBeUndefined();
  });

  it("spins while a reconnect is pending", () => {
    showServer({
      isConnected: false,
      connectionState: "reconnecting",
      isRegistered: false,
    });
    expect(headerSpinner()).toBeDefined();
  });
});
