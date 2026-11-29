import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { v5 as uuidv5 } from "uuid";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { BouncerNetworksPanel } from "../../src/components/ui/BouncerNetworksPanel";

let isTouch = false;
vi.mock("../../src/hooks/useIsTouchInput", () => ({
  useIsTouchInput: () => isTouch,
}));

const state = {
  servers: [{ id: "bnc", name: "bouncer", isConnected: true }] as Array<{
    id: string;
    name: string;
    isConnected: boolean;
  }>,
  bouncers: {
    bnc: {
      serverId: "bnc",
      supported: true,
      notifyEnabled: true,
      listed: true,
      networks: { "7": { netid: "7", attributes: { name: "TestNet" } } },
    },
  },
  ui: { pendingBouncerEdit: null },
  bouncerAddNetwork: vi.fn(),
  bouncerChangeNetwork: vi.fn(),
  bouncerConnectNetwork: vi.fn(),
  bouncerListNetworks: vi.fn(),
  requestDeleteBouncerNetwork: vi.fn(),
  selectServer: vi.fn(),
  consumePendingBouncerEdit: vi.fn(),
};

vi.mock("../../src/store", () => ({
  default: Object.assign(
    (selector: (s: typeof state) => unknown) => selector(state),
    { getState: () => state },
  ),
}));

const CHILD = uuidv5("bnc:7", "6ba7b810-9dad-11d1-80b4-00c04fd430c8");

describe("BouncerNetworksPanel row actions", () => {
  beforeEach(() => {
    isTouch = false;
    state.servers = [{ id: "bnc", name: "bouncer", isConnected: true }];
    state.selectServer.mockReset();
    state.bouncerConnectNetwork.mockReset();
  });

  it("shows the delete at finger size on touch", () => {
    isTouch = true;
    render(<BouncerNetworksPanel bouncerServerId="bnc" />);

    const action = screen.getByTestId("bouncer-row-delete-7");
    expect(action).toHaveClass("w-11", "h-11");
    expect(action).not.toHaveClass("opacity-0");
  });

  it("reveals the delete on keyboard focus with a mouse", () => {
    render(<BouncerNetworksPanel bouncerServerId="bnc" />);

    expect(screen.getByTestId("bouncer-row-delete-7")).toHaveClass(
      "opacity-0",
      "group-hover:opacity-100",
      "focus-visible:opacity-100",
    );
  });

  it("opens the network it connected", async () => {
    state.bouncerConnectNetwork.mockImplementation(async () => {
      state.servers = [
        ...state.servers,
        { id: CHILD, name: "TestNet", isConnected: false },
      ];
    });
    render(<BouncerNetworksPanel bouncerServerId="bnc" />);

    fireEvent.click(screen.getByTestId("bouncer-row-connect-7"));

    await waitFor(() =>
      expect(state.selectServer).toHaveBeenCalledWith(CHILD, {
        clearSelection: true,
      }),
    );
  });

  it("opens nothing when the network is removed while it connects", async () => {
    state.bouncerConnectNetwork.mockResolvedValue(undefined);
    render(<BouncerNetworksPanel bouncerServerId="bnc" />);

    fireEvent.click(screen.getByTestId("bouncer-row-connect-7"));

    await waitFor(() =>
      expect(state.bouncerConnectNetwork).toHaveBeenCalledWith("bnc", "7"),
    );
    await Promise.resolve();
    expect(state.selectServer).not.toHaveBeenCalled();
  });
});
