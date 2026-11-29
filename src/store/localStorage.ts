import { isLiveChannel } from "../lib/channelFolders";
import { sanitizeMediaAllowedHosts } from "../lib/mediaAllowedHosts";
import type { ServerConfig } from "../types";
import { isMentionEntry, type MentionEntry } from "./mentionLog";
import type {
  ChannelFoldersMap,
  ChannelOrderMap,
  ClosedPrivateChatsMap,
  GlobalSettings,
  PinnedPrivateChatsMap,
  SavedDrafts,
  SavedMetadata,
  UISelections,
} from "./types";

export const STORAGE_FULL_COMMAND = "STORAGE_FULL";

const KEYS = {
  SERVERS: "savedServers",
  METADATA: "serverMetadata",
  SETTINGS: "globalSettings",
  CHANNEL_ORDER: "channelOrder",
  CHANNEL_FOLDERS: "channelFolders",
  PINNED_PMS: "pinnedPrivateChats",
  CLOSED_PMS: "closedPrivateChats",
  UI_SELECTION: "uiSelections",
  MIGRATION_VERSION: "migrationVersion",
  BOUNCER_GROUP_ACCENTS: "bouncerGroupAccents",
  MENTION_LOG: "mentionLog",
  DRAFTS: "drafts",
} as const;

export const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

// The browser refuses a write when storage is full or closed to us. The change
// still applies for this session, and the caller learns whether it will last.
function write(key: string, value: string): boolean {
  try {
    localStorage.setItem(key, value);
    return true;
  } catch {
    return false;
  }
}

// A saved map that is unreadable or of the wrong shape reads as empty, so a
// damaged key costs that one map instead of the whole app.
function loadRecord<T>(key: string): T {
  try {
    const data: unknown = JSON.parse(localStorage.getItem(key) || "{}");
    return (isRecord(data) ? data : {}) as T;
  } catch {
    return {} as T;
  }
}

export const mentionLog = {
  load: (): MentionEntry[] => {
    try {
      const data = JSON.parse(localStorage.getItem(KEYS.MENTION_LOG) || "[]");
      if (!Array.isArray(data)) return [];
      // New mentions are inserted by time, which needs the saved ones in
      // that order too.
      return data
        .filter(isMentionEntry)
        .sort((a, b) =>
          a.timestamp < b.timestamp ? -1 : a.timestamp > b.timestamp ? 1 : 0,
        );
    } catch {
      return [];
    }
  },
  save: (log: MentionEntry[]) => {
    try {
      localStorage.setItem(KEYS.MENTION_LOG, JSON.stringify(log));
    } catch {
      // storage full or disabled: the inbox just won't survive a reload
    }
  },
};

export const bouncerGroupAccents = {
  load: (): Record<string, string> => loadRecord(KEYS.BOUNCER_GROUP_ACCENTS),
  save: (map: Record<string, string>) =>
    write(KEYS.BOUNCER_GROUP_ACCENTS, JSON.stringify(map)),
};

export const servers = {
  load: (): ServerConfig[] => {
    let data: unknown;
    try {
      data = JSON.parse(localStorage.getItem(KEYS.SERVERS) || "[]");
    } catch {
      return [];
    }
    if (!Array.isArray(data)) return [];
    // Every connection starts from the address, so we drop an entry without one before it stops the others.
    const withAddress = data.filter(
      (entry) => isRecord(entry) && typeof entry.host === "string",
    ) as ServerConfig[];
    // A restored backup is stored as it was written, so we give every server a channel list here.
    return withAddress
      .map((server) => ({
        ...server,
        channels: Array.isArray(server.channels) ? server.channels : [],
      }))
      .sort((a, b) => (a.addedAt || 0) - (b.addedAt || 0));
  },

  save: (servers: ServerConfig[]) =>
    write(KEYS.SERVERS, JSON.stringify(servers)),
};

// In-memory metadata cache. We intentionally do NOT persist user/channel
// metadata across page reloads: with random-uuid nicks (cat-bot tests)
// or rapidly-rotating display-names, stale entries pollute resolveUser-
// Metadata and the metadataList skip-if-cached check, making the
// nicklist look blank even after a fresh GET would have populated it.
// Memory-only is fine because (a) we lazy-GET on visibility anyway, and
// (b) localStorage churn from constant metadata writes wasn't paying
// for itself. Wipe any pre-existing key so old persisted data doesn't
// hang around in localStorage forever.
try {
  localStorage.removeItem(KEYS.METADATA);
  localStorage.removeItem("ownMetadata");
} catch {
  // private-window or storage-disabled -- not fatal
}
let metadataCache: SavedMetadata = {};
export const metadata = {
  load: (): SavedMetadata => metadataCache,
  save: (data: SavedMetadata) => {
    metadataCache = data;
  },
};

export const settings = {
  load: (): Partial<GlobalSettings> => {
    try {
      const raw = JSON.parse(
        localStorage.getItem(KEYS.SETTINGS) || "{}",
      ) as Record<string, unknown>;

      // Migrate old 3-boolean format to the single level enum.
      // Most-permissive flag wins so existing preferences are preserved.
      if (!("mediaVisibilityLevel" in raw)) {
        raw.mediaVisibilityLevel = raw.showExternalContent
          ? 3
          : raw.showTrustedSourcesMedia
            ? 2
            : raw.showSafeMedia === false
              ? 0
              : 1;
        delete raw.showSafeMedia;
        delete raw.showTrustedSourcesMedia;
        delete raw.showExternalContent;
      }

      if ("mediaAllowedHosts" in raw) {
        raw.mediaAllowedHosts = sanitizeMediaAllowedHosts(
          raw.mediaAllowedHosts,
        );
      }

      return raw as Partial<GlobalSettings>;
    } catch {
      return {};
    }
  },

  save: (data: GlobalSettings) => write(KEYS.SETTINGS, JSON.stringify(data)),
};

export const channelOrder = {
  load: (): ChannelOrderMap => loadRecord(KEYS.CHANNEL_ORDER),

  save: (data: ChannelOrderMap) =>
    write(KEYS.CHANNEL_ORDER, JSON.stringify(data)),
};

export const channelFolders = {
  load: (): ChannelFoldersMap => loadRecord(KEYS.CHANNEL_FOLDERS),

  save: (data: ChannelFoldersMap) =>
    write(KEYS.CHANNEL_FOLDERS, JSON.stringify(data)),
};

export const pinnedChats = {
  load: (): PinnedPrivateChatsMap => loadRecord(KEYS.PINNED_PMS),

  save: (data: PinnedPrivateChatsMap) =>
    write(KEYS.PINNED_PMS, JSON.stringify(data)),
};

// Private chats the user closed, with the time of the close. CHATHISTORY
// TARGETS keeps listing a conversation forever, so this is what stops a
// closed chat from coming back on the next reload until there is newer
// activity.
export const closedChats = {
  load: (): ClosedPrivateChatsMap => loadRecord(KEYS.CLOSED_PMS),

  save: (data: ClosedPrivateChatsMap) =>
    write(KEYS.CLOSED_PMS, JSON.stringify(data)),

  closedAt: (serverId: string, username: string): string | undefined =>
    closedChats.load()[serverId]?.[username.toLowerCase()],

  record: (serverId: string, username: string, closedAt: Date) => {
    const data = closedChats.load();
    data[serverId] = {
      ...(data[serverId] ?? {}),
      [username.toLowerCase()]: closedAt.toISOString(),
    };
    closedChats.save(data);
  },

  forget: (serverId: string, username: string) => {
    const data = closedChats.load();
    if (!data[serverId]?.[username.toLowerCase()]) return;
    delete data[serverId][username.toLowerCase()];
    closedChats.save(data);
  },
};

// Unsent message text per chat. Anything else found under the key reads as no drafts.
export const drafts = {
  load: (): SavedDrafts => {
    try {
      const data: unknown = JSON.parse(
        localStorage.getItem(KEYS.DRAFTS) || "{}",
      );
      if (!isRecord(data)) return {};
      const servers = Object.entries(data).flatMap(([serverId, chats]) => {
        if (!isRecord(chats)) return [];
        const entries = Object.entries(chats).flatMap(([name, entry]) =>
          isRecord(entry) &&
          typeof entry.text === "string" &&
          entry.text !== "" &&
          typeof entry.at === "number" &&
          Number.isFinite(entry.at)
            ? [[name, { text: entry.text, at: entry.at }] as const]
            : [],
        );
        return entries.length > 0
          ? [[serverId, Object.fromEntries(entries)] as const]
          : [];
      });
      return Object.fromEntries(servers);
    } catch {
      return {};
    }
  },

  /** False when the browser refused the write, which leaves storage as it was. */
  save: (data: SavedDrafts): boolean => {
    try {
      if (Object.keys(data).length === 0) localStorage.removeItem(KEYS.DRAFTS);
      else localStorage.setItem(KEYS.DRAFTS, JSON.stringify(data));
      return true;
    } catch {
      return false;
    }
  },
};

// Opening a voice or stream channel joins its call, so we never restore one at
// startup; the app opens on the server instead.
function withoutLiveChannels(selections: UISelections): UISelections {
  const perServerSelections = Object.fromEntries(
    Object.entries(selections.perServerSelections ?? {}).map(
      ([serverId, selection]) => [
        serverId,
        selection.selectedChannelName &&
        isLiveChannel(selection.selectedChannelName)
          ? { ...selection, selectedChannelId: null, selectedChannelName: null }
          : selection,
      ],
    ),
  );
  const lastSelection =
    selections.lastSelection?.channelName &&
    isLiveChannel(selections.lastSelection.channelName)
      ? { ...selections.lastSelection, channelName: null }
      : selections.lastSelection;
  return { ...selections, perServerSelections, lastSelection };
}

export const uiSelections = {
  load: (): UISelections => {
    try {
      const saved = localStorage.getItem(KEYS.UI_SELECTION);
      if (!saved) {
        return { selectedServerId: null, perServerSelections: {} };
      }
      return withoutLiveChannels(JSON.parse(saved));
    } catch {
      return { selectedServerId: null, perServerSelections: {} };
    }
  },

  save: (data: UISelections) => write(KEYS.UI_SELECTION, JSON.stringify(data)),
};

export const migrationVersion = {
  get: (): number => {
    return Number.parseInt(
      localStorage.getItem(KEYS.MIGRATION_VERSION) || "0",
      10,
    );
  },

  set: (version: number) => {
    localStorage.setItem(KEYS.MIGRATION_VERSION, version.toString());
  },
};

export type {
  ChannelOrderMap,
  GlobalSettings,
  PinnedPrivateChatsMap,
  SavedDrafts,
  SavedMetadata,
  UISelections,
};
export { KEYS };
