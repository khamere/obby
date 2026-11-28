import { i18n } from "@lingui/core";
import { render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { BouncerNetworksPanel } from "../../src/components/ui/BouncerNetworksPanel";
import { messages as deMessages } from "../../src/locales/de/messages.mjs";

const state = {
  servers: [{ id: "bnc", name: "bouncer", isConnected: true }],
  bouncers: {
    bnc: {
      serverId: "bnc",
      supported: true,
      notifyEnabled: true,
      listed: true,
      networks: {
        "7": { netid: "7", attributes: { name: "One", state: "connected" } },
        "8": { netid: "8", attributes: { name: "Two", state: "disconnected" } },
      },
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
  default: (selector: (s: typeof state) => unknown) => selector(state),
}));

describe("BouncerNetworksPanel strings", () => {
  afterEach(() => {
    i18n.activate("en");
  });

  it("translates the network states and the network count", () => {
    i18n.load("de", deMessages);
    i18n.activate("de");
    render(<BouncerNetworksPanel bouncerServerId="bnc" />);

    expect(screen.getAllByText("Verbunden").length).toBeGreaterThan(0);
    expect(screen.getAllByText("Getrennt").length).toBeGreaterThan(0);
    expect(
      screen.getByText("2 Netzwerke — wähle eines zum Beitreten"),
    ).toBeTruthy();
  });

  it("counts the networks in English", () => {
    render(<BouncerNetworksPanel bouncerServerId="bnc" />);
    expect(screen.getByText("2 networks — pick one to join")).toBeTruthy();
  });
});
