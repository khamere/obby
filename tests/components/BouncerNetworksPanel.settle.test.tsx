import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { BouncerNetworksPanel } from "../../src/components/ui/BouncerNetworksPanel";
import ircClient from "../../src/lib/ircClient";
import useStore from "../../src/store";

vi.mock("../../src/hooks/useIsTouchInput", () => ({
  useIsTouchInput: () => false,
}));

vi.mock("../../src/store", async () => {
  const { create } = await import("zustand");
  return { default: create(() => ({})) };
});

type TestState = Record<string, unknown> & {
  bouncers: Record<string, Record<string, unknown>>;
};

const testStore = useStore as unknown as {
  setState: (patch: Partial<TestState> | ((s: TestState) => unknown)) => void;
  getState: () => TestState;
};

const clearError = () =>
  testStore.setState((s) => ({
    bouncers: { bnc: { ...s.bouncers.bnc, lastError: undefined } },
  }));
const bouncerAddNetwork = vi.fn(clearError);
const bouncerChangeNetwork = vi.fn(clearError);
const bouncerListNetworks = vi.fn();

// Lines as soju sends them, through the client's own parser, which names a
// line without a source after the connection it came on.
const client = ircClient as unknown as {
  servers: Map<string, { id: string; name: string }>;
  handleMessage(data: string, serverId: string): void;
};
client.servers.set("bnc", { id: "bnc", name: "bouncer" });
const receive = (line: string) => act(() => client.handleMessage(line, "bnc"));

const failWith = (subcommand: string, description: string) =>
  act(() =>
    testStore.setState((s) => ({
      bouncers: {
        bnc: {
          ...s.bouncers.bnc,
          lastError: { code: "UNKNOWN_ERROR", subcommand, description },
        },
      },
    })),
  );

function seed({
  notifyEnabled = true,
  listed = true,
  networks = {
    "7": {
      netid: "7",
      attributes: {
        name: "TestNet",
        host: "irc.example.org",
        port: "6697",
        state: "connected",
      },
    },
  } as Record<string, unknown>,
} = {}) {
  testStore.setState({
    servers: [{ id: "bnc", name: "bouncer", isConnected: true }],
    bouncers: {
      bnc: {
        serverId: "bnc",
        supported: true,
        notifyEnabled,
        listed,
        networks,
      },
    },
    ui: { pendingBouncerEdit: null },
    bouncerAddNetwork,
    bouncerChangeNetwork,
    bouncerListNetworks,
    bouncerConnectNetwork: vi.fn(),
    requestDeleteBouncerNetwork: vi.fn(),
    selectServer: vi.fn(),
    consumePendingBouncerEdit: vi.fn(),
  });
}

function editName(value: string) {
  fireEvent.click(screen.getByTestId("bouncer-row-edit-7"));
  fireEvent.change(screen.getByTestId("bouncer-form-name"), {
    target: { value },
  });
  fireEvent.click(screen.getByTestId("bouncer-form-save"));
}

describe("BouncerNetworksPanel waits for the bouncer's answer", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.clearAllMocks();
    seed();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("lets the user fix and save again after the bouncer refuses a change", () => {
    render(<BouncerNetworksPanel bouncerServerId="bnc" />);
    editName("ergo");
    expect(bouncerChangeNetwork).toHaveBeenCalledWith("bnc", "7", {
      name: "ergo",
    });
    expect(screen.getByTestId("bouncer-form-save")).toBeDisabled();

    failWith(
      "CHANGENETWORK",
      'Failed to update network: a network with the name "ergo" already exists',
    );

    expect(screen.getByText(/already exists/)).toBeInTheDocument();
    fireEvent.change(screen.getByTestId("bouncer-form-name"), {
      target: { value: "ergo2" },
    });
    expect(screen.getByTestId("bouncer-form-save")).not.toBeDisabled();
    fireEvent.click(screen.getByTestId("bouncer-form-save"));
    expect(bouncerChangeNetwork).toHaveBeenLastCalledWith("bnc", "7", {
      name: "ergo2",
    });
  });

  it("keeps the form open on a slow link until the bouncer refuses", () => {
    render(<BouncerNetworksPanel bouncerServerId="bnc" />);
    editName("ergo");

    act(() => vi.advanceTimersByTime(2000));
    expect(screen.getByTestId("bouncer-form-name")).toHaveValue("ergo");

    failWith("CHANGENETWORK", "Failed to update network");
    expect(screen.getByText("Failed to update network")).toBeInTheDocument();
    expect(bouncerListNetworks).not.toHaveBeenCalled();
  });

  it("keeps an edit waiting when a delete fails meanwhile", () => {
    render(<BouncerNetworksPanel bouncerServerId="bnc" />);
    editName("Renamed");

    failWith("DELNETWORK", "Failed to delete network");

    expect(screen.queryByText("Failed to delete network")).toBeNull();
    expect(screen.getByTestId("bouncer-form-save")).toBeDisabled();
  });

  it("lets the user save again after deleting from the form of a refused change", () => {
    render(<BouncerNetworksPanel bouncerServerId="bnc" />);
    editName("ergo");
    failWith("CHANGENETWORK", "Failed to update network");

    fireEvent.click(screen.getByTestId("bouncer-form-delete"));
    // Sending the delete clears the stored refusal, and the bouncer refuses
    // the delete too.
    act(clearError);
    failWith("DELNETWORK", "Failed to delete network");

    fireEvent.change(screen.getByTestId("bouncer-form-name"), {
      target: { value: "ergo2" },
    });
    expect(screen.getByTestId("bouncer-form-save")).not.toBeDisabled();
    fireEvent.click(screen.getByTestId("bouncer-form-save"));
    expect(bouncerChangeNetwork).toHaveBeenLastCalledWith("bnc", "7", {
      name: "ergo2",
    });
  });

  it("closes the form when the bouncer acknowledges the change", () => {
    render(<BouncerNetworksPanel bouncerServerId="bnc" />);
    editName("Renamed");

    // The bouncer resends the changed network before it acknowledges the change.
    act(() =>
      testStore.setState((s) => ({
        bouncers: {
          bnc: {
            ...s.bouncers.bnc,
            networks: {
              "7": {
                netid: "7",
                attributes: {
                  name: "Renamed",
                  host: "irc.example.org",
                  port: "6697",
                  state: "connected",
                },
              },
            },
          },
        },
      })),
    );
    expect(screen.getByTestId("bouncer-form-name")).toBeInTheDocument();

    receive("BOUNCER CHANGENETWORK 7");
    expect(screen.queryByTestId("bouncer-form-name")).toBeNull();
    expect(screen.getByText("Renamed")).toBeInTheDocument();
    // The notify capability already brought the changed network.
    expect(bouncerListNetworks).not.toHaveBeenCalled();
  });

  it("asks for the list after an acknowledgement when the bouncer does not notify", () => {
    seed({ notifyEnabled: false });
    render(<BouncerNetworksPanel bouncerServerId="bnc" />);
    editName("Renamed");

    receive("BOUNCER CHANGENETWORK 7");
    expect(screen.queryByTestId("bouncer-form-name")).toBeNull();
    expect(bouncerListNetworks).toHaveBeenCalledWith("bnc");
  });

  it("ignores the acknowledgement of another network", () => {
    render(<BouncerNetworksPanel bouncerServerId="bnc" />);
    editName("Renamed");

    receive("BOUNCER CHANGENETWORK 8");
    expect(screen.getByTestId("bouncer-form-name")).toHaveValue("Renamed");
  });

  it("closes the add form when the bouncer acknowledges the new network", () => {
    render(<BouncerNetworksPanel bouncerServerId="bnc" />);
    fireEvent.click(screen.getByTestId("bouncer-add-network-button"));
    fireEvent.change(screen.getByTestId("bouncer-form-host"), {
      target: { value: "irc.example.net" },
    });
    fireEvent.click(screen.getByTestId("bouncer-form-save"));
    expect(bouncerAddNetwork).toHaveBeenCalled();

    act(() => vi.advanceTimersByTime(2000));
    expect(screen.getByTestId("bouncer-form-host")).toBeInTheDocument();

    receive("BOUNCER ADDNETWORK 8");
    expect(screen.queryByTestId("bouncer-form-host")).toBeNull();
  });

  it("lets the user fix and save again after the bouncer refuses a new network", () => {
    render(<BouncerNetworksPanel bouncerServerId="bnc" />);
    fireEvent.click(screen.getByTestId("bouncer-add-network-button"));
    fireEvent.change(screen.getByTestId("bouncer-form-host"), {
      target: { value: "irc.example.net" },
    });
    fireEvent.click(screen.getByTestId("bouncer-form-save"));
    expect(screen.getByTestId("bouncer-form-save")).toBeDisabled();

    failWith("ADDNETWORK", "Failed to add network");

    expect(screen.getByText("Failed to add network")).toBeInTheDocument();
    expect(screen.getByTestId("bouncer-form-host")).toHaveValue(
      "irc.example.net",
    );
    expect(screen.getByTestId("bouncer-form-save")).not.toBeDisabled();
    fireEvent.click(screen.getByTestId("bouncer-form-save"));
    expect(bouncerAddNetwork).toHaveBeenCalledTimes(2);
  });

  it("shows the other network's values when the edit switches to it", () => {
    seed({
      networks: {
        "7": {
          netid: "7",
          attributes: { name: "TestNet", host: "irc.example.org" },
        },
        "8": {
          netid: "8",
          attributes: { name: "OtherNet", host: "irc.example.com" },
        },
      },
    });
    render(<BouncerNetworksPanel bouncerServerId="bnc" />);
    fireEvent.click(screen.getByTestId("bouncer-row-edit-7"));
    expect(screen.getByTestId("bouncer-form-name")).toHaveValue("TestNet");

    act(() =>
      testStore.setState({
        ui: { pendingBouncerEdit: { bouncerServerId: "bnc", netid: "8" } },
      }),
    );

    expect(screen.getByTestId("bouncer-form-name")).toHaveValue("OtherNet");
    expect(screen.getByTestId("bouncer-form-host")).toHaveValue(
      "irc.example.com",
    );
  });

  it("does not carry an edit over to another bouncer with the same network id", () => {
    const { rerender } = render(<BouncerNetworksPanel bouncerServerId="bnc" />);
    editName("Renamed");
    act(() =>
      testStore.setState((s) => ({
        servers: [
          { id: "bnc", name: "bouncer", isConnected: true },
          { id: "bnc2", name: "other bouncer", isConnected: true },
        ],
        bouncers: {
          ...s.bouncers,
          bnc2: { ...s.bouncers.bnc, serverId: "bnc2" },
        },
      })),
    );

    rerender(<BouncerNetworksPanel bouncerServerId="bnc2" />);
    expect(screen.queryByTestId("bouncer-form-name")).toBeNull();

    fireEvent.click(screen.getByTestId("bouncer-row-edit-7"));
    expect(screen.getByTestId("bouncer-form-name")).toHaveValue("TestNet");
    fireEvent.change(screen.getByTestId("bouncer-form-name"), {
      target: { value: "Other" },
    });
    expect(screen.getByTestId("bouncer-form-save")).not.toBeDisabled();
  });

  it("lets the user save again after saving while the control connection is down", () => {
    testStore.setState({
      servers: [{ id: "bnc", name: "bouncer", isConnected: false }],
    });
    render(<BouncerNetworksPanel bouncerServerId="bnc" />);
    editName("Renamed");

    act(() =>
      testStore.setState({
        servers: [{ id: "bnc", name: "bouncer", isConnected: true }],
      }),
    );

    expect(screen.getByTestId("bouncer-form-name")).toHaveValue("Renamed");
    expect(screen.getByTestId("bouncer-form-save")).not.toBeDisabled();
  });

  it("lets the user save again after the control connection drops", () => {
    render(<BouncerNetworksPanel bouncerServerId="bnc" />);
    editName("Renamed");
    expect(screen.getByTestId("bouncer-form-save")).toBeDisabled();

    act(() =>
      testStore.setState({
        servers: [{ id: "bnc", name: "bouncer", isConnected: false }],
      }),
    );
    act(() =>
      testStore.setState({
        servers: [{ id: "bnc", name: "bouncer", isConnected: true }],
      }),
    );

    expect(screen.getByTestId("bouncer-form-name")).toHaveValue("Renamed");
    expect(screen.getByTestId("bouncer-form-save")).not.toBeDisabled();
  });
});
