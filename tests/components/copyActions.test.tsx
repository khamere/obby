import { fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ChannelContextMenu } from "../../src/components/layout/ChannelContextMenu";
import RawLogPage from "../../src/components/pages/RawLogPage";
import E2EEVerifyModal from "../../src/components/ui/E2EEVerifyModal";
import ExternalLinkWarningModal from "../../src/components/ui/ExternalLinkWarningModal";
import InvitationsPanel from "../../src/components/ui/InvitationsPanel";
import { processMarkdownInText } from "../../src/lib/ircUtils";
import useStore from "../../src/store";

// A web build served over plain http from another host has no
// navigator.clipboard, and a secure context can still refuse the write; every
// copy control must survive both and claim success only for a real copy.
type ClipboardMode = "missing" | "refused" | "works";

let written: string[] = [];
let uncaught: unknown[] = [];

const onWindowError = (event: ErrorEvent) => {
  uncaught.push(event.error ?? event.message);
  event.preventDefault();
};
const onUnhandled = (reason: unknown) => {
  uncaught.push(reason);
};

// A plain function, since a spy would attach its own handler to the returned
// promise and hide a rejection the component leaves unhandled.
const useClipboard = (mode: ClipboardMode) => {
  const writeText = async (text: string) => {
    if (mode === "refused") {
      throw new DOMException("Write permission denied.", "NotAllowedError");
    }
    written.push(text);
  };
  vi.stubGlobal("navigator", {
    ...navigator,
    clipboard: mode === "missing" ? undefined : { writeText },
  });
};

const click = (element: Element) => {
  try {
    fireEvent.click(element);
  } catch (error) {
    uncaught.push(error);
  }
};

// Lets the clipboard promise settle and Node report any rejection nobody handled.
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

beforeEach(() => {
  written = [];
  uncaught = [];
  window.addEventListener("error", onWindowError);
  process.on("unhandledRejection", onUnhandled);
  vi.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(() => {
  window.removeEventListener("error", onWindowError);
  process.off("unhandledRejection", onUnhandled);
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("copy controls without a usable clipboard", () => {
  it.each<ClipboardMode>(["missing", "refused"])(
    "the external link dialog stays usable and shows no tick (%s)",
    async (mode) => {
      useClipboard(mode);
      render(
        <ExternalLinkWarningModal
          isOpen
          url="https://example.com/page"
          onConfirm={() => {}}
          onCancel={() => {}}
        />,
      );
      click(screen.getByRole("button", { name: "Copy URL" }));
      await settle();
      expect(uncaught).toEqual([]);
      expect(screen.queryByRole("button", { name: "Copied" })).toBeNull();
    },
  );

  it("the external link dialog shows a tick after a real copy", async () => {
    useClipboard("works");
    render(
      <ExternalLinkWarningModal
        isOpen
        url="https://example.com/page"
        onConfirm={() => {}}
        onCancel={() => {}}
      />,
    );
    click(screen.getByRole("button", { name: "Copy URL" }));
    await settle();
    expect(written).toEqual(["https://example.com/page"]);
    expect(screen.getByRole("button", { name: "Copied" })).toBeTruthy();
  });

  it.each<ClipboardMode>(["missing", "refused"])(
    "the fingerprint dialog stays usable and shows no tick (%s)",
    async (mode) => {
      useClipboard(mode);
      useStore.setState({
        e2eeSessions: {
          "server1:alice": {
            status: "established",
            scheme: "obby",
            verified: false,
            peerFingerprint: "AAAA BBBB",
          },
        },
      } as never);
      render(
        <E2EEVerifyModal
          isOpen
          onClose={() => {}}
          serverId="server1"
          nick="alice"
        />,
      );
      click(screen.getByRole("button", { name: "Copy fingerprint" }));
      await settle();
      expect(uncaught).toEqual([]);
      expect(screen.queryByRole("button", { name: "Copied" })).toBeNull();
    },
  );

  it.each<ClipboardMode>(["missing", "refused"])(
    "the network log copy button does not throw (%s)",
    async (mode) => {
      useClipboard(mode);
      useStore.setState({
        rawLog: {
          server1: [
            { timestamp: 0, direction: "rx", line: "PING :x" } as never,
          ],
        },
      } as never);
      render(<RawLogPage page={{ kind: "rawLog", serverId: "server1" }} />);
      click(screen.getByRole("button", { name: "Copy all" }));
      await settle();
      expect(uncaught).toEqual([]);
    },
  );

  it.each<ClipboardMode>(["missing", "refused"])(
    "an invitation link shows no Copied label (%s)",
    async (mode) => {
      useClipboard(mode);
      useStore.setState({
        servers: [
          {
            id: "server1",
            name: "Test",
            host: "irc.test",
            port: 6697,
            channels: [],
            privateChats: [],
            isConnected: true,
            capabilities: ["obby.world/invitation"],
          },
        ],
        loadInvitations: () => {},
        inviteLinks: {
          server1: {
            loading: false,
            entries: [
              {
                shareId: "s1",
                channel: "#chan",
                createdAt: "2026-01-01T00:00:00Z",
                redeemCount: 0,
                url: "https://invite.example/s1",
              },
            ],
          },
        },
      } as never);
      render(<InvitationsPanel serverId="server1" />);
      click(screen.getByTitle("Copy link"));
      await settle();
      expect(uncaught).toEqual([]);
      expect(screen.queryByText("Copied")).toBeNull();
    },
  );

  it("an invitation link shows Copied after a real copy", async () => {
    useClipboard("works");
    useStore.setState({
      servers: [
        {
          id: "server1",
          name: "Test",
          host: "irc.test",
          port: 6697,
          channels: [],
          privateChats: [],
          isConnected: true,
          capabilities: ["obby.world/invitation"],
        },
      ],
      loadInvitations: () => {},
      inviteLinks: {
        server1: {
          loading: false,
          entries: [
            {
              shareId: "s1",
              createdAt: "2026-01-01T00:00:00Z",
              redeemCount: 0,
              url: "https://invite.example/s1",
            },
          ],
        },
      },
    } as never);
    render(<InvitationsPanel serverId="server1" />);
    click(screen.getByTitle("Copy link"));
    await settle();
    expect(written).toEqual(["https://invite.example/s1"]);
    expect(screen.getByText("Copied")).toBeTruthy();
  });

  it.each<ClipboardMode>(["missing", "refused"])(
    "a code block copy button marks the failure instead of throwing (%s)",
    async (mode) => {
      useClipboard(mode);
      const { container } = render(
        <div>{processMarkdownInText("```\nmake test\n```", false, true)}</div>,
      );
      const button = container.querySelector(".copy-button") as HTMLElement;
      click(button);
      await settle();
      expect(uncaught).toEqual([]);
      expect(button.style.color).toBe("rgb(239, 68, 68)");
    },
  );

  it("a code block copy button copies the code", async () => {
    useClipboard("works");
    const { container } = render(
      <div>{processMarkdownInText("```\nmake test\n```", false, true)}</div>,
    );
    const button = container.querySelector(".copy-button") as HTMLElement;
    click(button);
    await settle();
    expect(written).toEqual(["make test"]);
    expect(button.style.color).toBe("rgb(16, 185, 129)");
  });

  it("copying a channel name from its menu leaves no unhandled rejection", async () => {
    useClipboard("refused");
    const anchor = document.createElement("button");
    document.body.appendChild(anchor);
    render(
      <ChannelContextMenu
        serverId="server1"
        channel={{
          id: "channel1",
          name: "#general",
          isPrivate: false,
          serverId: "server1",
          unreadCount: 0,
          isMentioned: false,
          messages: [],
          users: [],
        }}
        anchor={anchor}
        onClose={() => {}}
        onInvite={() => {}}
        onOpenSettings={() => {}}
        onNewFolder={() => {}}
      />,
    );
    click(screen.getByRole("menuitem", { name: /copy channel name/i }));
    await settle();
    expect(uncaught).toEqual([]);
  });
});
