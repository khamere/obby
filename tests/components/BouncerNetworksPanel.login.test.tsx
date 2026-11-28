import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { BouncerNetworksPanel } from "../../src/components/ui/BouncerNetworksPanel";

let isTouch = false;
vi.mock("../../src/hooks/useIsTouchInput", () => ({
  useIsTouchInput: () => isTouch,
}));

const editConnection = vi.fn();
vi.mock("../../src/components/layout/NetworkMenu", () => ({
  editConnection: (...args: unknown[]) => editConnection(...args),
}));

let state: Record<string, unknown> = {};
vi.mock("../../src/store", () => ({
  default: (selector: (s: typeof state) => unknown) => selector(state),
}));

// A bouncer acknowledges its network capabilities before it checks the login,
// so the panel shows up for a connection the bouncer then turns away.
function seed(server: Record<string, unknown>) {
  state = {
    servers: [{ id: "bnc", name: "bouncer", ...server }],
    bouncers: {
      bnc: {
        serverId: "bnc",
        supported: true,
        notifyEnabled: true,
        listed: false,
        networks: {},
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
}

describe("BouncerNetworksPanel without a login", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    isTouch = false;
  });

  it("gives the login button a full touch target on a touch screen", () => {
    isTouch = true;
    seed({ isConnected: false, loginRefused: true });
    render(<BouncerNetworksPanel bouncerServerId="bnc" />);

    expect(screen.getByRole("button", { name: /Log in again/ })).toHaveClass(
      "min-h-11",
    );
  });

  it("asks the user to log in instead of loading forever", () => {
    seed({
      isConnected: false,
      connectionState: "disconnected",
      loginRefused: true,
    });
    render(<BouncerNetworksPanel bouncerServerId="bnc" />);

    expect(
      screen.queryByText("Loading networks from your bouncer…"),
    ).toBeNull();
    expect(
      screen.getByText(
        "The server refused your login. Fix your account name or password to connect",
      ),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByText("Log in again"));
    expect(editConnection).toHaveBeenCalledWith("bnc", "auth");
  });

  it("shows the loading state while the login is under way", () => {
    seed({ isConnected: true, connectionState: "connected" });
    render(<BouncerNetworksPanel bouncerServerId="bnc" />);

    expect(
      screen.getByText("Loading networks from your bouncer…"),
    ).toBeInTheDocument();
  });
});
