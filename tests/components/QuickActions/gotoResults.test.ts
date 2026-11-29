import { i18n } from "@lingui/core";
import { describe, expect, it } from "vitest";
import { buildGotoResults } from "../../../src/components/ui/QuickActions/gotoResults";
import { settingsSectionTitle } from "../../../src/components/ui/QuickActions/pageTargets";
import type { QuickActionContext } from "../../../src/components/ui/QuickActions/types";
import type { SettingSearchResult } from "../../../src/lib/settings/types";
import { messages as deMessages } from "../../../src/locales/de/messages.mjs";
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

const search = (query: string) =>
  buildGotoResults({
    query,
    servers: [server],
    channelList: {},
    context,
    ownNick: "me",
    translate: (d) => d.message ?? d.id,
  });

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

  it.each(["preferences", "options"])("opens General first for %s", (query) => {
    const [first] = search(query);
    expect(first?.data).toEqual({ kind: "settings", section: "general" });
  });

  it("opens General first for the translated name of Preferences", () => {
    i18n.load("de", deMessages);
    i18n.activate("de");
    try {
      const [first] = search("Optionen");
      expect(first?.data).toEqual({ kind: "settings", section: "general" });
    } finally {
      i18n.activate("en");
    }
  });

  it.each([
    ["file uploads", "media"],
    ["saved history", "data"],
  ])("finds the section whose description says %s", (query, section) => {
    const pages = search(query)
      .filter((r) => r.type === "page")
      .map((r) => r.data);
    expect(pages).toContainEqual({ kind: "settings", section });
  });

  it.each([
    ["backup", "data", "preferences.backup"],
    ["custom css", "appearance", "preferences.customCss"],
    ["bridge", "bridges", "preferences.bridgedUsers"],
  ])("opens a searched %s setting in its own section", (query, section, id) => {
    const results = buildGotoResults({
      query,
      servers: [server],
      channelList: {},
      context,
      ownNick: "me",
      translate: (d) => d.message ?? d.id,
    }).filter((r) => r.type === "setting");
    const match = results.find(
      (r) => (r.data as SettingSearchResult).setting.category === section,
    );
    expect((match?.data as SettingSearchResult | undefined)?.setting.id).toBe(
      id,
    );
    expect(match?.description).toBe(
      `Settings › ${settingsSectionTitle(section)}`,
    );
  });
});
