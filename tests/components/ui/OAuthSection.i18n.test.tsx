import { i18n } from "@lingui/core";
import { render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { OAuthSection } from "../../../src/components/ui/OAuthSection";
import { messages as deMessages } from "../../../src/locales/de/messages.mjs";
import type { ServerOAuthConfig } from "../../../src/types";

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

const signedIn: ServerOAuthConfig = {
  enabled: true,
  providerLabel: "GitHub",
  issuer: "https://github.com",
  clientId: "abc",
  tokenKind: "opaque",
  serverProvider: "github",
  accessToken: "tok",
};

describe("OAuthSection in the active language", () => {
  beforeEach(() => {
    i18n.load("de", deMessages);
    i18n.activate("de");
  });
  afterEach(() => {
    i18n.activate("en");
  });

  it("translates the provider form, the preset hint and the sign-in state", () => {
    render(<OAuthSection initial={signedIn} onChange={vi.fn()} />);
    for (const english of [
      "OAuth2 / OIDC sign-in",
      "Provider preset",
      "Issuer URL",
      "Token type",
      "Server provider name",
      "Signed in",
      "Sign out",
      "Re-sign in with GitHub",
    ]) {
      expect(screen.queryByText(english)).toBeNull();
    }
    expect(screen.getByText("Anmeldung mit OAuth2 / OIDC")).toBeTruthy();
    expect(screen.getByText("Anbietervorlage")).toBeTruthy();
    expect(screen.getByText(/^Jeder IdP/)).toBeTruthy();
    expect(screen.getByText("Angemeldet")).toBeTruthy();
    expect(screen.getByText("Erneut mit GitHub anmelden")).toBeTruthy();
    expect(screen.getByText("Abmelden")).toBeTruthy();
  });

  it("translates the locked sign-in panel", () => {
    render(
      <OAuthSection
        initial={undefined}
        onChange={vi.fn()}
        locked={{
          providerLabel: "Example",
          issuer: "https://id.example",
          clientId: "abc",
        }}
      />,
    );
    expect(screen.getByText("Nicht angemeldet")).toBeTruthy();
    expect(
      screen.getByText("Von deinem Netzwerkadministrator eingerichtet."),
    ).toBeTruthy();
    expect(
      screen.getByRole("button", { name: "Mit Example anmelden" }),
    ).toBeTruthy();
  });
});
