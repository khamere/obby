import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, test, vi } from "vitest";
import { BouncerServerGroup } from "../../../src/components/layout/BouncerServerGroup";
import { ServerList } from "../../../src/components/layout/ServerList";
import { BouncerNetworkForm } from "../../../src/components/ui/BouncerNetworkForm";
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

const control = connected({
  id: "bouncer",
  name: "soju",
  isBouncerControl: true,
});
const network = connected({
  id: "network",
  name: "Network",
  bouncerServerId: "bouncer",
  bouncerNetid: "1",
});

// Hover rules reach neither the keyboard nor touch, so a hidden action must
// also appear when focus reaches its tile.
const SHOWN_ON_FOCUS = [
  "group-focus-visible:opacity-100",
  "has-[:focus-visible]:opacity-100",
];

function Group({
  selectedServerId,
  touch = false,
}: {
  selectedServerId: string;
  touch?: boolean;
}) {
  return (
    <BouncerServerGroup
      control={control}
      networks={[network]}
      selectedServerId={selectedServerId}
      shimmeringServers={new Set()}
      isTouchDevice={touch}
      onSelect={vi.fn()}
      onEdit={vi.fn()}
      onDelete={vi.fn()}
      onReconnect={vi.fn()}
    />
  );
}

describe("server tile actions", () => {
  afterEach(() => {
    vi.useRealTimers();
    useStore.setState((state) => ({
      servers: [],
      ui: { ...state.ui, selectedServerId: null },
    }));
  });

  test("Edit and Disconnect on a server tile show when focus reaches the tile", () => {
    useStore.setState((state) => ({
      servers: [connected({})],
      bouncers: {},
      ui: { ...state.ui, selectedServerId: "direct" },
    }));
    render(<ServerList expanded={false} onToggleExpanded={() => {}} />);
    const actions = screen.getByTitle("Edit Server").parentElement;
    expect(actions).toContainElement(screen.getByTitle("Disconnect"));
    for (const name of SHOWN_ON_FOCUS) expect(actions).toHaveClass(name);
  });

  test("Edit and Delete on a bouncer network tile show when focus reaches the tile", () => {
    useStore.setState({ servers: [control, network], bouncers: {} });
    render(<Group selectedServerId="network" />);
    const actions = screen.getByTitle("Edit Server").parentElement;
    expect(actions).toContainElement(screen.getByTitle("Delete network"));
    for (const name of SHOWN_ON_FOCUS) expect(actions).toHaveClass(name);
  });

  test("the accent colour button shows when it takes keyboard focus", () => {
    useStore.setState({ servers: [control, network], bouncers: {} });
    render(<Group selectedServerId="network" />);
    expect(
      screen.getByRole("button", { name: "Change accent color" }),
    ).toHaveClass("focus-visible:opacity-100");
  });

  test("on touch the accent colour is offered in the bouncer's sheet", () => {
    vi.useFakeTimers();
    useStore.setState({ servers: [control, network], bouncers: {} });
    render(<Group selectedServerId="bouncer" touch />);
    expect(
      screen.queryByRole("button", { name: "Change accent color" }),
    ).toBeNull();

    const picker = screen.getByLabelText("Change accent color");
    const opened = vi.fn();
    picker.addEventListener("click", opened);

    const row = screen.getByRole("button", { name: "Bouncer: soju" });
    fireEvent.touchStart(row, { touches: [{ clientX: 10, clientY: 10 }] });
    act(() => vi.advanceTimersByTime(1000));
    fireEvent.click(
      screen.getByRole("button", { name: "Change accent color" }),
    );
    expect(opened).toHaveBeenCalledTimes(1);
  });
});

describe("bouncer network transport toggle", () => {
  test("tells assistive technology whether TLS is on", () => {
    render(<BouncerNetworkForm onSave={vi.fn()} onCancel={vi.fn()} />);
    const toggle = screen.getByTestId("bouncer-form-tls");
    expect(toggle).toHaveAccessibleName("TLS");
    expect(toggle).toHaveAttribute("aria-pressed", "true");
    fireEvent.click(toggle);
    expect(toggle).toHaveAccessibleName("TLS");
    expect(toggle).toHaveAttribute("aria-pressed", "false");
  });
});
