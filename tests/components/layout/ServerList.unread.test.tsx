import { act, render } from "@testing-library/react";
import { beforeEach, describe, expect, test, vi } from "vitest";
import { ServerList } from "../../../src/components/layout/ServerList";
import {
  muteServer,
  resetMutesForTests,
  unmuteServer,
} from "../../../src/lib/mutes";
import useStore from "../../../src/store";
import type { Server } from "../../../src/types";

vi.setConfig({ testTimeout: 15_000 });

vi.mock("@tauri-apps/plugin-os", () => ({
  platform: vi.fn(() => "linux"),
}));

const server = (id: string, unread: number, mentions = 0): Server => ({
  id,
  name: `Net ${id}`,
  host: `${id}.example`,
  port: 6697,
  channels: [
    {
      id: `${id}-c`,
      name: "#chat",
      isPrivate: false,
      serverId: id,
      unreadCount: unread,
      mentionCount: mentions,
      isMentioned: mentions > 0,
      messages: [],
      users: [],
    },
  ],
  privateChats: [],
  users: [],
  isConnected: true,
  connectionState: "connected",
});

function rows(expanded: boolean) {
  const { container } = render(
    <ServerList expanded={expanded} onToggleExpanded={() => {}} />,
  );
  return (id: string) =>
    container.querySelector(
      `.obby-server-row[aria-label="Net ${id}"]`,
    ) as HTMLElement;
}

describe.each([false, true])(
  "unread marks in the server list (expanded: %s)",
  (expanded) => {
    beforeEach(() => {
      localStorage.clear();
      resetMutesForTests();
      muteServer("s5", null);
      useStore.setState((state) => ({
        servers: [
          server("s1", 2),
          server("s2", 4),
          server("s3", 1, 1),
          server("s4", 0),
          server("s5", 3),
        ],
        bouncers: {},
        ui: { ...state.ui, selectedServerId: "s1" },
      }));
    });

    test("marks a server with plain unread lines and keeps the selected one quiet", () => {
      const row = rows(expanded);
      expect(row("s1").dataset.unread).toBe("unread");
      expect(row("s1").querySelector(".obby-server-unread-dot")).toBeNull();
      expect(row("s2").dataset.unread).toBe("unread");
      const dots = row("s2").querySelectorAll(".obby-server-unread-dot");
      expect(dots).toHaveLength(1);
      expect(dots[0].closest(".obby-server-name")).toBeNull();
    });

    test("lets the mention dot win over the unread dot", () => {
      const row = rows(expanded);
      expect(row("s3").dataset.unread).toBe("mention");
      expect(row("s3").querySelector(".obby-server-unread-dot")).toBeNull();
    });

    test("marks neither a read server nor a muted one, until the mute ends", () => {
      const row = rows(expanded);
      for (const id of ["s4", "s5"]) {
        expect(row(id).hasAttribute("data-unread")).toBe(false);
        expect(row(id).querySelector(".obby-server-unread-dot")).toBeNull();
      }
      act(() => unmuteServer("s5"));
      expect(row("s5").dataset.unread).toBe("unread");
      expect(row("s5").querySelector(".obby-server-unread-dot")).not.toBeNull();
    });
  },
);
