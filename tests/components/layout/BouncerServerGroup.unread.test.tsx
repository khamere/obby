import { render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { BouncerServerGroup } from "../../../src/components/layout/BouncerServerGroup";
import { resetMutesForTests } from "../../../src/lib/mutes";
import useStore from "../../../src/store";
import type { Server } from "../../../src/types";

const base = (id: string, unread: number, mentions = 0): Server => ({
  id,
  name: id,
  host: "soju.example",
  port: 443,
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
const control: Server = { ...base("ctl", 0), isBouncerControl: true };
const network = (id: string, unread: number, mentions = 0): Server => ({
  ...base(id, unread, mentions),
  bouncerServerId: "ctl",
  bouncerNetid: id,
});

function renderGroup(networks: Server[], selectedServerId: string | null) {
  const { container } = render(
    <BouncerServerGroup
      control={control}
      networks={networks}
      selectedServerId={selectedServerId}
      shimmeringServers={new Set()}
      isTouchDevice={false}
      onSelect={vi.fn()}
      onEdit={vi.fn()}
      onDelete={vi.fn()}
      onReconnect={vi.fn()}
    />,
  );
  const group = container.querySelector(".obby-bouncer-group") as HTMLElement;
  const groupDot = () =>
    [...group.children].find((c) =>
      c.classList.contains("obby-server-unread-dot"),
    );
  const row = (id: string) =>
    container.querySelector(
      `.obby-server-row[aria-label="${id}"]`,
    ) as HTMLElement;
  return { group, groupDot, row };
}

describe("unread marks in a bouncer group", () => {
  beforeEach(() => {
    localStorage.clear();
    resetMutesForTests();
    useStore.setState({ servers: [], bouncers: {} });
  });
  afterEach(() => useStore.setState({ servers: [], bouncers: {} }));

  test("marks the network and the group while no member is selected", () => {
    const { group, groupDot, row } = renderGroup(
      [network("n1", 2), network("n2", 0)],
      null,
    );
    expect(row("n1").dataset.unread).toBe("unread");
    expect(row("n1").querySelector(".obby-server-unread-dot")).not.toBeNull();
    expect(row("n2").hasAttribute("data-unread")).toBe(false);
    expect(group.dataset.unread).toBe("unread");
    expect(groupDot()).toBeDefined();
  });

  test("hides the group dot while a member is selected", () => {
    const { group, groupDot, row } = renderGroup(
      [network("n1", 2), network("n2", 0)],
      "n2",
    );
    expect(groupDot()).toBeUndefined();
    expect(group.dataset.unread).toBe("unread");
    expect(row("n1").querySelector(".obby-server-unread-dot")).not.toBeNull();
  });

  test("lets a mention win in the group", () => {
    const { group, groupDot } = renderGroup(
      [network("n1", 2, 1), network("n2", 0)],
      null,
    );
    expect(group.dataset.unread).toBe("mention");
    expect(groupDot()).toBeUndefined();
  });
});
