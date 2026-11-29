import { describe, expect, it } from "vitest";
import { buildGotoResults } from "../../../src/components/ui/QuickActions/gotoResults";
import type { QuickActionContext } from "../../../src/components/ui/QuickActions/types";
import useStore from "../../../src/store";
import type { Server } from "../../../src/types";

const server = {
  id: "srv1",
  name: "TestNet",
  channels: [],
  privateChats: [],
} as unknown as Server;

const context = {
  selectedChannel: null,
  selectedPrivateChat: null,
  selectedServerId: "srv1",
  currentUser: null,
  isOperator: false,
  isMemberListVisible: true,
  isChannelListVisible: true,
  notificationVolume: 1,
} as QuickActionContext;

describe("buildGotoResults", () => {
  it("finds a page by words from its title and its keywords", () => {
    useStore.setState({ servers: [server] });
    const ids = buildGotoResults({
      query: "raw log",
      servers: [server],
      channelList: {},
      context,
      ownNick: "me",
      translate: (d) => d.message ?? d.id,
    }).map((r) => r.id);
    expect(ids).toContain("page-raw-log");
  });
});
