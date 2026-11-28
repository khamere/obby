import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { BouncerNetworksPanel } from "../../src/components/ui/BouncerNetworksPanel";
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
});
