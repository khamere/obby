import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ChannelList } from "../../../src/components/layout/ChannelList";
import useStore from "../../../src/store";
import type { Server } from "../../../src/types";

vi.setConfig({ testTimeout: 15_000 });

vi.mock("@tauri-apps/plugin-os", () => ({
  platform: vi.fn(() => "linux"),
}));

const SID = "s1";

describe("tapping a private chat in the narrow layout", () => {
  beforeEach(() => {
    useStore.setState((state) => ({
      servers: [
        {
          id: SID,
          name: "Example",
          host: "irc.example.com",
          port: 6697,
          channels: [],
          privateChats: [
            {
              id: "pc1",
              username: "alice",
              serverId: SID,
              unreadCount: 0,
              isMentioned: false,
            },
          ],
          users: [],
          isConnected: true,
          connectionState: "connected",
        } as Server,
      ],
      messages: {},
      ui: {
        ...state.ui,
        isNarrowView: true,
        mobileViewActiveColumn: "serverList",
        selectedServerId: SID,
        perServerSelections: {
          [SID]: { selectedChannelId: null, selectedPrivateChatId: null },
        },
      },
    }));
  });
  afterEach(() =>
    act(() =>
      useStore.setState((state) => ({
        servers: [],
        messages: {},
        ui: { ...state.ui, isNarrowView: false },
      })),
    ),
  );

  it("opens the chat on every tap after going back to the list", () => {
    render(<ChannelList />);
    for (let tap = 1; tap <= 4; tap++) {
      fireEvent.click(screen.getByText("alice"));
      expect(useStore.getState().ui.mobileViewActiveColumn, `tap ${tap}`).toBe(
        "chatView",
      );
      act(() => useStore.getState().setMobileViewActiveColumn("serverList"));
    }
  });
});
