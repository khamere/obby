import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { BouncerDisconnectConfirmModal } from "../../src/components/ui/BouncerDisconnectConfirmModal";
import {
  hasParkedNetworkHistory,
  hasSavedHistory,
} from "../../src/store/handlers/history";

const confirmDisconnectBouncer = vi.fn();

const state = {
  servers: [{ id: "bnc", name: "bouncer", isBouncerControl: true }],
  ui: { disconnectConfirmTarget: "bnc" },
  cancelDeleteServer: vi.fn(),
  confirmDisconnectBouncer,
};

vi.mock("../../src/store", () => ({
  default: (selector: (s: typeof state) => unknown) => selector(state),
  // A network of the bouncer that is turned off, so it has no row in the store.
  loadSavedServers: () => [
    { id: "bnc" },
    { id: "turned-off", bouncerServerId: "bnc", bouncerNetid: "3" },
  ],
}));

vi.mock("../../src/store/handlers/history", () => ({
  hasSavedHistory: vi.fn(),
  hasParkedNetworkHistory: vi.fn(),
}));

describe("BouncerDisconnectConfirmModal", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(hasSavedHistory).mockResolvedValue(false);
    vi.mocked(hasParkedNetworkHistory).mockResolvedValue(false);
  });

  it("offers to delete the history of a turned-off network", async () => {
    vi.mocked(hasSavedHistory).mockImplementation(
      async (id) => id === "turned-off",
    );
    render(<BouncerDisconnectConfirmModal />);

    fireEvent.click(await screen.findByRole("checkbox"));
    fireEvent.click(screen.getByRole("button", { name: "Disconnect" }));
    expect(confirmDisconnectBouncer).toHaveBeenCalledExactlyOnceWith(true);
  });

  it("offers to delete the history the bouncer's deleted networks left", async () => {
    vi.mocked(hasParkedNetworkHistory).mockResolvedValue(true);
    render(<BouncerDisconnectConfirmModal />);

    expect(await screen.findByRole("checkbox")).not.toBeChecked();
    expect(hasParkedNetworkHistory).toHaveBeenCalledWith(state.servers[0]);
  });

  it("stays quiet when nothing of the bouncer is saved", async () => {
    render(<BouncerDisconnectConfirmModal />);

    await waitFor(() => expect(hasParkedNetworkHistory).toHaveBeenCalled());
    expect(screen.queryByRole("checkbox")).not.toBeInTheDocument();
  });
});
