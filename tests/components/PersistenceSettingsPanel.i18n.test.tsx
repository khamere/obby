import { i18n } from "@lingui/core";
import { render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { PersistenceSettingsPanel } from "../../src/components/ui/PersistenceSettingsPanel";
import { messages as deMessages } from "../../src/locales/de/messages.mjs";

// The shared mock renders the English source, so here Trans and useLingui
// translate through the active catalog as the app does.
vi.mock("@lingui/react", async (importOriginal) => {
  const { createElement, Fragment } = await import("react");
  type Descriptor = Parameters<typeof i18n._>[0];
  return {
    ...(await importOriginal<object>()),
    Trans: (descriptor: Descriptor) =>
      createElement(Fragment, null, i18n._(descriptor)),
    useLingui: () => ({
      i18n,
      _: (descriptor: Descriptor) => i18n._(descriptor),
    }),
  };
});

vi.mock("../../src/lib/ircClient", () => ({
  default: { persistenceGet: vi.fn(), on: vi.fn(), deleteHook: vi.fn() },
}));

const state = {
  servers: [
    {
      id: "s1",
      account: "me",
      capabilities: ["draft/persistence"],
      isConnected: true,
      persistencePreference: "ON",
      persistenceEffective: "ON",
    },
  ],
};

vi.mock("../../src/store", () => ({
  default: (selector: (s: typeof state) => unknown) => selector(state),
}));

describe("PersistenceSettingsPanel", () => {
  afterEach(() => {
    i18n.activate("en");
  });

  it("shows its heading, state and choices in the active language", () => {
    i18n.load("de", deMessages);
    i18n.activate("de");
    render(<PersistenceSettingsPanel serverId="s1" />);

    for (const text of [
      "Sitzung beibehalten",
      "Derzeit an",
      "In Kanälen bleiben",
      "Beim Trennen verlassen",
      "Server-Standard verwenden",
      "Aktuell",
    ]) {
      expect(screen.getByText(text)).toBeTruthy();
    }
  });
});
