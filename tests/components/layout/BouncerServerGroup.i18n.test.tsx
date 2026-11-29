import { i18n } from "@lingui/core";
import { render } from "@testing-library/react";
import { afterEach, describe, expect, test, vi } from "vitest";
import { BouncerServerGroup } from "../../../src/components/layout/BouncerServerGroup";
import { messages as frMessages } from "../../../src/locales/fr/messages.mjs";
import type { Server } from "../../../src/types";

// The shared mock answers useLingui with the English source, so here it
// translates through the active catalog as the app does.
vi.mock("@lingui/react", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useLingui: () => ({
    i18n,
    _: (descriptor: Parameters<typeof i18n._>[0]) => i18n._(descriptor),
  }),
}));

const control: Server = {
  id: "i18n-parent",
  name: "soju",
  host: "soju.example",
  port: 443,
  channels: [],
  privateChats: [],
  users: [],
  isConnected: true,
};

describe("bouncer tile name", () => {
  afterEach(() => {
    i18n.activate("en");
  });

  test("translates the bouncer prefix on the visible name", () => {
    i18n.load("fr", frMessages);
    i18n.activate("fr");
    render(
      <BouncerServerGroup
        control={control}
        networks={[]}
        selectedServerId={null}
        shimmeringServers={new Set()}
        isTouchDevice={false}
        onSelect={vi.fn()}
        onEdit={vi.fn()}
        onDelete={vi.fn()}
        onReconnect={vi.fn()}
      />,
    );
    const names = Array.from(
      document.querySelectorAll(".obby-server-name"),
    ).map((el) => el.textContent);
    expect(names).toContain("Bouncer : soju");
  });
});
