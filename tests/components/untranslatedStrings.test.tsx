import { i18n } from "@lingui/core";
import { render, screen } from "@testing-library/react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LoadingSpinner } from "../../src/components/ui/LoadingSpinner";
import { TopicModal } from "../../src/components/ui/TopicModal";
import { renderMarkdown } from "../../src/lib/ircUtils";
import { messages as deMessages } from "../../src/locales/de/messages.mjs";
import type { Channel, User } from "../../src/types";

// The shared mock renders the English source, so here Trans and useLingui
// translate through the active catalog as the app does.
vi.mock("@lingui/react", async (importOriginal) => {
  const { createElement, Fragment } = await import("react");
  const original = await importOriginal<object>();
  type Descriptor = Parameters<typeof i18n._>[0];
  return {
    ...original,
    Trans: (descriptor: Descriptor) =>
      createElement(Fragment, null, i18n._(descriptor)),
    useLingui: () => ({
      i18n,
      _: (descriptor: Descriptor) => i18n._(descriptor),
    }),
  };
});

vi.mock("@tauri-apps/plugin-os", () => ({
  platform: vi.fn().mockResolvedValue("linux"),
}));

const viewer: User = { id: "u1", username: "viewer", isOnline: true };

describe("strings shown in the active language", () => {
  beforeEach(() => {
    i18n.load("de", deMessages);
    i18n.activate("de");
  });
  afterEach(() => {
    i18n.activate("en");
  });

  it("translates the loading spinner's default text", () => {
    render(<LoadingSpinner />);
    expect(screen.getByText("Wird geladen…")).toBeTruthy();
  });

  it("translates the empty topic", () => {
    const channel = {
      id: "c1",
      name: "#empty",
      topic: "",
      isPrivate: false,
      serverId: "s1",
      unreadCount: 0,
      isMentioned: false,
      messages: [],
      users: [viewer],
      metadata: {},
    } as Channel;
    render(
      <TopicModal
        isOpen
        onClose={() => {}}
        channel={channel}
        serverId="s1"
        currentUser={viewer}
      />,
    );
    expect(screen.getByText("Kein Thema gesetzt")).toBeTruthy();
  });

  it("translates the copy button on code", () => {
    const html = renderToStaticMarkup(
      renderMarkdown("use `foo()` and\n```\nbar\n```") as React.ReactElement,
    );
    expect(html).not.toContain("Copy to clipboard");
    expect(html).toContain('title="Kopieren"');
  });
});
