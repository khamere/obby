import { fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { TopicModal } from "../../src/components/ui/TopicModal";
import ircClient from "../../src/lib/ircClient";
import type { Channel, User } from "../../src/types";

vi.mock("@tauri-apps/plugin-os", () => ({
  platform: vi.fn().mockResolvedValue("linux"),
}));

const op: User = { id: "u1", username: "op", isOnline: true, status: "@" };

const channel: Channel = {
  id: "c1",
  name: "#topic",
  topic: "old",
  isPrivate: false,
  serverId: "s1",
  unreadCount: 0,
  isMentioned: false,
  messages: [],
  users: [op],
  metadata: {},
};

afterEach(() => {
  vi.restoreAllMocks();
});

describe("TopicModal save", () => {
  it("sends a topic typed over several lines as one TOPIC line", () => {
    const sendRaw = vi.spyOn(ircClient, "sendRaw").mockImplementation(() => {});
    render(
      <TopicModal
        isOpen
        onClose={() => {}}
        channel={channel}
        serverId="s1"
        currentUser={op}
      />,
    );

    fireEvent.change(screen.getByPlaceholderText("Set a topic…"), {
      target: { value: "one\ntwo\r\nQUIT :bye" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    expect(sendRaw.mock.calls).toEqual([
      ["s1", "TOPIC #topic :one two QUIT :bye"],
    ]);
  });
});
