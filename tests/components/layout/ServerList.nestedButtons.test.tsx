import { fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, test, vi } from "vitest";
import { BouncerServerGroup } from "../../../src/components/layout/BouncerServerGroup";
import { ServerList } from "../../../src/components/layout/ServerList";
import useStore from "../../../src/store";
import type { Server } from "../../../src/types";

// Loading the modules under test takes seconds on a busy machine, longer
// than the default timeout allows.
vi.setConfig({ testTimeout: 15_000 });

vi.mock("@tauri-apps/plugin-os", () => ({
  platform: vi.fn(() => "linux"),
}));

const server = (patch: Partial<Server>): Server => ({
  id: "direct",
  name: "Direct",
  host: "irc.example.com",
  port: 443,
  channels: [],
  privateChats: [],
  users: [],
  isConnected: false,
  connectionState: "disconnected",
  ...patch,
});

const focusableInside = (tile: HTMLElement) =>
  tile.querySelectorAll("button, a[href], input, select, textarea, [tabindex]");

describe("server tiles hold no buttons of their own", () => {
  afterEach(() => {
    useStore.setState({ servers: [], bouncers: {} });
  });

  test("a selected server keeps reconnect, edit and disconnect beside its tile", () => {
    useStore.setState({
      servers: [server({})],
      bouncers: {},
      ui: { ...useStore.getState().ui, selectedServerId: "direct" },
    });
    render(<ServerList expanded={false} onToggleExpanded={() => {}} />);

    const tile = screen.getByRole("button", { name: "Direct" });
    expect(focusableInside(tile)).toHaveLength(0);
    expect(
      screen.getByRole("button", { name: "Reconnect to server" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Edit Server" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Disconnect" }),
    ).toBeInTheDocument();
  });

  test("a selected bouncer network keeps edit and delete beside its tile", () => {
    const control = server({
      id: "bouncer",
      name: "Bouncer",
      isBouncerControl: true,
      isConnected: true,
      connectionState: "connected",
    });
    const network = server({
      id: "net",
      name: "Net",
      bouncerServerId: "bouncer",
      bouncerNetid: "1",
      isConnected: true,
      connectionState: "connected",
    });
    useStore.setState({ servers: [control, network], bouncers: {} });
    const onEdit = vi.fn();
    const onDelete = vi.fn();
    const onSelect = vi.fn();
    render(
      <BouncerServerGroup
        control={control}
        networks={[network]}
        selectedServerId="net"
        shimmeringServers={new Set()}
        isTouchDevice={false}
        onSelect={onSelect}
        onEdit={onEdit}
        onDelete={onDelete}
        onReconnect={vi.fn()}
      />,
    );

    const tile = screen.getByRole("button", { name: "Net" });
    expect(focusableInside(tile)).toHaveLength(0);
    fireEvent.click(screen.getByRole("button", { name: "Edit Server" }));
    fireEvent.click(screen.getByRole("button", { name: "Delete network" }));
    expect(onEdit).toHaveBeenCalledWith("net");
    expect(onDelete).toHaveBeenCalledWith("net");
    expect(onSelect).not.toHaveBeenCalled();
  });
});
