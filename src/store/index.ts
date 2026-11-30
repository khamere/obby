import { t } from "@lingui/core/macro";
import { v4 as uuidv4, v5 as uuidv5 } from "uuid";
import { create } from "zustand";
import { NARROW_VIEW_QUERY } from "../hooks/useMediaQuery";
import { expectAutoBack, forgetAutoAway } from "../lib/autoAway";
import { BOT_TOOLS_TAG, encodeBotToolsValue } from "../lib/botTools";
import { encodeBouncerAttrs } from "../lib/bouncerAttrs";
import { getSelectionHistory, recordSelection } from "../lib/channelHistory";
import { classifyChannelName } from "../lib/channelMentions";
import { DEFAULT_CHAT_LOOK } from "../lib/chatLook";
import { forgetServerDrafts, setDraft } from "../lib/drafts";
import type { E2EEScheme, E2EESessionState } from "../lib/e2ee/session";
import { e2eeSessionKey } from "../lib/e2ee/session";
import { ConnectionClosedError } from "../lib/irc/IRCClient";
import ircClient from "../lib/ircClient";
import { replyTags, serverFilehosts } from "../lib/ircUtils";
import {
  makeLabel,
  shouldUseLabeledResponse,
  whenUnanswered,
  withLabel,
} from "../lib/labeledResponse";
import {
  forgetLeftChannels,
  leftReasonOf,
  saveLeftReason,
} from "../lib/leftChannels";
import { setAllowedSiteCheck } from "../lib/mediaProbe";
import {
  isAllowedSiteOnly,
  type MediaType,
  mediaLevelToSettings,
} from "../lib/mediaUtils";
import { splitLongMessage } from "../lib/messageProtocol";
import { forgetServerMutes } from "../lib/mutes";
import { encodeStoredPassword } from "../lib/sasl/storedPassword";
import { recordPlace, recordSearch } from "../lib/search/recents";
import { serializeSearchQuery } from "../lib/search/searchQuery";
import type { SearchQuery, SearchScope } from "../lib/search/searchTypes";
import { DEFAULT_THEME_SETTINGS } from "../lib/theme";
import { DEFAULT_TYPOGRAPHY } from "../lib/typography";
import {
  releaseServerVoiceClients,
  releaseVoiceClient,
  setVoiceStore,
} from "../lib/voice";
import {
  clearServerConnectionTimeout,
  registerAllProtocolHandlers,
} from "../protocol";
import type {
  BouncerState,
  InviteLink,
  Message,
  PrivateChat,
  Server,
  ServerConfig,
  ServerOAuthConfig,
  User,
  WhoisData,
} from "../types";
import { useChannelFolders } from "./channelFolders";
import { registerAllHandlers } from "./handlers";
import {
  networkDeleteKey,
  networkIdentity,
  type PendingNetworkDelete,
} from "./handlers/bouncer";
import { readyProcessedServers } from "./handlers/connection";
import {
  acceptE2EEOffer as e2eeAccept,
  dropE2EESessionForDisconnect as e2eeDrop,
  rejectE2EEOffer as e2eeReject,
  resetE2EESession as e2eeReset,
  resumeE2EEIfKnown as e2eeResume,
  startE2EESession as e2eeStart,
  trustE2EEChangedKey as e2eeTrustChangedKey,
  verifyE2EESession as e2eeVerify,
} from "./handlers/e2ee";
import { routeOutgoingPM } from "./handlers/e2eeOutbound";
import {
  deleteParkedNetworkHistory,
  hasSavedHistory,
  settleSavedHistory,
} from "./handlers/history";
import {
  endOtrSession as otrEnd,
  startOtrSession as otrStart,
  verifyOtrSession as otrVerify,
  trustOtrChangedKey,
} from "./handlers/otr";
import { markAllChatsRead, markChatRead } from "./handlers/readMarker";
import * as tictactoeActions from "./handlers/tictactoeActions";
import { rememberRequestedNick } from "./handlers/users";
import {
  compareMessageOrder,
  dialsSavedAddress,
  ensureUrlFormat,
  generateDeterministicId,
  hasLabel,
  isAppInFront,
  isSameLine,
  MAX_MESSAGES_PER_CHANNEL,
  newPrivateChatId,
  normalizeHost,
  serverSupportsMetadata as serverSupportsMetadataIn,
  withoutSecrets,
} from "./helpers";
import { withLeftChannels } from "./leftChannelRows";
import * as storage from "./localStorage";
import {
  addMention,
  type MentionEntry,
  markMentionsSeen,
  mentionChannelKey,
} from "./mentionLog";
import { enqueueMetadataList } from "./metadataLazyQueue";
import { runPendingMigrations } from "./migrations";
import {
  dropPacedRequest,
  gapFillKey,
  sendNowIfQueued,
  sendOpenChatFirst,
} from "./pacedRequests";
import {
  markKeyedJoin,
  markPendingJoin,
  setAutomaticJoin,
} from "./pendingJoins";
import {
  appendRawLog,
  clearRawLog as clearRawLogLines,
  forgetRawLogs,
} from "./rawLog";
import type {
  AppPage,
  ChannelOrderMap,
  ConnectionDetails,
  GlobalSettings,
  HistoryWindow,
  layoutColumn,
  MediaVisibilityLevel,
  QuickActionsMode,
  QuickActionsState,
  SidePane,
  UISelections,
} from "./types";

// Namespace UUID for generating deterministic channel/chat IDs
const CHANNEL_NAMESPACE = "6ba7b810-9dad-11d1-80b4-00c04fd430c8";

export const NETWORK_DELETE_WAIT_MS = 15_000;

const REPLAYED_STATUS_TYPES: ReadonlySet<string> = new Set([
  "join",
  "part",
  "quit",
  "nick",
  "kick",
]);

// A replayed row about us reads differently once we hold another nick, so a
// status row matches by kind when one of the two rows has no msgid.
function isSameReplayedStatusRow(a: Message, b: Message): boolean {
  return (
    a.type === b.type &&
    REPLAYED_STATUS_TYPES.has(b.type) &&
    a.userId === b.userId &&
    !(a.msgid && b.msgid) &&
    new Date(a.timestamp).getTime() === new Date(b.timestamp).getTime()
  );
}

const MSG_DEDUP_CAP = 10000;
const MSG_DEDUP_EVICT_BATCH = 1000;

// Every connection we hold to a network receives a line under the same msgid, so we remember it per server.
const seenMsgKey = (serverId: string, msgid: string) => `${serverId} ${msgid}`;

export function hasSeenMsgId(
  set: Set<string>,
  serverId: string,
  id: string,
): boolean {
  return set.has(seenMsgKey(serverId, id));
}

export function rememberMsgId(
  set: Set<string>,
  serverId: string,
  id: string,
): Set<string> {
  const key = seenMsgKey(serverId, id);
  if (set.has(key)) return set;
  const next = new Set(set);
  next.add(key);
  if (next.size > MSG_DEDUP_CAP) {
    const evict = next.size - (MSG_DEDUP_CAP - MSG_DEDUP_EVICT_BATCH);
    let dropped = 0;
    for (const v of next) {
      if (dropped >= evict) break;
      next.delete(v);
      dropped++;
    }
  }
  return next;
}

export function rememberMsgIds(
  set: Set<string>,
  serverId: string,
  ids: string[],
): Set<string> {
  if (ids.length === 0) return set;
  const next = new Set(set);
  for (const id of ids) next.add(seenMsgKey(serverId, id));
  if (next.size > MSG_DEDUP_CAP) {
    const evict = next.size - (MSG_DEDUP_CAP - MSG_DEDUP_EVICT_BATCH);
    let dropped = 0;
    for (const v of next) {
      if (dropped >= evict) break;
      next.delete(v);
      dropped++;
    }
  }
  return next;
}

// We connect a saved server under its own id, so servers that share an address stay apart.
function connectSavedServer(
  connect: AppState["connect"],
  config: ServerConfig,
): Promise<Server> {
  const urlHost = ensureUrlFormat(config.host, config.port);
  return connect(
    config.name || normalizeHost(urlHost),
    urlHost,
    config.port,
    config.nickname,
    config.saslEnabled,
    config.password,
    config.saslAccountName,
    config.saslPassword,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    config.id,
  );
}

// We log a bouncer network in with its bouncer's saved host and credentials, then bind it to its network.
function connectBouncerChild(
  childId: string,
  netid: string,
  name: string,
  savedParent: ServerConfig,
): Promise<Server> {
  ircClient.setPendingBouncerBind(childId, netid);
  return ircClient.connect(
    name,
    ensureUrlFormat(savedParent.host, savedParent.port),
    savedParent.port,
    savedParent.nickname,
    savedParent.password,
    savedParent.saslAccountName,
    savedParent.saslPassword,
    childId,
  );
}

// Types for batch event processing
interface JoinBatchEvent {
  type: "JOIN";
  data: {
    serverId: string;
    username: string;
    channelName: string;
    account?: string; // From extended-join
    realname?: string; // From extended-join
  };
}

interface QuitBatchEvent {
  type: "QUIT";
  data: {
    serverId: string;
    username: string;
    reason: string;
  };
}

interface PartBatchEvent {
  type: "PART";
  data: {
    serverId: string;
    username: string;
    channelName: string;
    reason?: string;
  };
}

type BatchEvent = JoinBatchEvent | QuitBatchEvent | PartBatchEvent;

interface BatchInfo {
  type: string;
  parameters?: string[];
  events: BatchEvent[];
  startTime: Date;
}

interface Attachment {
  id: string;
  type: "image";
  url: string;
  filename: string;
}

export const getChannelMessages = (serverId: string, channelId: string) => {
  const state = useStore.getState();
  const key = `${serverId}-${channelId}`;
  return state.messages[key] || [];
};

export const findChannelMessageById = (
  serverId: string,
  channelId: string,
  messageId: string,
): Message | undefined => {
  const messages = getChannelMessages(serverId, channelId);
  return messages.find(
    (message) =>
      message.msgid === messageId ||
      message.multilineMessageIds?.includes(messageId),
  );
};

const resolveReplyMessage = (
  mtags: Record<string, string> | undefined,
  serverId: string,
  channelId: string,
): Message | null => {
  const replyId =
    (mtags?.["+reply"] ?? mtags?.["+draft/reply"])?.trim() || null;
  return replyId
    ? (findChannelMessageById(serverId, channelId, replyId) ?? null)
    : null;
};

// ============================================================================
// LocalStorage Operations
// ============================================================================

// Servers
export const loadSavedServers = storage.servers.load;

function bouncerNetworkIds(servers: Server[], serverId: string): string[] {
  const isBouncer = servers.find((s) => s.id === serverId)?.isBouncerControl;
  if (!isBouncer) return [];
  return servers.filter((s) => s.bouncerServerId === serverId).map((s) => s.id);
}

function closeServerConnections(serverIds: Iterable<string>): void {
  for (const id of serverIds) {
    clearServerConnectionTimeout(id);
    releaseServerVoiceClients(id);
    ircClient.removeServer(id);
  }
}
export const saveServersToLocalStorage = storage.servers.save;

// A change the browser cannot store lasts only until the next reload, so we tell the user.
function notifyStorageFull(): void {
  useStore.getState().addGlobalNotification({
    type: "warn",
    command: storage.STORAGE_FULL_COMMAND,
    code: "",
    message: storage.STORAGE_FULL_COMMAND,
    serverId: "",
  });
}
export const loadSavedMetadata = storage.metadata.load;
const saveMetadataToLocalStorage = storage.metadata.save;
const loadSavedGlobalSettings = storage.settings.load;
const saveGlobalSettingsToLocalStorage = storage.settings.save;
const loadChannelOrder = storage.channelOrder.load;
const saveChannelOrder = storage.channelOrder.save;
const loadPinnedPrivateChats = storage.pinnedChats.load;
const savePinnedPrivateChats = storage.pinnedChats.save;
const loadUISelections = storage.uiSelections.load;
const saveUISelections = storage.uiSelections.save;
// Merges a partial update into the stored UISelections so callers only pass
// the fields they actually change — adding new persisted fields won't silently
// break unrelated call sites.
const patchUISelections = (patch: Partial<UISelections>) =>
  saveUISelections({ ...loadUISelections(), ...patch });

const withoutServers = <T>(
  map: Record<string, T>,
  ids: ReadonlySet<string>,
): Record<string, T> =>
  Object.keys(map).some((id) => ids.has(id))
    ? Object.fromEntries(Object.entries(map).filter(([id]) => !ids.has(id)))
    : map;

// Chats are keyed `${serverId}-${chatId}`, so a kept server whose id extends a removed one keeps its own.
function withoutServerChats<T>(
  map: Record<string, T>,
  ids: ReadonlySet<string>,
  keptIds: string[],
): Record<string, T> {
  const ownerOf = (key: string, candidates: Iterable<string>) => {
    let owner = "";
    for (const id of candidates)
      if (id.length > owner.length && key.startsWith(`${id}-`)) owner = id;
    return owner;
  };
  const isRemoved = (key: string) => {
    const removed = ownerOf(key, ids);
    return removed !== "" && ownerOf(key, keptIds).length <= removed.length;
  };
  return Object.keys(map).some(isRemoved)
    ? Object.fromEntries(Object.entries(map).filter(([key]) => !isRemoved(key)))
    : map;
}

// What we hold per server id in memory, all of which a removed server takes with it.
const SERVER_KEYED_STATE = [
  "channelOrder",
  "bouncerGroupAccents",
  "serverAccents",
  "bouncers",
  "serverAlerts",
  "channelList",
  "channelListBuffer",
  "channelListFilters",
  "listingInProgress",
  "channelMetadataCache",
  "channelMetadataFetchQueue",
  "metadataSubscriptions",
  "activeBatches",
  "userMetadataRequested",
  "whoisData",
  "inviteLinks",
  "twofaStatus",
  "twofaCredentials",
  "aiWorkflows",
] as const satisfies readonly (keyof AppState)[];

function withoutServerState(
  state: AppState,
  ids: ReadonlySet<string>,
  keptIds: string[],
): Partial<AppState> {
  const mentionLog = state.mentionLog.filter((m) => !ids.has(m.serverId));
  return {
    ...(Object.fromEntries(
      SERVER_KEYED_STATE.map((key) => [
        key,
        withoutServers(state[key] as Record<string, unknown>, ids),
      ]),
    ) as Partial<AppState>),
    messages: withoutServerChats(state.messages, ids, keptIds),
    historyWindows: withoutServerChats(state.historyWindows, ids, keptIds),
    typingUsers: withoutServerChats(state.typingUsers, ids, keptIds),
    replyTargets: withoutServerChats(state.replyTargets, ids, keptIds),
    scrollPositions: withoutServerChats(state.scrollPositions, ids, keptIds),
    tictactoe: {
      games: withoutServers(state.tictactoe.games, ids),
      open:
        state.tictactoe.open && ids.has(state.tictactoe.open.serverId)
          ? null
          : state.tictactoe.open,
    },
    ...(mentionLog.length < state.mentionLog.length ? { mentionLog } : {}),
  };
}

// A bouncer can give a later network the id of a deleted one, so what we saved for a removed server goes with it.
function forgetSavedServerData(ids: ReadonlySet<string>): void {
  const forget = <T>(
    saved: Record<string, T>,
    save: (kept: Record<string, T>) => void,
  ) => {
    const kept = withoutServers(saved, ids);
    if (kept !== saved) save(kept);
  };
  forget(loadChannelOrder(), saveChannelOrder);
  forget(loadPinnedPrivateChats(), savePinnedPrivateChats);
  forget(storage.closedChats.load(), storage.closedChats.save);
  forget(storage.bouncerGroupAccents.load(), storage.bouncerGroupAccents.save);
  forget(useChannelFolders.getState().folders, (folders) => {
    storage.channelFolders.save(folders);
    useChannelFolders.setState({ folders });
  });
  const selections = loadUISelections();
  forget(selections.perServerSelections ?? {}, (perServerSelections) =>
    saveUISelections({ ...selections, perServerSelections }),
  );
  for (const id of ids) forgetServerMutes(id);
}

// No connecting server takes over a selection that names a removed server, so we start with none.
function loadSelectedServerId(): string | null {
  const id = loadUISelections().selectedServerId;
  return id && loadSavedServers().some((s) => s.id === id) ? id : null;
}

function serverSupportsMetadata(serverId: string): boolean;
function serverSupportsMetadata(serverId: string): boolean {
  return serverSupportsMetadataIn(useStore.getState(), serverId);
}

// Check if a server supports multiline
function serverSupportsMultiline(serverId: string): boolean {
  const state = useStore.getState();
  const server = state.servers.find((s) => s.id === serverId);
  const supports = server?.capabilities?.includes("draft/multiline") ?? false;
  return supports;
}

export { serverSupportsMetadata, serverSupportsMultiline };

function restoreServerMetadata(serverId: string) {
  const savedMetadata = loadSavedMetadata();
  const serverMetadata = savedMetadata[serverId];
  if (!serverMetadata) return;

  useStore.setState((state) => {
    const updatedServers = state.servers.map((server) => {
      if (server.id === serverId) {
        // Restore server metadata
        const updatedMetadata = { ...server.metadata };
        if (serverMetadata[server.name]) {
          Object.assign(updatedMetadata, serverMetadata[server.name]);
        }

        // Restore user metadata in channels
        const updatedChannels = server.channels.map((channel) => {
          const updatedUsers = channel.users.map((user) => {
            const userMetadata = serverMetadata[user.username];
            if (userMetadata) {
              return {
                ...user,
                metadata: { ...user.metadata, ...userMetadata },
              };
            }
            return user;
          });

          // Restore channel metadata
          const channelMetadata = serverMetadata[channel.name];
          const updatedChannelMetadata = channel.metadata || {};
          if (channelMetadata) {
            Object.assign(updatedChannelMetadata, channelMetadata);
          }

          return {
            ...channel,
            users: updatedUsers,
            metadata: updatedChannelMetadata,
          };
        });

        return {
          ...server,
          metadata: updatedMetadata,
          channels: updatedChannels,
        };
      }
      return server;
    });

    // Restore current user metadata
    let updatedCurrentUser = state.currentUser;
    if (state.currentUser && serverMetadata[state.currentUser.username]) {
      updatedCurrentUser = {
        ...state.currentUser,
        metadata: {
          ...state.currentUser.metadata,
          ...serverMetadata[state.currentUser.username],
        },
      };
    }

    return { servers: updatedServers, currentUser: updatedCurrentUser };
  });
}

// Fetch channel metadata for the channel list modal
// Uses caching to avoid refetching and rate limiting
function fetchChannelMetadata(serverId: string, channelNames: string[]) {
  const state = useStore.getState();
  const now = Date.now();
  const CACHE_TTL = 5 * 60 * 1000; // 5 minutes cache

  // Initialize cache and queue if needed
  if (!state.channelMetadataCache[serverId]) {
    useStore.setState((state) => ({
      channelMetadataCache: {
        ...state.channelMetadataCache,
        [serverId]: {},
      },
    }));
  }
  if (!state.channelMetadataFetchQueue[serverId]) {
    useStore.setState((state) => ({
      channelMetadataFetchQueue: {
        ...state.channelMetadataFetchQueue,
        [serverId]: new Set(),
      },
    }));
  }

  const cache = state.channelMetadataCache[serverId] || {};
  const queue = state.channelMetadataFetchQueue[serverId] || new Set();

  // Filter out channels that are already cached or being fetched
  const channelsToFetch = channelNames.filter((channelName) => {
    const cached = cache[channelName];
    const alreadyQueued = queue.has(channelName);
    const isCacheValid = cached && now - cached.fetchedAt < CACHE_TTL;
    return !isCacheValid && !alreadyQueued;
  });

  if (channelsToFetch.length === 0) {
    return;
  }

  // Add to queue
  const newQueue = new Set(queue);
  for (const ch of channelsToFetch) {
    newQueue.add(ch);
  }
  useStore.setState((state) => ({
    channelMetadataFetchQueue: {
      ...state.channelMetadataFetchQueue,
      [serverId]: newQueue,
    },
  }));

  // Fetch metadata for each channel
  // Note: We request metadata even if we're not in the channel
  // This may not work on all servers - depends on server permissions
  channelsToFetch.forEach((channelName) => {
    ircClient.metadataGet(serverId, channelName, ["avatar", "display-name"]);
  });
}

interface UIState {
  selectedServerId: string | null;
  // Per-server tab selections - remembers what was selected in each server
  perServerSelections: Record<
    string,
    {
      selectedChannelId: string | null;
      selectedChannelName?: string | null;
      selectedPrivateChatId: string | null;
      selectedPrivateChatUsername?: string | null;
    }
  >;
  sidebarPreferences?: {
    channelList: { isVisible: boolean; width: number };
    memberList: { isVisible: boolean; width: number };
  };
  isAddServerModalOpen: boolean | undefined;
  page: AppPage | null;
  sidePane: SidePane | null;
  // Bouncer-network edit hand-off: set by editBouncerNetwork(),
  // consumed by BouncerNetworksPanel on mount to open its inline form
  // on the named netid. Cleared once the panel reads it.
  pendingBouncerEdit?: { bouncerServerId: string; netid: string } | null;
  disconnectConfirmTarget?: string | null;
  removeServerConfirmTarget?: string | null;
  disconnectNetworkConfirmTarget?: {
    bouncerServerId: string;
    netid: string;
    childServerId: string;
    // What the network was when the dialog opened, see networkIdentity.
    identity?: string;
    // "deleting" from our DELNETWORK until the bouncer answers it, and
    // "unanswered" once we stop waiting for that answer.
    status?: "deleting" | "unanswered" | "refused";
    shouldDeleteHistory?: boolean;
    // The bouncer's own words for a refused delete.
    refusal?: string;
  } | null;
  quickActions: QuickActionsState | null;
  // The message list holding this id scrolls to it and flashes it.
  messageJump: { messageId: string } | null;
  isDarkMode: boolean;
  isNarrowView: boolean;
  isMobileMenuOpen: boolean;
  isMemberListVisible: boolean;
  isChannelListVisible: boolean;
  mobileViewActiveColumn: layoutColumn;
  // The open chat shows older messages than the newest, so new ones are unseen.
  isChatAwayFromPresent?: boolean;
  isAppFocused?: boolean;
  homeView?: "plugins";
  isServerMenuOpen: boolean;
  contextMenu: {
    isOpen: boolean;
    x: number;
    y: number;
    type: "server" | "channel" | "user" | "message";
    itemId: string | null;
  };
  prefillServerDetails: ConnectionDetails | null;
  // Cross-component deep-link from the user-profile popover into the
  // bots modal — UserProfileModal sets this to {serverId, botNick}
  // when the user clicks "Show in Bots Menu" and ChatArea picks it up
  // to open the modal pre-selected on that bot.
  pendingBotCommandPick: {
    serverId: string;
    botNick: string;
    command: import("../types").BotCommand;
  } | null;
  pendingComposerCommand: {
    serverId: string;
    botNick: string;
    name: string;
  } | null;
  inputAttachments: Attachment[];
  // Link security warning modal state - array to support multiple concurrent warnings
  linkSecurityWarnings: Array<{ serverId: string; timestamp: number }>;
  // Server notices popup state
  isServerNoticesPopupOpen: boolean;
  serverNoticesPopupMinimized: boolean;
  topicModalRequest: { serverId: string; channelId: string } | null;
  // Shimmer effect for newly connected servers
  serverShimmer?: Set<string>; // Set of server IDs that should show shimmer
  // Request focus on chat input (used when closing modals)
  shouldFocusChatInput: boolean;
  // Request state for ChatArea modals (using request pattern)
  inviteUserRequest: { serverId: string; channelId: string } | null;
  // Global media viewer state — kept at root level so resizing never closes it
  openedMedia: {
    url: string;
    sourceMsgId?: string;
    serverId?: string;
    channelId?: string;
    preferTopicEntry?: boolean;
    preferLastEntry?: boolean;
    // Set when `url` is a blob decrypted in this tab, which also says what it
    // holds: nothing in the thread carries a link the gallery could classify.
    decryptedType?: MediaType;
  } | null;
  activeMedia: {
    url: string;
    type: "video" | "audio" | "embed";
    thumbnailUrl?: string;
    isPlaying: boolean;
    isInlineVisible: boolean;
    currentTime?: number;
    msgid?: string;
    serverId?: string;
    channelId?: string;
  } | null;
}

export type { GlobalSettings };

// One step within a draft/bot-tools workflow. `content` is the spec's
// untyped payload: a nested object for tool-call args, a string fragment
// for tool-result / reasoning / text. We carry it through verbatim and
// let the UI decide how to render.
export interface AiStep {
  sid: string;
  type: import("../lib/botTools").AiStepType;
  state: import("../lib/botTools").AiStepState;
  tool?: string;
  label?: string;
  content?: unknown;
  truncated?: boolean;
  startedAt: number;
  updatedAt: number;
}

export interface AiWorkflow {
  id: string;
  serverId: string;
  // Target the workflow was announced on (channel name or PM nick) so
  // the tray can scope cards to the current selection.
  channel: string;
  // The bot's nick (sender of the original workflow TAGMSG).
  senderNick: string;
  name?: string;
  state: import("../lib/botTools").AiWorkflowState;
  // msgid of the IRC message that triggered the workflow, if the bot
  // included `trigger` in the start event. Lets the UI correlate.
  trigger?: string;
  // Truncated copy of the prompt that started the workflow, if the bot
  // included it. Rendered under the bot nick on the workflow card so
  // the user can see what they asked without scrolling.
  prompt?: string;
  cancelledBy?: string;
  // msgid of the PRIVMSG that carried the final workflow-complete tag.
  // Set by the botTools handler when a tagged PRIVMSG arrives so the
  // card can deep-link to that message ("Responded in chat" footer).
  finalMsgid?: string;
  startedAt: number;
  updatedAt: number;
  steps: AiStep[];
  // UI: card starts collapsed; user can expand. Once dismissed the
  // card is hidden from the tray (state is preserved for replay).
  collapsed: boolean;
  dismissed: boolean;
  // True when the workflow was first observed inside a chathistory
  // batch (i.e. it's being replayed from the server, not happening
  // right now). The floating tray filters these out so joining a
  // channel doesn't pop a wall of old workflow cards; they still
  // appear in the history popover for inspection.
  historical: boolean;
  // True once the user has explicitly opened the floating card -- either
  // via the chat-header workflow icon's dropdown, or via the "view
  // workflow" affordance on a closed PRIVMSG.  Without this flag we'd
  // pop a card automatically on every workflow start, which gets
  // invasive when several bots are working at once.  Reset on dismiss
  // so closing the card hides it from the tray again.
  userOpened?: boolean;
}

export interface AppState {
  servers: Server[];
  currentUser: User | null;
  isConnecting: boolean;
  connectingServerId: string | null;
  isAddingNewServer: boolean;
  selectedServerId: string | null;
  connectionError: string | null;
  messages: Record<string, Message[]>;
  historyWindows: Record<string, HistoryWindow>;
  e2eeSessions: Record<string, E2EESessionState>;
  e2eeSelfFingerprint: string | null;
  e2eeOtrSelfFingerprint: string | null;
  e2eeVerifyTarget: { serverId: string; nick: string } | null;
  typingUsers: Record<string, User[]>;
  // The message each chat's composer replies to, kept while the app runs.
  replyTargets: Record<string, Message>;
  // Where the reader left each chat's list, null at the newest message, kept while the app runs.
  scrollPositions: Record<
    string,
    { scrollTop: number; visibleCount: number } | null
  >;
  typingTimers: Record<string, Record<string, NodeJS.Timeout>>;
  // null where the browser has no Notification API.
  notificationPermission: NotificationPermission | null;
  globalNotifications: {
    id: string;
    type: "fail" | "warn" | "note";
    command: string;
    code: string;
    message: string;
    target?: string;
    serverId: string;
    timestamp: Date;
  }[];
  // Problems a server reported since the user last opened its notices.
  serverAlerts: Record<string, number>;
  channelList: Record<
    string,
    { channel: string; userCount: number; topic: string }[]
  >; // serverId -> channels
  channelListBuffer: Record<
    string,
    { channel: string; userCount: number; topic: string }[]
  >; // serverId -> channels (temporary buffer during listing)
  channelListFilters: Record<
    string,
    {
      minUsers?: number;
      maxUsers?: number;
      minCreationTime?: number; // minutes ago
      maxCreationTime?: number; // minutes ago
      minTopicTime?: number; // minutes ago
      maxTopicTime?: number; // minutes ago
      mask?: string;
      notMask?: string;
    }
  >; // serverId -> filter settings
  listingInProgress: Record<string, boolean>; // serverId -> is listing
  // Channel metadata cache for /LIST
  channelMetadataCache: Record<
    string,
    Record<
      string,
      {
        avatar?: string;
        displayName?: string;
        fetchedAt: number; // timestamp
      }
    >
  >; // serverId -> channelName -> metadata
  channelMetadataFetchQueue: Record<string, Set<string>>; // serverId -> Set of channel names being fetched
  // Metadata state
  metadataSubscriptions: Record<string, string[]>; // serverId -> keys
  metadataBatches: Record<
    string,
    {
      type: string;
      messages: {
        target: string;
        key: string;
        visibility: string;
        value: string;
      }[];
    }
  >; // batchId -> batch info
  activeBatches: Record<string, Record<string, BatchInfo>>; // serverId -> batchId -> batch info
  userMetadataRequested: Record<string, Set<string>>; // serverId -> Set of usernames we've requested metadata for
  metadataChangeCounter: number; // Counter incremented on metadata changes for reactivity
  // soju.im/bouncer-networks: per-bouncer (i.e. per control-connection)
  // state, keyed by the serverId of the control connection. Set by the
  // bouncer event handlers as CAP / BOUNCER lines arrive.
  bouncers: Record<string, BouncerState>;
  // Public actions for managing bouncer networks. These wrap the
  // raw IRCClient.bouncer* sends with attr encoding and state tracking
  // so call sites (UI components and tests) stay decoupled from wire
  // formatting.
  bouncerListNetworks: (bouncerServerId: string) => void;
  bouncerAddNetwork: (
    bouncerServerId: string,
    attrs: Record<string, string>,
  ) => void;
  bouncerChangeNetwork: (
    bouncerServerId: string,
    netid: string,
    attrs: Record<string, string>,
  ) => void;
  bouncerDelNetwork: (bouncerServerId: string, netid: string) => void;
  // Deletes sent on the current control session that the bouncer has yet to
  // answer, by networkDeleteKey. They outlive the dialog so the answer still
  // applies the saved-history choice.
  pendingNetworkDeletes: Record<string, PendingNetworkDelete>;
  clearBouncerError: (bouncerServerId: string) => void;
  // Open a child IRC connection to the bouncer that is bound to the
  // given upstream network via BOUNCER BIND <netid> before CAP END.
  // Reuses the parent's credentials. Resolves with the new Server.
  bouncerConnectNetwork: (
    bouncerServerId: string,
    netid: string,
  ) => Promise<Server | undefined>;
  // WHOIS data cache
  whoisData: Record<string, Record<string, WhoisData>>; // serverId -> nickname -> whois data
  /**
   * Cached state of `INVITELINK LIST` per server.  Populated as the
   * server streams `INVITELINK ENTRY` rows and terminated by the
   * `NOTE INVITELINK LIST_END` standard-reply.  `loading` flips
   * false at LIST_END (success) or when a FAIL is received.
   */
  inviteLinks: Record<
    string,
    {
      entries: InviteLink[];
      loading: boolean;
      error?: string;
      lastFetched?: number;
    }
  >;
  // Account registration state
  pendingRegistration: {
    serverId: string;
    account: string;
    email: string;
    password: string;
  } | null;
  // 2FA: SASL step-up modal trigger.  Set when the server replies
  // `AUTHENTICATE 2FA-REQUIRED`; the modal observes this and prompts the
  // user for a TOTP code.  Cleared on submit / cancel / SASL completion.
  pendingTotpStepUp: { serverId: string; account: string } | null;
  channelKeyPrompt: {
    serverId: string;
    channelName: string;
    isWrongKey: boolean;
  } | null;
  // 2FA management state per server (populated by `2FA LIST` / `2FA STATUS`).
  twofaStatus: Record<string, "enabled" | "disabled" | "unknown">;
  twofaCredentials: Record<
    string,
    Array<{ id: string; type: string; name: string; createdAt: string }>
  >;
  // Active enrolment challenge (server reply to `2FA CHALLENGE <type>`),
  // base64-encoded JSON.  Consumed by the enrolment dialogs.
  pendingTwofaChallenge: {
    serverId: string;
    type: string;
    blob: string;
  } | null;
  // Tic-tac-toe games keyed serverId -> opponent-nick-lower.  Used by both
  // the TAGMSG handler and the modal UI.
  tictactoe: {
    games: Record<
      string,
      Record<string, import("../lib/games/tictactoe").GameSnapshot>
    >;
    open: { serverId: string; opponent: string } | null;
  };
  // Channel order persistence
  channelOrder: ChannelOrderMap; // serverId -> ordered array of channel names
  // Per-bouncer accent color (hex string, e.g. "#fcd34d")
  bouncerGroupAccents: Record<string, string>;
  mentionLog: MentionEntry[];
  // Message deduplication tracking
  processedMessageIds: Set<string>; // The msgids each server has already delivered, written through rememberMsgIds
  // Auto-connect prevention
  hasConnectedToSavedServers: boolean;
  // draft/bot-tools workflow state, indexed by serverId then workflow id.
  // Populated by store/handlers/botTools.ts from `+draft/bot-tools`
  // tags carried on TAGMSG/PRIVMSG. Rendered by the floating workflow
  // tray in ChatArea.
  aiWorkflows: Record<string, Record<string, AiWorkflow>>;
  // UI state
  ui: UIState;
  globalSettings: GlobalSettings;
  // serverId -> hex accent, mirrored from the saved server configs so the
  // appearance can follow the selected network without a reload.
  serverAccents: Record<string, string>;
  // Actions
  connect: (
    name: string,
    host: string,
    port: number,
    nickname: string,
    saslEnabled: boolean,
    password?: string,
    saslAccountName?: string,
    saslPassword?: string,
    registerAccount?: boolean,
    registerEmail?: string,
    registerPassword?: string,
    isNewServer?: boolean,
    oauthConfig?: ServerOAuthConfig,
    serverId?: string,
  ) => Promise<Server>;
  disconnect: (serverId: string) => void;
  joinChannel: (
    serverId: string,
    channelName: string,
    key?: string,
    options?: { isAutomatic?: boolean },
  ) => void;
  leaveChannel: (
    serverId: string,
    channelName: string,
    reason?: string,
  ) => void;
  forgetChannel: (serverId: string, channelName: string) => void;
  sendMessage: (serverId: string, channelId: string, content: string) => void;
  startE2EESession: (
    serverId: string,
    nick: string,
    scheme?: E2EEScheme,
  ) => void;
  acceptE2EEOffer: (serverId: string, nick: string) => void;
  rejectE2EEOffer: (serverId: string, nick: string) => void;
  resumeE2EEIfKnown: (serverId: string, nick: string) => void;
  resetE2EESession: (serverId: string, nick: string) => void;
  // The transport went away. Distinct from resetE2EESession because that is the
  // user ending encryption, which also stops the conversation re-encrypting.
  dropE2EESessionsForServer: (serverId: string) => void;
  verifyE2EESession: (serverId: string, nick: string) => void;
  trustE2EEChangedKey: (serverId: string, nick: string) => void;
  openE2EEVerify: (serverId: string, nick: string) => void;
  closeE2EEVerify: () => void;
  redactMessage: (
    serverId: string,
    target: string,
    msgid: string,
    reason?: string,
  ) => void;
  verifyAccount: (serverId: string, account: string, code: string) => void;
  // Registers the nick we use.
  claimNick: (
    serverId: string,
    account: string,
    email: string,
    password: string,
  ) => void;
  verifyNickClaim: (serverId: string, code: string) => void;
  hideNickPrompt: (serverId: string) => void;
  // 2FA actions
  twofaStatusQuery: (serverId: string) => void;
  twofaListQuery: (serverId: string) => void;
  twofaChallenge: (serverId: string, type: string, arg?: string) => void;
  // /2FA TOKEN :<chunk> -- streams an OAuth bearer to the server during
  // an oauth enrolment session (since JWTs blow past the 512-byte IRC
  // line limit).
  twofaToken: (serverId: string, chunk: string) => void;
  // High-level helper: take the OAuth bearer token we already obtained
  // via the popup flow, run the full /2FA CHALLENGE oauth <provider> →
  // /2FA TOKEN :<chunked> → /2FA ADD oauth <name> sequence.
  linkOauthCredential: (
    serverId: string,
    provider: string,
    bearerToken: string,
    name: string,
  ) => void;
  twofaAdd: (
    serverId: string,
    type: string,
    name: string,
    // OAuth ADD finalizes a previously-streamed token, so it has no
    // inline data argument. TOTP/WebAuthn/external pass the credential
    // payload here.
    data?: string,
  ) => void;
  twofaRemove: (serverId: string, id: string) => void;
  twofaEnable: (serverId: string) => void;
  twofaDisable: (serverId: string, type: string, data: string) => void;
  submitTotpStepUp: (serverId: string, code: string) => void;
  cancelTotpStepUp: (serverId: string) => void;
  closeChannelKeyPrompt: () => void;
  // Tic-tac-toe actions
  tictactoeInvite: (serverId: string, opponent: string) => void;
  tictactoeAccept: (serverId: string, opponent: string) => void;
  tictactoeDecline: (serverId: string, opponent: string) => void;
  tictactoeMove: (
    serverId: string,
    opponent: string,
    row: number,
    col: number,
  ) => void;
  tictactoeTerminate: (serverId: string, opponent: string) => void;
  tictactoeOpenModal: (serverId: string, opponent: string) => void;
  tictactoeCloseModal: () => void;
  setAway: (serverId: string, message?: string) => void;
  clearAway: (serverId: string) => void;
  warnUser: (
    serverId: string,
    channelName: string,
    username: string,
    reason: string,
  ) => void;
  kickUser: (
    serverId: string,
    channelName: string,
    username: string,
    reason: string,
  ) => void;
  banUser: (
    serverId: string,
    channelName: string,
    username: string,
    reason: string,
  ) => void;
  banUserByNick: (
    serverId: string,
    channelName: string,
    username: string,
    reason: string,
  ) => void;
  banUserByHostmask: (
    serverId: string,
    channelName: string,
    username: string,
    reason: string,
  ) => void;
  listChannels: (
    serverId: string,
    filters?: {
      minUsers?: number;
      maxUsers?: number;
      minCreationTime?: number; // minutes ago
      maxCreationTime?: number; // minutes ago
      minTopicTime?: number; // minutes ago
      maxTopicTime?: number; // minutes ago
      mask?: string;
      notMask?: string;
    },
  ) => void;
  updateChannelListFilters: (
    serverId: string,
    filters: {
      minUsers?: number;
      maxUsers?: number;
      minCreationTime?: number; // minutes ago
      maxCreationTime?: number; // minutes ago
      minTopicTime?: number; // minutes ago
      maxTopicTime?: number; // minutes ago
      mask?: string;
      notMask?: string;
    },
  ) => void;
  renameChannel: (
    serverId: string,
    oldName: string,
    newName: string,
    reason?: string,
  ) => void;
  setName: (serverId: string, realname: string) => void;
  changeNick: (serverId: string, newNick: string) => void;
  addMessage: (message: Message) => void;
  // Empties what a chat shows. Saved history and the server keep every line.
  clearChatView: (serverId: string, chatId: string) => void;
  // labeled-response: replace a local pending placeholder (matched by
  // pendingLabel) with the server's echo.  Returns true if a match was
  // found.  Caller falls back to addMessage on miss.
  confirmPendingMessage: (
    serverId: string,
    bufferId: string,
    label: string,
    updates: Partial<Message>,
  ) => boolean;
  failPendingMessage: (
    serverId: string,
    bufferId: string,
    label: string,
    reason?: string,
  ) => void;
  // Marks the newest pending message in a buffer failed, for a refusal the
  // server did not label. Returns false when nothing was pending.
  failLatestPendingMessage: (
    serverId: string,
    bufferId: string,
    reason: string,
  ) => boolean;
  // Sends each line as a message of its own, under a label and with a pending
  // row of its own, so the server's answer to one line settles only that line.
  sendPendingLines: (send: {
    serverId: string;
    bufferId: string;
    target: string;
    lines: readonly string[];
    userId: string;
    replyMessage: Message | null;
    retriedLabels?: string[];
    statusPrefix?: string;
  }) => void;
  // Sends a failed message again the way it was first sent, in the parts one
  // line carries, as a reply when it was one.
  resendFailedMessage: (messageId: string) => void;
  addGlobalNotification: (notification: {
    type: "fail" | "warn" | "note";
    command: string;
    code: string;
    message: string;
    target?: string;
    serverId: string;
  }) => void;
  clearGlobalNotifications: () => void;
  syncNotificationPermission: () => void;
  appendRawLogLine: (entry: {
    serverId: string;
    direction: "tx" | "rx" | "info";
    line: string;
  }) => void;
  clearRawLog: (serverId: string) => void;
  selectServer: (
    serverId: string | null,
    options?: { clearSelection?: boolean },
  ) => void;
  selectChannel: (
    channelId: string | null,
    options?: { navigate?: boolean; hasSentJoin?: boolean },
  ) => void;
  selectPrivateChat: (
    privateChatId: string | null,
    options?: { navigate?: boolean },
  ) => void;
  openPrivateChat: (serverId: string, username: string) => void;
  deletePrivateChat: (serverId: string, privateChatId: string) => void;
  pinPrivateChat: (serverId: string, privateChatId: string) => void;
  unpinPrivateChat: (serverId: string, privateChatId: string) => void;
  reorderPrivateChats: (serverId: string, privateChatIds: string[]) => void;
  markChannelAsRead: (serverId: string, channelId: string) => void;
  reorderChannels: (serverId: string, channelIds: string[]) => void;
  connectToSavedServers: () => void; // New action to load servers from localStorage
  reconnectServer: (serverId: string) => Promise<void>; // Reconnect to an existing server
  deleteServer: (serverId: string) => void; // New action to delete a server
  updateServer: (serverId: string, config: Partial<ServerConfig>) => boolean; // Update server configuration; false when storage refused it
  setServerEnabled: (serverId: string, isEnabled: boolean) => void;
  capAck: (serverId: string, key: string, capabilities: string) => void; // Handle CAP ACK
  // UI actions
  toggleAddServerModal: (
    isOpen?: boolean,
    prefillDetails?: ConnectionDetails | null,
  ) => void;
  // Edit a bouncer-bound child server through the BouncerNetworksPanel
  // (parent's inline form) instead of the generic AddServerModal --
  // most ServerConfig fields are unused / inherited from the parent
  // for bouncer-bound rows, so the panel's narrower form is the right UX.
  editBouncerNetwork: (childServerId: string) => void;
  consumePendingBouncerEdit: () => void;
  requestDeleteServer: (serverId: string) => void;
  requestDeleteBouncerNetwork: (bouncerServerId: string, netid: string) => void;
  confirmRemoveServer: (shouldDeleteHistory: boolean) => void;
  cancelRemoveServer: () => void;
  cancelDeleteServer: () => void;
  cancelDisconnectNetwork: () => void;
  confirmDisconnectNetwork: (shouldDeleteHistory: boolean) => void;
  confirmDisconnectBouncer: (shouldDeleteHistory: boolean) => void;
  setBouncerGroupAccent: (parentServerId: string, hex: string | null) => void;
  openPage: (page: AppPage) => void;
  closePage: () => void;
  openProfile: (serverId: string, username: string) => void;
  openBot: (serverId: string, botNick?: string) => void;
  closeProfile: () => void;
  // With no argument: closed opens Go to, open flips the mode.
  toggleQuickActions: (isOpen?: boolean) => void;
  openQuickActions: (mode: QuickActionsMode, scope?: SearchScope) => void;
  openSearchResults: (
    query: SearchQuery,
    options?: { isLive?: boolean; isPaneKept?: boolean },
  ) => void;
  closeSearchResults: () => void;
  setSearchChatShown: (isChatShown: boolean, hitMessageId?: string) => void;
  // Selects the joined channel or the private chat with this nick, opening it
  // when needed, and returns its id.
  openChat: (serverId: string, target: string) => string | null;
  revealMessage: (messageId: string) => void;
  clearMessageJump: () => void;
  requestChatInputFocus: () => void;
  clearChatInputFocus: () => void;
  setReplyTarget: (chatKey: string, message: Message | null) => void;
  saveScrollPosition: (
    chatKey: string,
    position: { scrollTop: number; visibleCount: number } | null,
  ) => void;
  recordMention: (entry: MentionEntry) => void;
  // Marks the mention seen and scrolls its channel to it.
  jumpToMention: (entry: MentionEntry) => void;
  dismissMentions: (channelKey: string) => void;
  markAllMentionsSeen: () => void;
  // Marks every chat on one server, or on every server, read.
  markAllRead: (serverId?: string) => void;
  setTopicModalRequest: (serverId: string, channelId: string) => void;
  clearTopicModalRequest: () => void;
  toggleDarkMode: () => void;
  toggleMobileMenu: (isOpen?: boolean) => void;
  toggleMemberList: (isVisible?: boolean) => void;
  toggleChannelList: (isOpen?: boolean) => void;
  updateSidebarPreferences: (preferences: {
    channelList?: { isVisible: boolean; width: number };
    memberList?: { isVisible: boolean; width: number };
  }) => void;
  requestBotCommandPick: (
    serverId: string,
    botNick: string,
    command: import("../types").BotCommand,
  ) => void;
  clearBotCommandPickRequest: () => void;
  requestComposerCommand: (
    serverId: string,
    botNick: string,
    name: string,
  ) => void;
  clearComposerCommandRequest: () => void;
  toggleServerMenu: (isOpen?: boolean) => void;
  // New modal actions for QuickActions
  toggleTopicModal: (
    isOpen: boolean,
    context?: { serverId: string; channelId: string },
  ) => void;
  setInviteUserRequest: (
    serverId: string | null,
    channelId: string | null,
  ) => void;
  openMedia: (
    url: string,
    sourceMsgId?: string,
    serverId?: string,
    channelId?: string,
  ) => void;
  // Show an attachment that only exists as a blob decrypted in this tab.
  openDecryptedMedia: (url: string, type: MediaType) => void;
  openTopicMedia: (url: string, serverId: string, channelId: string) => void;
  openMediaExplorer: (serverId: string, channelId: string) => void;
  closeMedia: () => void;
  playMedia: (
    url: string,
    type: "video" | "audio" | "embed",
    thumbnailUrl?: string,
    msgid?: string,
    serverId?: string,
    channelId?: string,
  ) => void;
  pauseActiveMedia: () => void;
  resumeActiveMedia: () => void;
  stopActiveMedia: () => void;
  setMediaInlineVisible: (visible: boolean, currentTime?: number) => void;
  setActiveMediaThumbnail: (url: string, thumbnailUrl: string) => void;
  setIsNarrowView: (isNarrow: boolean) => void;
  showContextMenu: (
    x: number,
    y: number,
    type: "server" | "channel" | "user" | "message",
    itemId: string,
  ) => void;
  hideContextMenu: () => void;
  setMobileViewActiveColumn: (column: layoutColumn) => void;
  setHomeView: (view: "plugins" | undefined) => void;
  setMobileView: (view: layoutColumn) => void;
  // Server notices popup actions
  toggleServerNoticesPopup: (isOpen?: boolean) => void;
  minimizeServerNoticesPopup: (isMinimized?: boolean) => void;
  // Shimmer actions
  triggerServerShimmer: (serverId: string) => void;
  clearServerShimmer: (serverId: string) => void;
  // Settings actions
  updateGlobalSettings: (settings: Partial<GlobalSettings>) => void;
  // Ignore list actions
  addToIgnoreList: (pattern: string) => void;
  removeFromIgnoreList: (pattern: string) => void;
  // Attachment actions
  addInputAttachment: (attachment: Attachment) => void;
  removeInputAttachment: (attachmentId: string) => void;
  clearInputAttachments: () => void;
  // obbyircd INVITELINK management
  loadInvitations: (serverId: string) => void;
  createInvitation: (
    serverId: string,
    channel?: string,
    description?: string,
  ) => void;
  deleteInvitation: (serverId: string, shareId: string) => void;
  // Metadata actions
  metadataGet: (serverId: string, target: string, keys: string[]) => void;
  metadataList: (serverId: string, target: string) => void;
  metadataSet: (
    serverId: string,
    target: string,
    key: string,
    value?: string,
    visibility?: string,
  ) => void;
  metadataClear: (serverId: string, target: string) => void;
  metadataSub: (serverId: string, keys: string[]) => void;
  metadataUnsub: (serverId: string, keys: string[]) => void;
  metadataSubs: (serverId: string) => void;
  metadataSync: (serverId: string, target: string) => void;
  sendRaw: (serverId: string, command: string) => void;
  // draft/bot-tools UI helpers + control signals.
  aiWorkflowSetCollapsed: (
    serverId: string,
    workflowId: string,
    collapsed: boolean,
  ) => void;
  aiWorkflowDismiss: (serverId: string, workflowId: string) => void;
  // Un-dismiss + expand. Used to reopen a workflow card from its
  // final-response PRIVMSG after the user has closed the tray entry.
  aiWorkflowReopen: (serverId: string, workflowId: string) => void;
  // Send an `action` message (cancel / approve / reject / input) to the
  // bot's nick via TAGMSG carrying `+draft/bot-tools`.
  aiSendAction: (
    serverId: string,
    botNick: string,
    action: import("../lib/botTools").AiActionMessage,
  ) => void;
}

// A chat that shows the past keeps its newest rows aside, and a message that
// still waits for its answer can be among them, so we change it where it is kept.
function withPendingRows(
  state: AppState,
  channelKey: string,
  label: string,
  change: (msg: Message) => Message,
  arrange: (rows: Message[]) => Message[] = (rows) => rows,
): Pick<AppState, "messages" | "historyWindows"> | null {
  let isFound = false;
  const changed = (rows: Message[]) =>
    arrange(
      rows.map((msg) => {
        if (!hasLabel(msg, label)) return msg;
        isFound = true;
        return change(msg);
      }),
    );
  const shown = state.messages[channelKey];
  const window = state.historyWindows[channelKey];
  const next = {
    messages: shown
      ? { ...state.messages, [channelKey]: changed(shown) }
      : state.messages,
    historyWindows: window
      ? {
          ...state.historyWindows,
          [channelKey]: { ...window, present: changed(window.present) },
        }
      : state.historyWindows,
  };
  return isFound ? next : null;
}

// Helper functions for per-server tab selections
const getServerSelection = (state: AppState, serverId: string) => {
  return (
    state.ui.perServerSelections[serverId] || {
      selectedChannelId: null,
      selectedPrivateChatId: null,
    }
  );
};

const setServerSelection = (
  state: AppState,
  serverId: string,
  selection: {
    selectedChannelId: string | null;
    selectedChannelName?: string | null;
    selectedPrivateChatId: string | null;
    selectedPrivateChatUsername?: string | null;
  },
) => {
  return {
    ...state.ui.perServerSelections,
    [serverId]: selection,
  };
};

const getCurrentSelection = (state: AppState) => {
  if (!state.ui.selectedServerId) {
    return {
      selectedChannelId: null,
      selectedPrivateChatId: null,
    };
  }
  return getServerSelection(state, state.ui.selectedServerId);
};

/** Where leaving a call on this server should land: the most recently
 *  selected ordinary channel or private chat that still exists, otherwise
 *  the first ordinary channel. Exported as a pure function so the fallback
 *  is directly testable without going through a component. */
export function resolveCallReturnTarget(
  state: AppState,
  serverId: string,
): { type: "channel" | "privateChat"; id: string } | null {
  const server = state.servers.find((s) => s.id === serverId);
  if (!server) return null;

  for (const id of getSelectionHistory(serverId)) {
    const channel = server.channels.find((c) => c.id === id);
    if (channel) {
      if (classifyChannelName(channel.name) === "text") {
        return { type: "channel", id: channel.id };
      }
      continue;
    }
    const privateChat = server.privateChats?.find((pc) => pc.id === id);
    if (privateChat) return { type: "privateChat", id: privateChat.id };
  }

  const firstText = server.channels.find(
    (c) => classifyChannelName(c.name) === "text",
  );
  return firstText ? { type: "channel", id: firstText.id } : null;
}

// Create store with Zustand
let searchSession = 0;

const useStore = create<AppState>((set, get) => ({
  servers: [],
  currentUser: null,
  isConnecting: false,
  connectingServerId: null,
  isAddingNewServer: false,
  connectionError: null,
  messages: {},
  historyWindows: {},
  e2eeSessions: {},
  e2eeSelfFingerprint: null,
  e2eeOtrSelfFingerprint: null,
  e2eeVerifyTarget: null,
  typingUsers: {},
  replyTargets: {},
  scrollPositions: {},
  typingTimers: {},
  notificationPermission: globalThis.Notification?.permission ?? null,
  globalNotifications: [],
  serverAlerts: {},
  channelList: {},
  channelListBuffer: {},
  channelListFilters: {},
  listingInProgress: {},
  channelMetadataCache: {},
  channelMetadataFetchQueue: {},
  metadataSubscriptions: {},
  metadataBatches: {},
  activeBatches: {},
  userMetadataRequested: {},
  metadataChangeCounter: 0,
  bouncers: {},
  pendingNetworkDeletes: {},
  whoisData: {},
  inviteLinks: {},
  pendingRegistration: null,
  pendingTotpStepUp: null,
  channelKeyPrompt: null,
  twofaStatus: {},
  twofaCredentials: {},
  pendingTwofaChallenge: null,
  tictactoe: { games: {}, open: null },
  channelOrder: loadChannelOrder(),
  bouncerGroupAccents: storage.bouncerGroupAccents.load(),
  mentionLog: storage.mentionLog.load(),
  processedMessageIds: new Set<string>(),
  hasConnectedToSavedServers: false,
  aiWorkflows: {},
  selectedServerId: null,

  // UI state
  ui: {
    selectedServerId: loadSelectedServerId(),
    perServerSelections: loadUISelections().perServerSelections, // Load immediately from localStorage
    sidebarPreferences: loadUISelections().sidebarPreferences || {
      channelList: { isVisible: true, width: 264 },
      memberList: { isVisible: true, width: 280 },
    },
    isAddServerModalOpen: false,
    page: null,
    sidePane: null,
    pendingBouncerEdit: null,
    disconnectConfirmTarget: null,
    removeServerConfirmTarget: null,
    disconnectNetworkConfirmTarget: null,
    quickActions: null,
    messageJump: null,
    isDarkMode: true,
    isNarrowView:
      typeof window !== "undefined"
        ? window.matchMedia(NARROW_VIEW_QUERY).matches
        : false,
    isMobileMenuOpen: false,
    isMemberListVisible:
      // Only restore member list on startup if the window is wide enough for the sidebar.
      // At intermediate widths the member list replaces the chat area which is bad UX on startup.
      typeof window !== "undefined" &&
      !window.matchMedia("(max-width: 1080px)").matches
        ? (loadUISelections().sidebarPreferences?.memberList.isVisible ?? true)
        : false,
    isChannelListVisible:
      loadUISelections().sidebarPreferences?.channelList.isVisible ?? true,
    mobileViewActiveColumn: "serverList", // Always start on server/channel list, never auto-navigate to chat
    isChatAwayFromPresent: false,
    isAppFocused: isAppInFront(),
    isServerMenuOpen: false,
    contextMenu: {
      isOpen: false,
      x: 0,
      y: 0,
      type: "server",
      itemId: null,
    },
    prefillServerDetails: null,
    pendingBotCommandPick: null,
    pendingComposerCommand: null,
    inputAttachments: [],
    // Link security warning modal state
    linkSecurityWarnings: [],
    // Server notices popup state
    isServerNoticesPopupOpen: false,
    serverNoticesPopupMinimized: false,
    // Profile view request
    profileViewRequest: null,
    topicModalRequest: null,
    // Chat input focus request
    shouldFocusChatInput: false,
    // Request state for ChatArea modals
    inviteUserRequest: null,
    openedMedia: null,
    activeMedia: null,
  },
  serverAccents: Object.fromEntries(
    loadSavedServers()
      .filter((s) => s.accentColor)
      .map((s) => [s.id, s.accentColor as string]),
  ),
  globalSettings: {
    enableNotifications: false,
    notificationSound: "/sounds/notif1.mp3",
    enableNotificationSounds: true,
    notificationVolume: 0.4, // 40% volume by default
    enableHighlights: true,
    coloredNicknames: false,
    formatTopics: true,
    sendTypingNotifications: true,
    stripImageMetadata: true,
    keepConnectionAlive: true,
    checkForReleases: true,
    bridgedUsers: true,
    // Event visibility settings (enabled by default)
    showEvents: true,
    showNickChanges: true,
    showJoinsParts: true,
    showQuits: true,
    showKicks: true,
    showModeChanges: true,
    collapseEvents: true,
    // Custom mentions
    customMentions: [],
    // Ignore list
    ignoreList: ["HistServ!*@*"],
    keepHistory: true,
    pushMethod: "fcm",
    historyLimitMb: 500,
    // Hosted chat mode settings
    nickname: "",
    accountName: "",
    accountPassword: "",
    // Multiline settings
    enableMultilineInput: true,
    multilineOnShiftEnter: true,
    autoFallbackToSingleLine: true,
    nameInReplies: true,
    // Media settings
    mediaVisibilityLevel: 1 as MediaVisibilityLevel,
    mediaAllowedHosts: [],
    // Markdown settings
    enableMarkdownRendering: false,
    showMotd: true,
    showServerReplies: true,
    // Status messages
    awayMessage: "",
    autoAwayMinutes: 0,
    quitMessage: "",
    // Theme and typography
    ...DEFAULT_THEME_SETTINGS,
    ...DEFAULT_TYPOGRAPHY,
    ...DEFAULT_CHAT_LOOK,
    // Call device settings -- null means the system default
    callAudioInput: null,
    callVideoInput: null,
    callAudioOutput: null,
    callCameraFacing: "user",
    callEchoCancellation: true,
    callNoiseSuppression: true,
    callAutoGainControl: true,
    ...loadSavedGlobalSettings(), // Load saved settings from localStorage
  },

  // IRC client actions
  connect: async (
    name,
    host,
    port,
    nickname,
    _saslEnabled,
    password,
    saslAccountName,
    saslPassword,
    registerAccount,
    registerEmail,
    registerPassword,
    isNewServer,
    oauthConfig,
    serverId,
  ) => {
    const state = get();
    // One network can hold several accounts, so a saved server is the same
    // one only when the address and the login both match.
    const existingSavedServer = serverId
      ? loadSavedServers().find((s) => s.id === serverId)
      : loadSavedServers().find(
          (s) =>
            normalizeHost(s.host) === normalizeHost(host) &&
            s.port === port &&
            s.nickname === nickname &&
            (s.saslAccountName ?? "") === (saslAccountName ?? ""),
        );
    const targetId = serverId ?? existingSavedServer?.id;
    const existingServer = state.servers.find(
      (s) => s.id === targetId && s.isConnected,
    );
    if (existingServer) {
      if (isNewServer) get().selectServer(existingServer.id);
      return existingServer;
    }

    set({
      isConnecting: true,
      isAddingNewServer: isNewServer,
      connectionError: null,
    });

    const knownServer = state.servers.find((s) => s.id === targetId);
    const newServerId =
      isNewServer && !knownServer ? (targetId ?? uuidv4()) : undefined;
    if (newServerId) {
      set((state) => ({
        servers: [
          ...state.servers,
          {
            id: newServerId,
            name: name || normalizeHost(host),
            host: normalizeHost(host),
            port,
            channels: [],
            privateChats: [],
            isConnected: false,
            connectionState: "connecting",
            users: [],
          },
        ],
      }));
      get().selectServer(newServerId);
    }

    try {
      // Auth-handler reads OAuth out of localStorage when SASL fires, so
      // persist any caller-supplied oauth config BEFORE opening the
      // socket -- otherwise the first SASL turn would race past it.
      const mergedOauth = oauthConfig ?? existingSavedServer?.oauth;
      if (oauthConfig && existingSavedServer?.id) {
        const pre = loadSavedServers();
        const idx = pre.findIndex((s) => s.id === existingSavedServer.id);
        if (idx !== -1) {
          pre[idx] = { ...pre[idx], oauth: oauthConfig };
          if (!saveServersToLocalStorage(pre))
            throw new Error(
              t`Storage is full. Remove the chat background or custom CSS.`,
            );
        }
      }
      const oauthBearerEnabled = !!(
        mergedOauth?.enabled &&
        (mergedOauth.accessToken || mergedOauth.idToken)
      );
      const server = await ircClient.connect(
        name,
        host,
        port,
        nickname,
        password,
        saslAccountName,
        saslPassword,
        existingSavedServer?.id ?? newServerId,
        oauthBearerEnabled,
      );

      // Save server to localStorage
      const savedServers: ServerConfig[] = loadSavedServers();

      // Ensure host is in URL format for storage
      const urlHost = ensureUrlFormat(host, port);

      const savedServer = savedServers.find((s) => s.id === server.id);
      const channelsToJoin = savedServer?.channels || [];
      const updatedServers = savedServers.filter((s) => s.id !== server.id);

      updatedServers.push({
        // We keep every saved field this connection does not set, such as the accent colour.
        ...savedServer,
        id: server.id,
        name: server.name,
        host: urlHost, // Always save as full URL
        port,
        nickname,
        saslEnabled: !!saslPassword,
        password,
        channels: channelsToJoin,
        saslAccountName,
        saslPassword,
        // Connecting a server turns it on.
        enabled: undefined,
        // Preserve existing addedAt timestamp or set current time for new servers
        addedAt: savedServer?.addedAt || Date.now(),
        oauth: mergedOauth ?? savedServer?.oauth,
      });
      if (!saveServersToLocalStorage(updatedServers)) notifyStorageFull();

      set((state) => {
        const existingServerIndex = state.servers.findIndex(
          (s) => s.id === server.id,
        );
        if (existingServerIndex !== -1) {
          const updatedServers = [...state.servers];
          const existingServer = updatedServers[existingServerIndex];
          updatedServers[existingServerIndex] = {
            ...existingServer,
            ...server,
            id: existingServer.id,
            // We keep our own rows, which hold the members, topics, read markers and left marks that the client's copies never receive.
            channels: withLeftChannels(
              existingServer.id,
              existingServer.channels,
            ),
            privateChats: existingServer.privateChats,
            isDisabled: false,
          };
          return {
            servers: updatedServers,
            connectingServerId: server.id,
          };
        }
        return {
          servers: [...state.servers, server],
          connectingServerId: server.id,
        };
      });

      // Check for localhost connection warning (unencrypted ws://)
      const isLocalhost = host === "localhost" || host === "127.0.0.1";
      if (isLocalhost) {
        const savedServers = loadSavedServers();
        const serverConfig = savedServers.find((s) => s.id === server.id);

        // Only show warning if not already skipped
        if (!serverConfig?.skipLocalhostWarning) {
          set((state) => ({
            ui: {
              ...state.ui,
              linkSecurityWarnings: [
                ...state.ui.linkSecurityWarnings,
                { serverId: server.id, timestamp: Date.now() },
              ],
            },
          }));
        }
      }

      // Join saved channels - now handled in the ready event handler
      // for (const channelName of channelsToJoin) {
      //   get().joinChannel(server.id, channelName);
      // }

      // Set up pending account registration if requested
      if (registerAccount && registerPassword) {
        set({
          pendingRegistration: {
            serverId: server.id,
            account: nickname, // Use nickname as account name for now
            email: registerEmail?.trim() || "*",
            password: registerPassword,
          },
        });
      }

      return server;
    } catch (error) {
      if (error instanceof ConnectionClosedError) {
        set({ isConnecting: false });
        throw error;
      }
      // A server that never connected has no saved login to retry with, so
      // we take its entry back and the form keeps what was typed.
      if (newServerId && !existingSavedServer) {
        get().deleteServer(newServerId);
        set({
          isConnecting: false,
          connectionError:
            error instanceof Error ? error.message : "Unknown error",
        });
        throw error;
      }
      // Even if connection fails, add the server to the store as disconnected
      // so it appears in the UI and can be reconnected later
      const disconnectedServer: Server = {
        id: uuidv4(),
        name: name || host,
        host,
        port,
        channels: [],
        privateChats: [],
        isConnected: false,
        connectionState: "disconnected",
        users: [],
      };

      set((state) => {
        const existingServerIndex = state.servers.findIndex(
          (s) => s.id === (targetId ?? newServerId),
        );
        if (existingServerIndex !== -1) {
          // Update existing server to disconnected
          const updatedServers = [...state.servers];
          updatedServers[existingServerIndex] = {
            ...updatedServers[existingServerIndex],
            isConnected: false,
            connectionState: "disconnected",
          };
          return {
            servers: updatedServers,
            isConnecting: false,
            connectionError:
              error instanceof Error ? error.message : "Unknown error",
          };
        }
        return {
          servers: [...state.servers, disconnectedServer],
          isConnecting: false,
          connectionError:
            error instanceof Error ? error.message : "Unknown error",
        };
      });

      throw error;
    }
  },

  disconnect: (serverId) => {
    clearServerConnectionTimeout(serverId);
    releaseServerVoiceClients(serverId);
    const quitMessage = get().globalSettings.quitMessage;
    ircClient.disconnect(serverId, quitMessage);

    // Clear ready handler processed flag to allow reconnection
    readyProcessedServers.delete(serverId);

    set((state) => {
      const updatedServers = state.servers.map((server) => {
        if (server.id === serverId) {
          return {
            ...server,
            isConnected: false,
            connectionState: "disconnected" as const,
          };
        }
        return server;
      });

      let newUi = { ...state.ui };
      if (state.ui.selectedServerId === serverId) {
        const nextServer = updatedServers.find(
          (s) => s.isConnected && s.id !== serverId,
        );
        if (nextServer) {
          const serverSelection = getServerSelection(state, nextServer.id);
          newUi = {
            ...newUi,
            selectedServerId: nextServer.id,
            perServerSelections: setServerSelection(
              state,
              nextServer.id,
              serverSelection,
            ),
          };
        } else {
          newUi = {
            ...newUi,
            selectedServerId: null,
          };
        }
      }

      const clearConnectionState =
        state.connectingServerId === serverId
          ? { isConnecting: false, connectingServerId: null }
          : {};

      return {
        servers: updatedServers,
        ...clearConnectionState,
        ui: newUi,
      };
    });
  },

  // obbyircd INVITELINK actions: thin wrappers over sendRaw that
  // also flip the loading flag so UI components can render
  // spinners.  Replies stream back asynchronously and are merged in
  // the dedicated invitelink store-handler (store/handlers/invitelink.ts).
  loadInvitations: (serverId) => {
    set((state) => ({
      inviteLinks: {
        ...state.inviteLinks,
        [serverId]: {
          ...(state.inviteLinks[serverId] ?? { entries: [], loading: false }),
          entries: [],
          loading: true,
          error: undefined,
        },
      },
    }));
    ircClient.sendRaw(serverId, "INVITELINK LIST");
  },
  createInvitation: (serverId, channel, description) => {
    let line = "INVITELINK CREATE";
    const ch = channel?.trim();
    const desc = description?.trim();
    if (ch && ch !== "*") {
      line += ` ${ch}`;
      if (desc) line += ` :${desc}`;
    } else if (desc) {
      line += ` * :${desc}`;
    }
    ircClient.sendRaw(serverId, line);
  },
  deleteInvitation: (serverId, shareId) => {
    ircClient.sendRaw(serverId, `INVITELINK DELETE ${shareId}`);
  },

  joinChannel: (serverId, channelName, key, options) => {
    // A bouncer's control connection holds no channels and never answers a JOIN.
    if (get().servers.find((s) => s.id === serverId)?.isBouncerControl) return;
    const joinedName = ircClient.withChannelPrefix(serverId, channelName);
    // A channel the user was removed from or left stays theirs to rejoin, so a join nobody asked for passes it by, under the name as saved too because the server names its channel prefixes only after it greets us.
    if (
      options?.isAutomatic &&
      (leftReasonOf(serverId, channelName) ||
        leftReasonOf(serverId, joinedName))
    )
      return;
    const isReturning = !!leftReasonOf(serverId, joinedName);
    const channel = ircClient.joinChannel(serverId, channelName, key, {
      isReturning,
      deferHistory: options?.isAutomatic,
    });
    if (channel) {
      if (key) markKeyedJoin(serverId, channel.name);
      setAutomaticJoin(serverId, channel.name, !!options?.isAutomatic);
      const isSameChannel = (name: string) =>
        name.toLowerCase() === channel.name.toLowerCase();
      set((state) => {
        const updatedServers = state.servers.map((server) => {
          if (server.id === serverId) {
            // Check if channel already exists in store
            const existingChannel = server.channels.find((c) =>
              isSameChannel(c.name),
            );
            if (existingChannel) {
              // Channel already exists, don't add duplicate
              return server;
            }
            return {
              ...server,
              channels: [...server.channels, channel],
            };
          }
          return server;
        });

        // We skip bouncer sessions because the bouncer rejoins their channels itself.
        const currentServer = state.servers.find((s) => s.id === serverId);
        const isBouncerSession =
          !!currentServer?.isBouncerControl || !!currentServer?.bouncerNetid;
        const isNewRow = !currentServer?.channels.some((c) =>
          isSameChannel(c.name),
        );
        if (isBouncerSession) {
          if (isNewRow) markPendingJoin(serverId, channel.name);
        } else {
          const savedServers = loadSavedServers();
          const savedServer = savedServers.find((s) => s.id === serverId);
          // A restored saved list can hold an entry that is no name.
          const isSavedChannel = (name: unknown) =>
            typeof name === "string" && isSameChannel(name);
          if (savedServer && !savedServer.channels.some(isSavedChannel)) {
            // We track only channels this join adds to the saved list, so a refused autojoin keeps the channels the user saved.
            markPendingJoin(serverId, channel.name);
            savedServer.channels.push(channel.name);
            saveServersToLocalStorage(savedServers);
          }
        }

        // Update channelOrder state to include the new channel
        const currentOrder = state.channelOrder[serverId] || [];
        if (!currentOrder.some(isSameChannel)) {
          const newChannelOrder = {
            ...state.channelOrder,
            [serverId]: [...currentOrder, channel.name],
          };
          saveChannelOrder(newChannelOrder);

          return {
            servers: updatedServers,
            channelOrder: newChannelOrder,
          };
        }

        return {
          servers: updatedServers,
        };
      });
    }
  },

  leaveChannel: (serverId, channelName, reason) => {
    // A voice call keeps running after its view unmounts, so leaving the
    // channel is the only thing left that can end it.
    releaseVoiceClient(serverId, channelName);
    // A bouncer keeps a channel we were kicked from on its list until we part it, so we send PART for a channel we are already out of as well.
    ircClient.leaveChannel(serverId, channelName, reason);
    get().forgetChannel(serverId, channelName);
  },

  forgetChannel: (serverId, channelName) => {
    const isForgotten = (name: string) =>
      name.toLowerCase() === channelName.toLowerCase();
    ircClient.forgetChannel(serverId, channelName);
    saveLeftReason(serverId, channelName, undefined);
    setDraft(serverId, channelName, "");
    const forgotten = get()
      .servers.find((s) => s.id === serverId)
      ?.channels.find((c) => isForgotten(c.name));
    if (forgotten) get().setReplyTarget(`${serverId}-${forgotten.id}`, null);
    set((state) => {
      const updatedServers = state.servers.map((server) => {
        if (server.id === serverId) {
          return {
            ...server,
            channels: server.channels.filter(
              (channel) => !isForgotten(channel.name),
            ),
          };
        }
        return server;
      });

      // Skip for bouncer sessions (see joinChannel).
      const currentServer = updatedServers.find((s) => s.id === serverId);
      const isBouncerSession =
        !!currentServer?.isBouncerControl || !!currentServer?.bouncerNetid;
      if (!isBouncerSession) {
        const savedServers = loadSavedServers();
        const savedServer = savedServers.find((s) => s.id === serverId);
        if (savedServer) {
          // A restored saved list can hold an entry that is no name, and we drop it here too.
          savedServer.channels = savedServer.channels.filter(
            (name: unknown) => typeof name === "string" && !isForgotten(name),
          );
          saveServersToLocalStorage(savedServers);
        }
      }

      // Update channelOrder to remove the channel
      const currentOrder = state.channelOrder[serverId] || [];
      const newChannelOrder = {
        ...state.channelOrder,
        [serverId]: currentOrder.filter((name) => !isForgotten(name)),
      };
      saveChannelOrder(newChannelOrder);

      // Clear selection if the left channel was the selected one
      const currentSelection = getServerSelection(state, serverId);
      const server = state.servers.find((s) => s.id === serverId);
      const leftChannel = server?.channels.find((c) => isForgotten(c.name));

      let updatedUI = state.ui;
      if (
        leftChannel &&
        currentSelection?.selectedChannelId === leftChannel.id
      ) {
        // Leaving a call on a narrow layout goes back to the channel list
        // rather than opening whichever conversation happens to be first.
        const backToList =
          state.ui.isNarrowView && classifyChannelName(channelName) !== "text";
        const remainingChannels =
          updatedServers.find((s) => s.id === serverId)?.channels || [];
        const nextChannel = backToList ? null : remainingChannels[0] || null;
        updatedUI = {
          ...state.ui,
          mobileViewActiveColumn: backToList
            ? "serverList"
            : state.ui.mobileViewActiveColumn,
          perServerSelections: setServerSelection(state, serverId, {
            selectedChannelId: nextChannel?.id || null,
            selectedChannelName: nextChannel?.name || null,
            selectedPrivateChatId: null,
            selectedPrivateChatUsername: null,
          }),
        };
      }

      return {
        servers: updatedServers,
        channelOrder: newChannelOrder,
        ui: updatedUI,
      };
    });

    patchUISelections({
      selectedServerId: get().ui.selectedServerId,
      perServerSelections: get().ui.perServerSelections,
    });
    dropPacedRequest(serverId, channelName);
    const nextChannelName = getServerSelection(
      get(),
      serverId,
    ).selectedChannelName;
    if (nextChannelName) {
      sendNowIfQueued(serverId, nextChannelName);
      sendNowIfQueued(serverId, gapFillKey(nextChannelName));
    }
  },

  sendMessage: (serverId, channelId, content) => {
    const server = get().servers.find((s) => s.id === serverId);
    const pm = server?.privateChats?.find((p) => p.id === channelId);
    if (pm && routeOutgoingPM(serverId, pm.username, content) !== "none")
      return;
    ircClient.sendMessage(serverId, channelId, content);
  },

  startE2EESession: (serverId, nick, scheme) =>
    scheme === "otr" ? otrStart(serverId, nick) : e2eeStart(serverId, nick),
  acceptE2EEOffer: (serverId, nick) => e2eeAccept(serverId, nick),
  rejectE2EEOffer: (serverId, nick) => e2eeReject(serverId, nick),
  resumeE2EEIfKnown: (serverId, nick) => e2eeResume(serverId, nick),
  resetE2EESession: (serverId, nick) => {
    const session = get().e2eeSessions[e2eeSessionKey(serverId, nick)];
    if (session && "scheme" in session && session.scheme === "otr")
      otrEnd(serverId, nick);
    else e2eeReset(serverId, nick);
  },
  dropE2EESessionsForServer: (serverId) => {
    const prefix = `${serverId}:`;
    for (const key of Object.keys(get().e2eeSessions)) {
      if (!key.startsWith(prefix)) continue;
      const nick = key.slice(prefix.length);
      const session = get().e2eeSessions[key];
      if (session && "scheme" in session && session.scheme === "otr")
        otrEnd(serverId, nick);
      else e2eeDrop(serverId, nick);
    }
  },
  verifyE2EESession: (serverId, nick) => {
    const session = get().e2eeSessions[e2eeSessionKey(serverId, nick)];
    if (session && "scheme" in session && session.scheme === "otr")
      otrVerify(serverId, nick);
    else e2eeVerify(serverId, nick);
  },
  trustE2EEChangedKey: (serverId, nick) => {
    const session = get().e2eeSessions[e2eeSessionKey(serverId, nick)];
    if (session && "scheme" in session && session.scheme === "otr")
      trustOtrChangedKey(serverId, nick);
    else e2eeTrustChangedKey(serverId, nick);
  },
  openE2EEVerify: (serverId, nick) =>
    set({ e2eeVerifyTarget: { serverId, nick } }),
  closeE2EEVerify: () => set({ e2eeVerifyTarget: null }),

  redactMessage: (
    serverId: string,
    target: string,
    msgid: string,
    reason?: string,
  ) => {
    ircClient.sendRedact(serverId, target, msgid, reason);
  },

  verifyAccount: (serverId: string, account: string, code: string) => {
    ircClient.verifyAccount(serverId, account, code);
  },

  claimNick: (serverId, account, email, password) => {
    if (!ircClient.isSocketOpen(serverId)) return;
    const storedPassword = encodeStoredPassword(password);
    set((state) => ({
      servers: state.servers.map((server) =>
        server.id === serverId
          ? {
              ...server,
              nickClaim: { account, storedPassword, stage: "sending" },
            }
          : server,
      ),
    }));
    ircClient.registerAccount(serverId, account, email, password);
  },

  verifyNickClaim: (serverId, code) => {
    const claim = get().servers.find((s) => s.id === serverId)?.nickClaim;
    if (!claim || !ircClient.isSocketOpen(serverId)) return;
    set((state) => ({
      servers: state.servers.map((server) =>
        server.id === serverId
          ? {
              ...server,
              nickClaim: { ...claim, stage: "verifying", failure: undefined },
            }
          : server,
      ),
    }));
    ircClient.verifyAccount(serverId, claim.account, code);
  },

  hideNickPrompt: (serverId) => {
    get().updateServer(serverId, { skipNickPrompt: true });
    set((state) => ({
      servers: state.servers.map((server) =>
        server.id === serverId
          ? { ...server, isNickPromptHidden: true }
          : server,
      ),
    }));
  },

  twofaStatusQuery: (serverId) => {
    ircClient.sendRaw(serverId, "2FA STATUS");
  },
  twofaListQuery: (serverId) => {
    set((state) => ({
      twofaCredentials: { ...state.twofaCredentials, [serverId]: [] },
    }));
    ircClient.sendRaw(serverId, "2FA LIST");
  },
  twofaChallenge: (serverId, type, arg) => {
    if (arg) {
      ircClient.sendRaw(serverId, `2FA CHALLENGE ${type} ${arg}`);
    } else {
      ircClient.sendRaw(serverId, `2FA CHALLENGE ${type}`);
    }
  },
  twofaToken: (serverId, chunk) => {
    // The trailing-param form lets the chunk hold any printable byte
    // including spaces and `=` -- IRC parsers treat everything after
    // the first " :" as one parameter.
    ircClient.sendRaw(serverId, `2FA TOKEN :${chunk}`);
  },
  linkOauthCredential: (serverId, provider, bearerToken, name) => {
    // Order matches the obbyircd handler: open a session pinned to the
    // provider, stream the bearer in <=400-byte chunks, then finalize
    // by name. The server validates the buffered token (via JWKS or the
    // userinfo endpoint depending on provider config) inside ADD.
    ircClient.sendRaw(serverId, `2FA CHALLENGE oauth ${provider}`);
    const CHUNK = 400;
    for (let i = 0; i < bearerToken.length; i += CHUNK) {
      ircClient.sendRaw(
        serverId,
        `2FA TOKEN :${bearerToken.slice(i, i + CHUNK)}`,
      );
    }
    ircClient.sendRaw(serverId, `2FA ADD oauth ${name}`);
  },
  twofaAdd: (serverId, type, name, data) => {
    if (data === undefined) {
      ircClient.sendRaw(serverId, `2FA ADD ${type} ${name}`);
    } else {
      ircClient.sendRaw(serverId, `2FA ADD ${type} ${name} ${data}`);
    }
  },
  twofaRemove: (serverId, id) => {
    ircClient.sendRaw(serverId, `2FA REMOVE ${id}`);
  },
  twofaEnable: (serverId) => {
    ircClient.sendRaw(serverId, "2FA ENABLE");
  },
  twofaDisable: (serverId, type, data) => {
    ircClient.sendRaw(serverId, `2FA DISABLE ${type} ${data}`);
  },
  submitTotpStepUp: (serverId, code) => {
    ircClient.sendRaw(serverId, "AUTHENTICATE TOTP");
    const b64 = btoa(code.trim());
    ircClient.sendRaw(serverId, `AUTHENTICATE ${b64}`);
    set({ pendingTotpStepUp: null });
  },
  cancelTotpStepUp: (serverId) => {
    ircClient.sendRaw(serverId, "AUTHENTICATE *");
    set({ pendingTotpStepUp: null });
  },
  closeChannelKeyPrompt: () => set({ channelKeyPrompt: null }),

  setAway: (serverId, message) => {
    forgetAutoAway(serverId);
    const awayMsg = message || get().globalSettings.awayMessage || "Away";
    ircClient.setAway(serverId, awayMsg);
  },

  clearAway: (serverId) => {
    forgetAutoAway(serverId);
    expectAutoBack(serverId);
    ircClient.clearAway(serverId);
  },

  warnUser: (serverId, channelName, username, reason) => {
    const warning = `Warning: ${reason}`;
    if (routeOutgoingPM(serverId, username, warning) !== "none") return;
    ircClient.sendRaw(serverId, `PRIVMSG ${username} :${warning}`);
  },

  kickUser: (serverId, channelName, username, reason) => {
    ircClient.sendRaw(serverId, `KICK ${channelName} ${username} :${reason}`);
  },

  banUser: (serverId, channelName, username, reason) => {
    // First ban, then kick
    ircClient.sendRaw(serverId, `MODE ${channelName} +b ${username}!*@*`);
    ircClient.sendRaw(serverId, `KICK ${channelName} ${username} :${reason}`);
  },

  banUserByNick: (serverId, channelName, username, reason) => {
    // Ban by nickname only
    ircClient.sendRaw(serverId, `MODE ${channelName} +b ${username}`);
    ircClient.sendRaw(serverId, `KICK ${channelName} ${username} :${reason}`);
  },

  banUserByHostmask: (serverId, channelName, username, reason) => {
    // Ban by hostmask - look up the user's hostname from the channel or server user list
    const state = get();
    const server = state.servers.find((s) => s.id === serverId);
    if (!server) return;

    const channelLc = channelName.toLowerCase();
    const nickLc = username.toLowerCase();
    const channel = server.channels.find(
      (c) => c.name.toLowerCase() === channelLc,
    );
    // Try to find the user in the channel's user list first, then fall back to server user list
    const user =
      channel?.users.find((u) => u.username.toLowerCase() === nickLc) ||
      server.users.find((u) => u.username.toLowerCase() === nickLc);

    // A ban has to match only the target, so we fall back to their nick when we know no host for them.
    const mask = user?.hostname ? `*!*@${user.hostname}` : `${username}!*@*`;
    ircClient.sendRaw(serverId, `MODE ${channelName} +b ${mask}`);
    ircClient.sendRaw(serverId, `KICK ${channelName} ${username} :${reason}`);
  },

  listChannels: (serverId, filters?) => {
    const state = get();
    if (state.listingInProgress[serverId]) {
      // Already listing, ignore
      return;
    }
    const server = state.servers.find((s) => s.id === serverId);
    // A server ignores LIST before registration, so we would wait forever for its end.
    if (!server?.isRegistered) return;
    const elist = server.elist;

    // Use provided filters or get stored filters
    const filterSettings = filters || state.channelListFilters[serverId] || {};

    // Clear the channel list and buffer before starting a new list
    set((state) => ({
      channelList: {
        ...state.channelList,
        [serverId]: [],
      },
      channelListBuffer: {
        ...state.channelListBuffer,
        [serverId]: [],
      },
      listingInProgress: {
        ...state.listingInProgress,
        [serverId]: true,
      },
    }));
    ircClient.listChannels(serverId, elist, filterSettings);
  },

  updateChannelListFilters: (serverId, filters) => {
    set((state) => ({
      channelListFilters: {
        ...state.channelListFilters,
        [serverId]: filters,
      },
    }));
  },

  renameChannel: (serverId, oldName, newName, reason) => {
    ircClient.renameChannel(serverId, oldName, newName, reason);
  },

  setName: (serverId, realname) => {
    ircClient.setName(serverId, realname);
  },

  changeNick: (serverId, newNick) => {
    rememberRequestedNick(serverId, newNick);
    ircClient.changeNick(serverId, newNick);
  },

  addMessage: (message) => {
    set((state) => {
      const channelKey = `${message.serverId}-${message.channelId}`;
      const currentMessages = state.messages[channelKey] || [];

      if (
        currentMessages.some(
          (existing) =>
            existing.id === message.id ||
            // We keep every part of a long send, since two parts can hold the same text and each waits for its own echo.
            (!message.pendingLabel &&
              (isSameLine(existing, message) ||
                isSameReplayedStatusRow(existing, message))),
        )
      ) {
        return state; // Don't add duplicate message
      }

      const updatedMessages = [...currentMessages, message].sort(
        compareMessageOrder,
      );

      // Cap per-channel history to prevent unbounded memory growth in long sessions.
      // A detached window moves its newer lines to the present right after, so we leave it whole.
      const cappedMessages =
        updatedMessages.length > MAX_MESSAGES_PER_CHANNEL &&
        !state.historyWindows[channelKey]
          ? updatedMessages.slice(-MAX_MESSAGES_PER_CHANNEL)
          : updatedMessages;

      return {
        messages: {
          ...state.messages,
          [channelKey]: cappedMessages,
        },
      };
    });
  },

  clearChatView: (serverId, chatId) => {
    const key = `${serverId}-${chatId}`;
    // The message list asks for an older page whenever it is short and the chat offers one, so the chat stops offering.
    const withoutOlder = <T extends { id: string }>(chat: T): T =>
      chat.id === chatId ? { ...chat, hasMoreHistory: false } : chat;
    set((state) => {
      const shown = state.messages[key] ?? [];
      const shownIds = new Set(shown.map((m) => m.id));
      const aside = (state.historyWindows[key]?.present ?? []).filter(
        (m) => !shownIds.has(m.id),
      );
      const { [key]: _, ...historyWindows } = state.historyWindows;
      const server = state.servers.find((s) => s.id === serverId);
      const holdsChat =
        server?.channels.some((c) => c.id === chatId) ||
        server?.privateChats?.some((pc) => pc.id === chatId);
      return {
        // A line still waiting for its echo stays, so a send that fails is still reported.
        messages: {
          ...state.messages,
          [key]: [...aside, ...shown].filter((m) => m.status === "pending"),
        },
        historyWindows,
        ...(holdsChat && {
          servers: state.servers.map((s) =>
            s.id === serverId
              ? {
                  ...s,
                  channels: s.channels.map(withoutOlder),
                  privateChats: s.privateChats?.map(withoutOlder),
                }
              : s,
          ),
        }),
      };
    });
  },

  confirmPendingMessage: (serverId, bufferId, label, updates) => {
    let matched = false;
    set((state) => {
      const changed = withPendingRows(
        state,
        `${serverId}-${bufferId}`,
        label,
        (msg) => ({
          ...msg,
          ...updates,
          pendingLabel: undefined,
          retriedLabels: undefined,
          status: undefined,
        }),
        (rows) => rows.sort(compareMessageOrder),
      );
      matched = !!changed;
      return changed ?? state;
    });
    return matched;
  },

  failPendingMessage: (serverId, bufferId, label, reason) => {
    set(
      (state) =>
        // A refusal of an earlier send leaves its retry waiting for its own answer.
        withPendingRows(state, `${serverId}-${bufferId}`, label, (msg) =>
          msg.pendingLabel === label
            ? {
                ...msg,
                status: "failed" as const,
                failReason: reason ?? msg.failReason,
              }
            : msg,
        ) ?? state,
    );
  },

  failLatestPendingMessage: (serverId, bufferId, reason) => {
    const channelKey = `${serverId}-${bufferId}`;
    const list = get().messages[channelKey] ?? [];
    const latest = [...list].reverse().find((m) => m.status === "pending");
    if (!latest) return false;
    set((state) => ({
      messages: {
        ...state.messages,
        [channelKey]: (state.messages[channelKey] ?? []).map((m) =>
          m.id === latest.id
            ? { ...m, status: "failed" as const, failReason: reason }
            : m,
        ),
      },
    }));
    return true;
  },

  sendPendingLines: ({
    serverId,
    bufferId,
    target,
    lines,
    userId,
    replyMessage,
    retriedLabels,
    statusPrefix,
  }) => {
    const tags = replyTags(replyMessage?.msgid);
    const labels = lines.map((content, index) => {
      const label = makeLabel();
      get().addMessage({
        id: uuidv4(),
        content,
        timestamp: new Date(),
        userId,
        channelId: bufferId,
        serverId,
        type: "message",
        reactions: [],
        replyMessage,
        mentioned: [],
        pendingLabel: label,
        retriedLabels: index === 0 ? retriedLabels : undefined,
        status: "pending",
        ...(statusPrefix && { statusPrefix }),
      });
      ircClient.sendRaw(
        serverId,
        `${withLabel(tags, label)}PRIVMSG ${target} :${content}`,
      );
      return label;
    });
    // A send that is not answered in time may still arrive, so the row says it is not confirmed and keeps its label for a late echo.
    for (const label of labels)
      whenUnanswered(serverId, () =>
        set(
          (state) =>
            withPendingRows(state, `${serverId}-${bufferId}`, label, (msg) =>
              msg.pendingLabel === label && msg.status === "pending"
                ? { ...msg, status: "unconfirmed" as const }
                : msg,
            ) ?? state,
        ),
      );
  },

  resendFailedMessage: (messageId) => {
    const state = get();
    let foundEntry: { channelKey: string; msg: Message } | null = null;
    for (const [channelKey, list] of Object.entries(state.messages)) {
      const msg = list.find((m) => m.id === messageId);
      if (msg) {
        foundEntry = { channelKey, msg };
        break;
      }
    }
    if (!foundEntry) return;
    const { channelKey, msg } = foundEntry;
    const server = state.servers.find((s) => s.id === msg.serverId);
    if (!server) return;

    // Map the message's bufferId back to the wire target (#chan or nick).
    const channel = server.channels?.find((c) => c.id === msg.channelId);
    const privateChat = server.privateChats?.find(
      (pc) => pc.id === msg.channelId,
    );
    const wireTarget = channel
      ? `${msg.statusPrefix ?? ""}${channel.name}`
      : privateChat?.username;
    if (!wireTarget || !ircClient.isSocketOpen(msg.serverId)) return;
    if (
      privateChat &&
      routeOutgoingPM(msg.serverId, wireTarget, msg.content) !== "none"
    )
      return;

    const lines = msg.content
      .split(/[\r\n]+/)
      .flatMap((line) =>
        splitLongMessage(
          line,
          wireTarget,
          false,
          ircClient.ownPrefix(msg.serverId),
        ),
      )
      .filter(Boolean);
    const withoutRow = (keep?: Message) =>
      set((state) => ({
        messages: {
          ...state.messages,
          [channelKey]: (state.messages[channelKey] ?? []).flatMap((m) =>
            m.id === messageId ? (keep ? [keep] : []) : [m],
          ),
        },
      }));

    if (!shouldUseLabeledResponse(msg.serverId)) {
      const tags = replyTags(msg.replyMessage?.msgid);
      for (const line of lines)
        ircClient.sendRaw(
          msg.serverId,
          `${tags}PRIVMSG ${wireTarget} :${line}`,
        );
      // A server that echoes our line shows its own copy, and one that does not leaves ours as the only one.
      withoutRow(
        ircClient.hasCapability(msg.serverId, "echo-message")
          ? undefined
          : {
              ...msg,
              status: undefined,
              pendingLabel: undefined,
              failReason: undefined,
            },
      );
      return;
    }

    withoutRow();
    get().sendPendingLines({
      serverId: msg.serverId,
      bufferId: msg.channelId,
      target: wireTarget,
      lines,
      userId: msg.userId,
      replyMessage: msg.replyMessage,
      retriedLabels: [msg.pendingLabel, ...(msg.retriedLabels ?? [])].filter(
        (label): label is string => !!label,
      ),
      ...(msg.statusPrefix && { statusPrefix: msg.statusPrefix }),
    });
  },

  addGlobalNotification: (notification) => {
    const isRepeat = get().globalNotifications.some(
      (n) =>
        n.serverId === notification.serverId &&
        n.message === notification.message,
    );
    if (isRepeat) return;
    set((state) => ({
      globalNotifications: [
        ...state.globalNotifications.slice(-2),
        {
          id: uuidv4(),
          ...notification,
          timestamp: new Date(),
        },
      ],
    }));

    // Play error sound for FAIL notifications
    if (notification.type === "fail") {
      try {
        const audio = new Audio("/sounds/error.mp3");
        audio.volume = 0.3; // Set reasonable volume for notifications
        audio.play().catch((error) => {
          console.error("Failed to play error sound:", error);
        });
      } catch (error) {
        console.error("Failed to play error sound:", error);
      }
    }
  },

  syncNotificationPermission: () => {
    const permission = globalThis.Notification?.permission ?? null;
    if (get().notificationPermission !== permission)
      set({ notificationPermission: permission });
  },

  clearGlobalNotifications: () => {
    set(() => ({
      globalNotifications: [],
    }));
  },

  appendRawLogLine: ({ serverId, direction, line }) => {
    appendRawLog(serverId, direction, line);
  },

  clearRawLog: (serverId) => {
    clearRawLogLines(serverId);
  },

  selectServer: (serverId, options) => {
    set((state) => {
      // If selecting null (no server), just update the selectedServerId
      if (serverId === null) {
        // Save cleared selection to localStorage
        patchUISelections({
          selectedServerId: null,
          perServerSelections: state.ui.perServerSelections,
        });
        return {
          ui: {
            ...state.ui,
            selectedServerId: null,
            isMobileMenuOpen: false,
          },
        };
      }

      // Find the server
      const server = state.servers.find((s) => s.id === serverId);

      const serverSelection = getServerSelection(state, serverId);
      let selectedChannelId = serverSelection.selectedChannelId;
      let selectedPrivateChatId = serverSelection.selectedPrivateChatId;

      // Only clear selection on mobile if explicitly requested (user-initiated server switch)
      if (state.ui.isNarrowView && options?.clearSelection) {
        selectedChannelId = null;
        selectedPrivateChatId = null;
      } else if (!state.ui.isNarrowView && server) {
        // On desktop, restore previous selection or select first channel
        const channelExists =
          selectedChannelId &&
          server.channels.some((c) => c.id === selectedChannelId);
        // A chat keeps the id it got under its peer's first nick, so we find the saved chat by the nick we saved with it.
        const savedNick =
          serverSelection.selectedPrivateChatUsername?.toLowerCase();
        const savedPrivateChat = selectedPrivateChatId
          ? server.privateChats?.find((pc) =>
              savedNick
                ? pc.username.toLowerCase() === savedNick
                : pc.id === selectedPrivateChatId,
            )
          : undefined;
        if (savedPrivateChat) selectedPrivateChatId = savedPrivateChat.id;
        const privateChatExists = !!savedPrivateChat;

        if (!channelExists && !privateChatExists) {
          selectedChannelId = server.channels[0]?.id || null;
          selectedPrivateChatId = null;
        }
      }

      const selectedChannelName =
        server?.channels.find((c) => c.id === selectedChannelId)?.name || null;
      const selectedPrivateChatUsername =
        server?.privateChats?.find((pc) => pc.id === selectedPrivateChatId)
          ?.username || null;

      return {
        ui: {
          ...state.ui,
          selectedServerId: serverId,
          perServerSelections: {
            ...state.ui.perServerSelections,
            [serverId]: {
              selectedChannelId,
              selectedChannelName,
              selectedPrivateChatId,
              selectedPrivateChatUsername,
            },
          },
          isMobileMenuOpen: false,
        },
      };
    });

    // Save UI selections to localStorage
    const newState = get();
    const selectedServer = newState.servers.find(
      (s) => s.id === newState.ui.selectedServerId,
    );
    const selection =
      newState.ui.perServerSelections[newState.ui.selectedServerId || ""];
    patchUISelections({
      selectedServerId: newState.ui.selectedServerId,
      perServerSelections: newState.ui.perServerSelections,
      lastSelection: {
        serverHost: selectedServer?.host || "",
        channelName:
          selectedServer?.channels.find(
            (c) => c.id === selection?.selectedChannelId,
          )?.name || null,
        privateChatUsername:
          selectedServer?.privateChats?.find(
            (pc) => pc.id === selection?.selectedPrivateChatId,
          )?.username || null,
      },
    });
  },

  selectChannel: (channelId, options) => {
    // Choosing a chat leaves any open page, so the chat shows.
    if (options?.navigate) get().closePage();
    set((state) => {
      // Special case for server notices
      if (channelId === "server-notices") {
        return {
          ui: {
            ...state.ui,
            perServerSelections: setServerSelection(
              state,
              state.ui.selectedServerId || "",
              {
                selectedChannelId: channelId,
                selectedPrivateChatId: null,
              },
            ),
            isMobileMenuOpen: false,
            mobileViewActiveColumn:
              state.ui.isNarrowView && options?.navigate
                ? "chatView"
                : state.ui.mobileViewActiveColumn,
          },
        };
      }

      // Find which server this channel belongs to
      let serverId = state.ui.selectedServerId;

      // If we don't have a server selected or the channel doesn't belong to the selected server
      if (!serverId) {
        for (const server of state.servers) {
          if (server.channels.some((c) => c.id === channelId)) {
            serverId = server.id;
            break;
          }
        }
      }

      if (serverId && channelId) {
        const server = state.servers.find((s) => s.id === serverId);
        const ch = server?.channels.find((c) => c.id === channelId);
        const channelName = ch?.name || null;

        // Self-heal stale memberships: when the local cache says we're
        // in a real (non-private) channel but the user list is empty,
        // the server doesn't actually know about us (e.g. ircd was
        // restarted, the channel was dropped because no one was in it,
        // our cached entry is now a phantom). Send JOIN on select.
        // For ^/$ channels we always send JOIN on select since the
        // ircd treats already-in users as a no-op and these channels
        // are commonly orphaned across restarts -- the cost of an
        // extra JOIN line is nothing compared to the 401 the user
        // sees today.
        // A channel the caller has just sent JOIN for also has no members yet, so we send no second JOIN for it.
        if (
          channelName &&
          server &&
          !ch?.needsKey &&
          !leftReasonOf(server.id, channelName) &&
          !options?.hasSentJoin &&
          !ircClient.joinsDuringReady
            .get(server.id)
            ?.has(channelName.toLowerCase())
        ) {
          const isVoiceOrStream =
            channelName.startsWith("^") || channelName.startsWith("$");
          const lostMembership =
            !!ch && !ch.isPrivate && (ch.users?.length ?? 0) === 0;
          if (
            ch &&
            !ch.isPrivate &&
            (isVoiceOrStream || lostMembership) &&
            ircClient.isCapNegotiationComplete(server.id)
          ) {
            ircClient.sendRaw(server.id, `JOIN ${channelName}`);
            // The client rejoins held channels after registering, so we record this JOIN for it to skip.
            ircClient.joinsDuringReady
              .get(server.id)
              ?.add(channelName.toLowerCase());
          }
        }

        return {
          ...(ch?.needsKey &&
            options?.navigate && {
              channelKeyPrompt: {
                serverId,
                channelName: ch.name,
                isWrongKey: false,
              },
            }),
          ui: {
            ...state.ui,
            selectedServerId: serverId,
            perServerSelections: setServerSelection(state, serverId, {
              selectedChannelId: channelId,
              selectedChannelName: channelName,
              selectedPrivateChatId: null,
            }),
            isMobileMenuOpen: false,
            mobileViewActiveColumn:
              state.ui.isNarrowView && options?.navigate
                ? "chatView"
                : state.ui.mobileViewActiveColumn,
          },
        };
      }

      const currentServerId = state.ui.selectedServerId || "";
      const currentServer = state.servers.find((s) => s.id === currentServerId);
      const channelName =
        currentServer?.channels.find((c) => c.id === channelId)?.name || null;

      return {
        ui: {
          ...state.ui,
          perServerSelections: setServerSelection(state, currentServerId, {
            selectedChannelId: channelId,
            selectedChannelName: channelName,
            selectedPrivateChatId: null,
          }),
          isMobileMenuOpen: false,
          mobileViewActiveColumn:
            state.ui.isNarrowView && options?.navigate
              ? "chatView"
              : state.ui.mobileViewActiveColumn,
        },
      };
    });

    // Save UI selections to localStorage with name-based fallback
    const newState = get();
    const selectedServer = newState.servers.find(
      (s) => s.id === newState.ui.selectedServerId,
    );
    const selection =
      newState.ui.perServerSelections[newState.ui.selectedServerId || ""];
    const channelObj = selectedServer?.channels.find(
      (c) => c.id === selection?.selectedChannelId,
    );

    patchUISelections({
      selectedServerId: newState.ui.selectedServerId,
      perServerSelections: newState.ui.perServerSelections,
      lastSelection: {
        serverHost: selectedServer?.host || "",
        channelName: channelObj?.name || null,
        privateChatUsername: null,
      },
    });
    if (selectedServer && channelObj) {
      sendNowIfQueued(selectedServer.id, channelObj.name);
      sendNowIfQueued(selectedServer.id, gapFillKey(channelObj.name));
    }
  },

  markChannelAsRead: (serverId, channelId) => {
    markChatRead(useStore, serverId, channelId);
  },

  markAllRead: (serverId) => {
    markAllChatsRead(useStore, serverId);
  },

  reorderChannels: (serverId, channelIds) => {
    set((state) => {
      const server = state.servers.find((s) => s.id === serverId);
      if (!server) return {};

      const isBouncerSession =
        !!server.isBouncerControl || !!server.bouncerNetid;

      const channelNames = channelIds
        .map((id) => server.channels.find((c) => c.id === id)?.name)
        .filter((name): name is string => name !== undefined);

      const newChannelOrder = {
        ...state.channelOrder,
        [serverId]: channelNames,
      };
      saveChannelOrder(newChannelOrder);

      if (!isBouncerSession) {
        const savedServers = loadSavedServers();
        const savedServer = savedServers.find((s) => s.id === serverId);
        if (savedServer) {
          savedServer.channels = channelNames;
          saveServersToLocalStorage(savedServers);
        }
      }

      return { channelOrder: newChannelOrder };
    });
  },

  selectPrivateChat: (privateChatId, options) => {
    // Choosing a chat leaves any open page, so the chat shows.
    if (options?.navigate) get().closePage();
    set((state) => {
      // Find which server this private chat belongs to
      let serverId = state.ui.selectedServerId;

      if (!serverId) {
        for (const server of state.servers) {
          if (server.privateChats?.some((pc) => pc.id === privateChatId)) {
            serverId = server.id;
            break;
          }
        }
      }

      // If already selected, only navigate on mobile if requested
      if (
        serverId &&
        state.ui.perServerSelections[serverId]?.selectedPrivateChatId ===
          privateChatId
      ) {
        if (state.ui.isNarrowView && options?.navigate) {
          return {
            ...state,
            ui: { ...state.ui, mobileViewActiveColumn: "chatView" },
          };
        }
        return state;
      }

      if (serverId && privateChatId) {
        const server = state.servers.find((s) => s.id === serverId);
        const pcUsername =
          server?.privateChats?.find((pc) => pc.id === privateChatId)
            ?.username || null;

        return {
          ui: {
            ...state.ui,
            selectedServerId: serverId,
            perServerSelections: setServerSelection(state, serverId, {
              selectedChannelId: null,
              selectedPrivateChatId: privateChatId,
              selectedPrivateChatUsername: pcUsername,
            }),
            isMobileMenuOpen: false,
            mobileViewActiveColumn:
              state.ui.isNarrowView && options?.navigate
                ? "chatView"
                : state.ui.mobileViewActiveColumn,
          },
        };
      }

      const currentServerId = state.ui.selectedServerId || "";
      const currentServer = state.servers.find((s) => s.id === currentServerId);
      const pcUsername =
        currentServer?.privateChats?.find((pc) => pc.id === privateChatId)
          ?.username || null;

      return {
        ui: {
          ...state.ui,
          perServerSelections: setServerSelection(state, currentServerId, {
            selectedChannelId: null,
            selectedPrivateChatId: privateChatId,
            selectedPrivateChatUsername: pcUsername,
          }),
          isMobileMenuOpen: false,
          mobileViewActiveColumn:
            state.ui.isNarrowView && options?.navigate
              ? "chatView"
              : state.ui.mobileViewActiveColumn,
        },
      };
    });

    // Save UI selections to localStorage with name-based fallback
    const newState = get();
    const selectedServer = newState.servers.find(
      (s) => s.id === newState.ui.selectedServerId,
    );
    const selection =
      newState.ui.perServerSelections[newState.ui.selectedServerId || ""];
    const pcObj = selectedServer?.privateChats?.find(
      (pc) => pc.id === selection?.selectedPrivateChatId,
    );

    patchUISelections({
      selectedServerId: newState.ui.selectedServerId,
      perServerSelections: newState.ui.perServerSelections,
      lastSelection: {
        serverHost: selectedServer?.host || "",
        channelName: null,
        privateChatUsername: pcObj?.username || null,
      },
    });
    if (selectedServer && pcObj)
      sendNowIfQueued(selectedServer.id, gapFillKey(pcObj.username));
    if (
      selectedServer?.isConnected &&
      pcObj &&
      !sendNowIfQueued(selectedServer.id, pcObj.username) &&
      pcObj.realname === undefined
    )
      // A reconnect empties the queue, so we ask for a waiting chat's WHO when it opens.
      ircClient.sendRaw(selectedServer.id, `WHO ${pcObj.username} %cuhnfrao`);
  },

  openPrivateChat: (serverId, username) => {
    let requestNewChat: (() => void) | undefined;
    set((state) => {
      const server = state.servers.find((s) => s.id === serverId);
      if (!server) return {};

      // Opening (or receiving a message in) a chat cancels an earlier close.
      storage.closedChats.forget(serverId, username);

      // Get the current user for this specific server
      const currentUser = ircClient.getCurrentUser(serverId);

      // Don't allow opening private chats with ourselves
      if (currentUser?.username.toLowerCase() === username.toLowerCase()) {
        return {};
      }

      // Check if private chat already exists (IRC nicks are case-insensitive)
      const existingChat = server.privateChats?.find(
        (pc) => pc.username.toLowerCase() === username.toLowerCase(),
      );
      if (existingChat) {
        // MONITOR the user if not already monitored
        ircClient.monitorAdd(serverId, [username]);

        // Request chathistory for this PM (if server supports it)
        if (server.capabilities?.includes("draft/chathistory")) {
          setTimeout(() => {
            if (!sendNowIfQueued(serverId, username))
              ircClient.requestChathistoryLatest(serverId, username);
          }, 50);
        }

        // Check if we already have user info from channels
        const sharedUsers = server.channels.flatMap((channel) =>
          channel.users.filter(
            (u) => u.username.toLowerCase() === username.toLowerCase(),
          ),
        );
        const user = sharedUsers.find(
          (u) => u.realname && u.account !== undefined,
        );
        const hasUserInfo = !!user;
        // Sharing a channel proves presence where MONITOR can't.
        if (sharedUsers.length > 0) {
          useStore.setState((state) => ({
            servers: state.servers.map((s) => {
              if (s.id === serverId) {
                return {
                  ...s,
                  privateChats: s.privateChats?.map((pm) => {
                    if (pm.username.toLowerCase() === username.toLowerCase()) {
                      return {
                        ...pm,
                        isOnline: true,
                        ...(user && {
                          realname: user.realname,
                          account: user.account,
                          isBot: user.isBot,
                        }),
                      };
                    }
                    return pm;
                  }),
                };
              }
              return s;
            }),
          }));
        }

        // Only request WHO if we don't already have complete user info
        if (!hasUserInfo) {
          // Request WHO to get current status using WHOX to also get account
          // Fields: u=username, h=hostname, n=nickname, f=flags, a=account, r=realname
          setTimeout(() => {
            ircClient.sendRaw(serverId, `WHO ${username} %cuhnfrao`);
          }, 100);
        }

        // Note: We don't request METADATA GET for individual users as some servers reject this.
        // Instead, we rely on metadata from shared channels (if user is in a channel with us)
        // or from localStorage if we previously got their metadata.

        return {};
      }

      // Create new private chat
      const newPrivateChat: PrivateChat = {
        id: newPrivateChatId(serverId, username, server.privateChats),
        username,
        serverId,
        unreadCount: 0,
        isMentioned: false,
        lastActivity: new Date(),
        // Unknown until MONITOR/WHO answers; servers without MONITOR never do,
        // and an unknown peer must stay messageable.
        isOnline: undefined,
        isAway: false,
        // The read marker can answer before the first page, so the chat waits for that page to place its unread line.
        ...(server.isConnected &&
          server.capabilities?.includes("draft/chathistory") &&
          !server.isBouncerControl && { isLoadingHistory: true }),
      };

      // Check if we already have user info from channels
      let hasUserInfo = false;
      for (const channel of server.channels) {
        const user = channel.users.find(
          (u) => u.username.toLowerCase() === username.toLowerCase(),
        );
        if (!user) continue;
        // Sharing a channel proves presence where MONITOR can't.
        newPrivateChat.isOnline = true;
        if (user.realname && user.account !== undefined) {
          // We have complete user info, copy it to the new PM
          hasUserInfo = true;
          newPrivateChat.realname = user.realname;
          newPrivateChat.account = user.account;
          newPrivateChat.isBot = user.isBot;
          break;
        }
      }

      const updatedServers = state.servers.map((s) => {
        if (s.id === serverId) {
          return {
            ...s,
            privateChats: [...(s.privateChats || []), newPrivateChat],
          };
        }
        return s;
      });

      // Add MONITOR for this user (server-specific)
      ircClient.monitorAdd(serverId, [username]);

      // Many messages can open many chats at once, so a chat that is not open
      // waits its turn for its history and WHO, and opening it sends them.
      const wantsHistory = server.capabilities?.includes("draft/chathistory");
      // We queue them once the chat exists, so selecting it right away sends them at once.
      if (wantsHistory || !hasUserInfo)
        requestNewChat = () =>
          sendOpenChatFirst(get(), serverId, username, () => {
            if (wantsHistory)
              ircClient.requestChathistoryLatest(serverId, username);
            // WHOX fields: u=username, h=hostname, n=nickname, f=flags (H here, G gone), a=account, r=realname
            if (!hasUserInfo)
              ircClient.sendRaw(serverId, `WHO ${username} %cuhnfrao`);
          });

      // Note: We don't request METADATA GET for individual users as some servers reject this.
      // Instead, we rely on metadata from shared channels (if user is in a channel with us)
      // or from localStorage if we previously got their metadata.

      return { servers: updatedServers };
    });
    requestNewChat?.();
  },

  deletePrivateChat: (serverId, privateChatId) => {
    const wasSelected =
      getCurrentSelection(get()).selectedPrivateChatId === privateChatId;
    get().setReplyTarget(`${serverId}-${privateChatId}`, null);
    set((state) => {
      const server = state.servers.find((s) => s.id === serverId);
      if (!server) return {};

      const privateChat = server.privateChats?.find(
        (pc) => pc.id === privateChatId,
      );

      const updatedServers = state.servers.map((s) => {
        if (s.id === serverId) {
          return {
            ...s,
            privateChats:
              s.privateChats?.filter((pc) => pc.id !== privateChatId) || [],
          };
        }
        return s;
      });

      // If unpinned, remove MONITOR (but don't UNSUB from metadata - that's global)
      if (privateChat && !privateChat.isPinned) {
        ircClient.monitorRemove(serverId, [privateChat.username]);
      }

      // Keep it closed across reloads: CHATHISTORY TARGETS would otherwise
      // bring it straight back on the next connect.
      if (privateChat) {
        storage.closedChats.record(serverId, privateChat.username, new Date());
        setDraft(serverId, privateChat.username, "");
        dropPacedRequest(serverId, privateChat.username);
      }

      // If the deleted private chat was selected, clear the selection
      const newState: Partial<AppState> = {
        servers: updatedServers,
      };

      // A chat whose id its nick no longer gives is out of reach, and the next holder of its first nick would get its lines, so they go with it.
      if (
        privateChat &&
        privateChat.id !==
          generateDeterministicId(serverId, privateChat.username)
      ) {
        const key = `${serverId}-${privateChatId}`;
        const { [key]: _lines, ...messages } = state.messages;
        const { [key]: _window, ...historyWindows } = state.historyWindows;
        newState.messages = messages;
        newState.historyWindows = historyWindows;
      }

      if (getCurrentSelection(state).selectedPrivateChatId === privateChatId) {
        newState.ui = {
          ...state.ui,
          perServerSelections: setServerSelection(state, serverId, {
            selectedChannelId: getCurrentSelection(state).selectedChannelId,
            selectedPrivateChatId: null,
          }),
        };
      }

      // Update localStorage if it was pinned
      if (privateChat?.isPinned) {
        const pinnedChats = loadPinnedPrivateChats();
        if (pinnedChats[serverId]) {
          pinnedChats[serverId] = pinnedChats[serverId].filter(
            (pc) =>
              pc.username.toLowerCase() !== privateChat.username.toLowerCase(),
          );
          savePinnedPrivateChats(pinnedChats);
        }
      }

      return newState;
    });
    // The next start reopens the chat the saved selection names, so we save that none is selected.
    if (wasSelected) {
      const { ui, servers } = get();
      patchUISelections({
        selectedServerId: ui.selectedServerId,
        perServerSelections: ui.perServerSelections,
        lastSelection: {
          serverHost: servers.find((s) => s.id === serverId)?.host || "",
          channelName: null,
          privateChatUsername: null,
        },
      });
    }
  },

  pinPrivateChat: (serverId, privateChatId) => {
    set((state) => {
      const server = state.servers.find((s) => s.id === serverId);
      if (!server) return {};

      const privateChat = server.privateChats?.find(
        (pc) => pc.id === privateChatId,
      );
      if (!privateChat) return {};

      // Calculate the new order (highest + 1)
      const maxOrder = Math.max(
        0,
        ...(server.privateChats
          ?.filter((pc) => pc.order !== undefined)
          .map((pc) => pc.order as number) || []),
      );

      const updatedServers = state.servers.map((s) => {
        if (s.id === serverId) {
          const updatedPrivateChats = s.privateChats?.map((pc) => {
            if (pc.id === privateChatId) {
              return { ...pc, isPinned: true, order: maxOrder + 1 };
            }
            return pc;
          });
          return { ...s, privateChats: updatedPrivateChats };
        }
        return s;
      });

      // Save to localStorage
      const pinnedChats = loadPinnedPrivateChats();
      if (!pinnedChats[serverId]) {
        pinnedChats[serverId] = [];
      }
      pinnedChats[serverId].push({
        username: privateChat.username,
        order: maxOrder + 1,
      });
      savePinnedPrivateChats(pinnedChats);

      return { servers: updatedServers };
    });
  },

  unpinPrivateChat: (serverId, privateChatId) => {
    set((state) => {
      const server = state.servers.find((s) => s.id === serverId);
      if (!server) return {};

      const privateChat = server.privateChats?.find(
        (pc) => pc.id === privateChatId,
      );
      if (!privateChat) return {};

      const updatedServers = state.servers.map((s) => {
        if (s.id === serverId) {
          const updatedPrivateChats = s.privateChats?.map((pc) => {
            if (pc.id === privateChatId) {
              return { ...pc, isPinned: false, order: undefined };
            }
            return pc;
          });
          return { ...s, privateChats: updatedPrivateChats };
        }
        return s;
      });

      // Remove from localStorage
      const pinnedChats = loadPinnedPrivateChats();
      if (pinnedChats[serverId]) {
        pinnedChats[serverId] = pinnedChats[serverId].filter(
          (pc) =>
            pc.username.toLowerCase() !== privateChat.username.toLowerCase(),
        );
        savePinnedPrivateChats(pinnedChats);
      }

      return { servers: updatedServers };
    });
  },

  reorderPrivateChats: (serverId, privateChatIds) => {
    set((state) => {
      const server = state.servers.find((s) => s.id === serverId);
      if (!server) return {};

      // Update order for each private chat
      const updatedServers = state.servers.map((s) => {
        if (s.id === serverId) {
          const updatedPrivateChats = s.privateChats?.map((pc) => {
            const newOrder = privateChatIds.indexOf(pc.id);
            if (newOrder !== -1) {
              return { ...pc, order: newOrder };
            }
            return pc;
          });
          return { ...s, privateChats: updatedPrivateChats };
        }
        return s;
      });

      // Save to localStorage
      const pinnedChats = loadPinnedPrivateChats();
      if (pinnedChats[serverId]) {
        // Update order for all pinned chats
        pinnedChats[serverId] = pinnedChats[serverId].map((pc) => {
          const privateChat = server.privateChats?.find(
            (p) => p.username.toLowerCase() === pc.username.toLowerCase(),
          );
          if (privateChat) {
            const newOrder = privateChatIds.indexOf(privateChat.id);
            if (newOrder !== -1) {
              return { ...pc, order: newOrder };
            }
          }
          return pc;
        });
        savePinnedPrivateChats(pinnedChats);
      }

      return { servers: updatedServers };
    });
  },

  connectToSavedServers: async () => {
    const state = get();
    if (state.hasConnectedToSavedServers) {
      return; // Already connected, don't do it again
    }

    set({ hasConnectedToSavedServers: true });

    runPendingMigrations();

    const savedServers = loadSavedServers();

    // Reconnect only parent / standalone servers here. Bouncer children
    // are no longer dispatched from saved state -- the bouncer's own
    // `state=connected` set is the source of truth, and the bouncer
    // reducer auto-binds each one after the parent's LISTNETWORKS lands
    // (see store/handlers/bouncer.ts `autoBindConnectedNetworks`).
    // This removes a race where the saved children's SASL/BIND would
    // hit soju before the parent's auth completed and surface as an
    // "Authentication required" loop (#120 followup).
    const parents = savedServers.filter((s) => !s.bouncerNetid);

    const connectionPromises: Promise<unknown>[] = [];
    for (const savedServer of parents) {
      const { id, name, host, port } = savedServer;

      const urlHost = ensureUrlFormat(host, port);

      const existingServer = get().servers.find((s) => s.id === id);
      const isDisabled = savedServer.enabled === false;

      if (!existingServer) {
        const connectingServer: Server = {
          id,
          name: name || normalizeHost(urlHost),
          host: normalizeHost(urlHost),
          port,
          channels: [],
          privateChats: [],
          isConnected: false,
          connectionState: isDisabled ? "disconnected" : "connecting",
          users: [],
          bouncerServerId: savedServer.bouncerServerId,
          bouncerNetid: savedServer.bouncerNetid,
          isBouncerControl: savedServer.isBouncerControl,
          isDisabled,
        };

        set((state) => ({
          servers: [...state.servers, connectingServer],
        }));
      }
      if (isDisabled) continue;

      let connectionPromise: Promise<unknown> = connectSavedServer(
        get().connect,
        savedServer,
      );
      connectionPromise = connectionPromise.catch((error) => {
        console.error(`Failed to reconnect to server ${urlHost}`, error);
        set((state) => ({
          servers: state.servers.map((s) =>
            s.id === id
              ? { ...s, connectionState: "disconnected" as const }
              : s,
          ),
        }));
      });

      connectionPromises.push(connectionPromise);
    }

    // Wait for the parent burst to settle. Bouncer children come back
    // asynchronously via the bouncer reducer's autoBindConnectedNetworks
    // hook once the parent has posted LISTNETWORKS -- they don't block
    // initial app boot.
    await Promise.all(connectionPromises);
  },

  reconnectServer: async (serverId: string) => {
    const state = get();
    const server = state.servers.find((s) => s.id === serverId);
    if (!server) {
      console.error(`Server ${serverId} not found`);
      return;
    }
    if (server.isDisabled) return;

    // We close the live connection and any pending retry, so only the saved credentials log in.
    releaseServerVoiceClients(serverId);
    ircClient.disconnect(serverId, state.globalSettings.quitMessage);

    // A refusal belongs to the attempt it answered, so this one starts without it.
    set((state) => ({
      servers: state.servers.map((s) =>
        s.id === serverId
          ? {
              ...s,
              connectionState: "connecting" as const,
              loginRefused: false,
            }
          : s,
      ),
    }));

    try {
      // Get saved server config to get credentials
      const savedServers = loadSavedServers();
      const configId = server.bouncerServerId ?? serverId;
      const savedServer = savedServers.find((s) => s.id === configId);

      if (!savedServer) {
        console.error(`No saved configuration found for server ${serverId}`, {
          host: server.host,
          port: server.port,
        });
        throw new Error(`No saved configuration found for server ${serverId}`);
      }

      if (server.bouncerServerId && server.bouncerNetid) {
        await connectBouncerChild(
          serverId,
          server.bouncerNetid,
          server.name,
          savedServer,
        );
      } else {
        await connectSavedServer(get().connect, savedServer);
      }
    } catch (error) {
      console.error(`Failed to reconnect to server ${serverId}`, error);
      // Update server state back to disconnected
      set((state) => ({
        servers: state.servers.map((s) =>
          s.id === serverId
            ? { ...s, connectionState: "disconnected" as const }
            : s,
        ),
      }));
    }
  },

  deleteServer: (serverId) => {
    // Cascade: when target is a bouncer control session, also drop every
    // bound child. Each child shares the parent's socket-side identity
    // with soju and has no useful life beyond the control session.
    // A turned-off bouncer's networks live only in the saved list, so we look there too.
    const toRemove = new Set<string>([
      serverId,
      ...bouncerNetworkIds(get().servers, serverId),
      ...loadSavedServers()
        .filter((s) => s.bouncerServerId === serverId)
        .map((s) => s.id),
    ]);
    const selectedId = get().ui.selectedServerId;
    const selectedParentId = get().servers.find(
      (s) => s.id === selectedId,
    )?.bouncerServerId;
    closeServerConnections(toRemove);
    for (const id of toRemove) {
      forgetLeftChannels(id);
      forgetServerDrafts(id);
    }

    set((state) => {
      const savedServers = loadSavedServers();
      const updatedServers = savedServers.filter((s) => !toRemove.has(s.id));
      saveServersToLocalStorage(updatedServers);

      const savedMetadata = loadSavedMetadata();
      for (const id of toRemove) delete savedMetadata[id];
      saveMetadataToLocalStorage(savedMetadata);

      const remainingServers = state.servers.filter(
        (server) => !toRemove.has(server.id),
      );

      const clearConnectionState =
        state.connectingServerId && toRemove.has(state.connectingServerId)
          ? { isConnecting: false, connectingServerId: null }
          : {};

      return {
        ...withoutServerState(
          state,
          toRemove,
          remainingServers.map((s) => s.id),
        ),
        servers: remainingServers,
        ...clearConnectionState,
        ui: {
          ...state.ui,
          perServerSelections: withoutServers(
            state.ui.perServerSelections,
            toRemove,
          ),
          disconnectConfirmTarget: null,
        },
      };
    });
    forgetSavedServerData(toRemove);
    forgetRawLogs(toRemove);

    // A server removed in the background leaves the open chat where it is,
    // and a removed network hands the view to its bouncer.
    if (selectedId && toRemove.has(selectedId)) {
      const remaining = get().servers;
      const parent = remaining.find((s) => s.id === selectedParentId);
      get().selectServer(parent?.id ?? remaining[0]?.id ?? null);
    }
  },

  updateServer: (serverId, config) => {
    const savedServers = loadSavedServers();
    const serverIndex = savedServers.findIndex((s) => s.id === serverId);

    if (serverIndex !== -1) {
      savedServers[serverIndex] = { ...savedServers[serverIndex], ...config };
      // The connection code reads the server from storage, so we act on no change it does not hold.
      if (!saveServersToLocalStorage(savedServers)) {
        notifyStorageFull();
        return false;
      }
    }
    // A bouncer network left dialling an address its bouncer no longer has would retry there, so we close it.
    const moved = savedServers[serverIndex];
    if (moved && (config.host !== undefined || config.port !== undefined)) {
      for (const child of get().servers) {
        if (child.bouncerServerId !== serverId) continue;
        const target = ircClient.getConnectTarget(child.id);
        if (!target || dialsSavedAddress(target, moved)) continue;
        releaseServerVoiceClients(child.id);
        ircClient.disconnect(child.id);
      }
    }
    // A bouncer network takes its name from the bouncer, so only other servers follow the saved name.
    const { name } = config;
    if (name !== undefined) {
      set((state) => ({
        servers: state.servers.map((s) =>
          s.id === serverId && !s.bouncerNetid && s.name !== name
            ? { ...s, name }
            : s,
        ),
      }));
    }
    if (config.accentColor !== undefined) {
      set((state) => {
        const { [serverId]: _old, ...rest } = state.serverAccents;
        return {
          serverAccents: config.accentColor
            ? { ...rest, [serverId]: config.accentColor }
            : rest,
        };
      });
    }
    return true;
  },

  setServerEnabled: (serverId, isEnabled) => {
    get().updateServer(serverId, { enabled: isEnabled });
    set((state) => ({
      servers: state.servers.map((s) =>
        s.id === serverId
          ? {
              ...s,
              isDisabled: !isEnabled,
              isConnected: false,
              connectionState: "disconnected" as const,
            }
          : s,
      ),
    }));
    if (isEnabled) {
      void get().reconnectServer(serverId);
      return;
    }
    // A bouncer's networks bind again on their own once the bouncer reconnects, so we drop them with it.
    const networkIds = bouncerNetworkIds(get().servers, serverId);
    // We drop the client's copy too, so waking from sleep has nothing to reconnect.
    closeServerConnections([serverId, ...networkIds]);
    const selectedServerId = get().ui.selectedServerId;
    const isNetworkSelected =
      !!selectedServerId && networkIds.includes(selectedServerId);
    set((state) => ({
      servers: state.servers.filter((s) => !networkIds.includes(s.id)),
    }));
    if (isNetworkSelected) get().selectServer(serverId);
  },

  // UI actions
  toggleAddServerModal: (isOpen, prefillDetails = null) => {
    set((state) => ({
      ui: {
        ...state.ui,
        isAddServerModalOpen: isOpen,
        prefillServerDetails: prefillDetails,
      },
    }));
  },

  editBouncerNetwork: (childServerId) => {
    const state = get();
    const child = state.servers.find((s) => s.id === childServerId);
    if (!child?.bouncerServerId || !child.bouncerNetid) return;
    const parent = state.servers.find((s) => s.id === child.bouncerServerId);
    if (!parent) return;
    set((s) => ({
      ui: {
        ...s.ui,
        selectedServerId: parent.id,
        // The edit form shows only while the bouncer has no chat open, so we close the one it last showed.
        perServerSelections: setServerSelection(s, parent.id, {
          selectedChannelId: null,
          selectedPrivateChatId: null,
        }),
        pendingBouncerEdit: {
          bouncerServerId: parent.id,
          netid: child.bouncerNetid as string,
        },
        // The edit form lives in the chat column, so a phone has to show that column.
        mobileViewActiveColumn: s.ui.isNarrowView
          ? "chatView"
          : s.ui.mobileViewActiveColumn,
      },
    }));
  },

  consumePendingBouncerEdit: () => {
    set((state) => ({
      ui: { ...state.ui, pendingBouncerEdit: null },
    }));
  },

  requestDeleteServer: (serverId) => {
    const state = get();
    const target = state.servers.find((s) => s.id === serverId);
    if (target?.isBouncerControl) {
      set((s) => ({
        ui: { ...s.ui, disconnectConfirmTarget: serverId },
      }));
      return;
    }
    if (target?.bouncerServerId && target.bouncerNetid) {
      state.requestDeleteBouncerNetwork(
        target.bouncerServerId,
        target.bouncerNetid,
      );
      return;
    }
    if (!target) return;
    // Only a server with saved history needs a confirmation, which asks
    // whether to keep that history for when it is added again.
    hasSavedHistory(serverId)
      .then((hasHistory) => {
        if (!hasHistory) get().deleteServer(serverId);
        else
          set((s) => ({
            ui: { ...s.ui, removeServerConfirmTarget: serverId },
          }));
      })
      .catch(() => get().deleteServer(serverId));
  },

  requestDeleteBouncerNetwork: (bouncerServerId, netid) => {
    set((s) => {
      // A delete still waiting for its answer reopens as it was sent.
      const pending =
        s.pendingNetworkDeletes[networkDeleteKey(bouncerServerId, netid)];
      return {
        ui: {
          ...s.ui,
          disconnectNetworkConfirmTarget: {
            bouncerServerId,
            netid,
            childServerId: uuidv5(
              `${bouncerServerId}:${netid}`,
              CHANNEL_NAMESPACE,
            ),
            identity: networkIdentity(
              s.bouncers[bouncerServerId]?.networks[netid],
            ),
            ...(pending
              ? {
                  status: "deleting" as const,
                  shouldDeleteHistory: pending.shouldDeleteHistory,
                }
              : {}),
          },
        },
      };
    });
  },

  confirmRemoveServer: (shouldDeleteHistory) => {
    const serverId = get().ui.removeServerConfirmTarget;
    const target = get().servers.find((s) => s.id === serverId);
    set((s) => ({ ui: { ...s.ui, removeServerConfirmTarget: null } }));
    if (!serverId || !target) return;
    void settleSavedHistory(target, shouldDeleteHistory);
    get().deleteServer(serverId);
  },

  cancelRemoveServer: () => {
    set((s) => ({ ui: { ...s.ui, removeServerConfirmTarget: null } }));
  },

  cancelDeleteServer: () => {
    set((state) => ({
      ui: { ...state.ui, disconnectConfirmTarget: null },
    }));
  },

  cancelDisconnectNetwork: () => {
    set((state) => ({
      ui: { ...state.ui, disconnectNetworkConfirmTarget: null },
    }));
  },

  confirmDisconnectBouncer: (shouldDeleteHistory) => {
    const state = get();
    const targetId = state.ui.disconnectConfirmTarget;
    if (!targetId) return;
    // A turned-off bouncer's networks live only in the saved list, so we settle those too.
    const servers = [
      ...state.servers,
      ...loadSavedServers().filter(
        (saved) =>
          saved.bouncerServerId === targetId &&
          !state.servers.some((s) => s.id === saved.id),
      ),
    ];
    for (const server of servers)
      if (server.id === targetId || server.bouncerServerId === targetId)
        void settleSavedHistory(server, shouldDeleteHistory);
    const bouncer = state.servers.find((s) => s.id === targetId);
    if (bouncer && shouldDeleteHistory)
      void deleteParkedNetworkHistory(bouncer);
    state.deleteServer(targetId);
  },

  confirmDisconnectNetwork: (shouldDeleteHistory) => {
    const state = get();
    const target = state.ui.disconnectNetworkConfirmTarget;
    if (!target) return;
    // After a reconnect the id may name another network, so we send nothing
    // until the bouncer's list of this session has arrived, and only for the
    // network the dialog asked about.
    const bouncer = state.bouncers[target.bouncerServerId];
    if (bouncer?.isListStale) return;
    if (
      target.identity !== undefined &&
      target.identity !== networkIdentity(bouncer?.networks[target.netid])
    ) {
      state.cancelDisconnectNetwork();
      return;
    }
    // One delete per network waits for its answer at a time, and it keeps
    // the choice it was sent with.
    const key = networkDeleteKey(target.bouncerServerId, target.netid);
    if (state.pendingNetworkDeletes[key]) return;
    // Only the bouncer's answer tells us the network is gone, and the bouncer
    // answers commands only on a control connection that has logged in.
    const control = state.servers.find((s) => s.id === target.bouncerServerId);
    if (!control?.isConnected || !control.isRegistered) return;
    const pending = {
      childServerId: target.childServerId,
      shouldDeleteHistory,
    };
    set((s) => ({
      ui: {
        ...s.ui,
        disconnectNetworkConfirmTarget: {
          ...target,
          status: "deleting",
          shouldDeleteHistory,
          refusal: undefined,
        },
      },
      pendingNetworkDeletes: { ...s.pendingNetworkDeletes, [key]: pending },
    }));
    state.bouncerDelNetwork(target.bouncerServerId, target.netid);
    // An answer can get lost on the way, so we wait this long, let the user
    // try again and ask for the network list to refresh the row.
    setTimeout(() => {
      if (get().pendingNetworkDeletes[key] !== pending) return;
      set((s) => {
        const { [key]: _, ...pendingNetworkDeletes } = s.pendingNetworkDeletes;
        const waiting = s.ui.disconnectNetworkConfirmTarget;
        const isWaitingHere =
          waiting?.bouncerServerId === target.bouncerServerId &&
          waiting.netid === target.netid &&
          waiting.status === "deleting";
        return {
          pendingNetworkDeletes,
          ui: isWaitingHere
            ? {
                ...s.ui,
                disconnectNetworkConfirmTarget: {
                  ...waiting,
                  status: "unanswered",
                },
              }
            : s.ui,
        };
      });
      get().bouncerListNetworks(target.bouncerServerId);
    }, NETWORK_DELETE_WAIT_MS);
  },

  setBouncerGroupAccent: (parentServerId, hex) => {
    set((state) => {
      const next = { ...state.bouncerGroupAccents };
      if (hex) next[parentServerId] = hex;
      else delete next[parentServerId];
      storage.bouncerGroupAccents.save(next);
      return { bouncerGroupAccents: next };
    });
  },

  tictactoeInvite: (serverId, opponent) =>
    tictactoeActions.invite(set, get, serverId, opponent),
  tictactoeAccept: (serverId, opponent) =>
    tictactoeActions.accept(set, get, serverId, opponent),
  tictactoeDecline: (serverId, opponent) =>
    tictactoeActions.decline(set, get, serverId, opponent),
  tictactoeMove: (serverId, opponent, row, col) =>
    tictactoeActions.move(set, get, serverId, opponent, row, col),
  tictactoeTerminate: (serverId, opponent) =>
    tictactoeActions.terminate(set, get, serverId, opponent),
  tictactoeOpenModal: (serverId, opponent) => {
    set((state) => ({
      tictactoe: { ...state.tictactoe, open: { serverId, opponent } },
    }));
  },
  tictactoeCloseModal: () => {
    set((state) => ({
      tictactoe: { ...state.tictactoe, open: null },
    }));
  },

  // On a phone a page covers whichever column opened it, so closing it
  // returns there.
  openPage: (page) => {
    set((state) => ({ ui: { ...state.ui, page, quickActions: null } }));
  },

  closePage: () => {
    set((state) => ({ ui: { ...state.ui, page: null } }));
  },

  openProfile: (serverId, username) => {
    set((state) => ({
      ui: {
        ...state.ui,
        page: null,
        sidePane: { kind: "profile", serverId, username },
        mobileViewActiveColumn: state.ui.isNarrowView
          ? "memberList"
          : state.ui.mobileViewActiveColumn,
      },
    }));
  },

  openBot: (serverId, botNick) => {
    set((state) => ({
      ui: {
        ...state.ui,
        page: null,
        sidePane: { kind: "bot", serverId, botNick },
        mobileViewActiveColumn: state.ui.isNarrowView
          ? "memberList"
          : state.ui.mobileViewActiveColumn,
      },
    }));
  },

  closeProfile: () => {
    set((state) =>
      state.ui.sidePane?.kind === "profile" || state.ui.sidePane?.kind === "bot"
        ? { ui: { ...state.ui, sidePane: null } }
        : {},
    );
  },

  toggleQuickActions: (isOpen) => {
    set((state) => {
      const current = state.ui.quickActions;
      const next: QuickActionsState | null =
        isOpen === false
          ? null
          : !current
            ? { mode: "goto" }
            : isOpen
              ? current
              : { mode: current.mode === "goto" ? "messages" : "goto" };
      return { ui: { ...state.ui, quickActions: next } };
    });
  },

  openQuickActions: (mode, scope) => {
    set((state) => ({ ui: { ...state.ui, quickActions: { mode, scope } } }));
  },

  openSearchResults: (query, { isLive = false, isPaneKept = false } = {}) => {
    if (
      !isLive &&
      get().globalSettings.keepHistory !== false &&
      serializeSearchQuery(query)
    )
      recordSearch(query);
    set((state) => ({
      ui: {
        ...state.ui,
        page: null,
        sidePane: {
          kind: "search",
          query,
          session:
            isPaneKept && state.ui.sidePane?.kind === "search"
              ? state.ui.sidePane.session
              : ++searchSession,
        },
        quickActions: null,
        mobileViewActiveColumn: state.ui.isNarrowView
          ? "memberList"
          : state.ui.mobileViewActiveColumn,
      },
    }));
  },

  closeSearchResults: () => {
    set((state) =>
      state.ui.sidePane?.kind === "search"
        ? {
            ui: {
              ...state.ui,
              sidePane: null,
              mobileViewActiveColumn: state.ui.isNarrowView
                ? "chatView"
                : state.ui.mobileViewActiveColumn,
            },
          }
        : {},
    );
  },

  setSearchChatShown: (isChatShown, hitMessageId) => {
    set((state) => {
      const { sidePane, selectedServerId, perServerSelections, isNarrowView } =
        state.ui;
      if (sidePane?.kind !== "search") return {};
      const selection = selectedServerId
        ? perServerSelections[selectedServerId]
        : undefined;
      const chatId =
        selection?.selectedChannelId ?? selection?.selectedPrivateChatId;
      return {
        ui: {
          ...state.ui,
          sidePane: {
            ...sidePane,
            isChatShown,
            hitChatId: isChatShown ? (chatId ?? undefined) : sidePane.hitChatId,
            hitMessageId: hitMessageId ?? sidePane.hitMessageId,
          },
          mobileViewActiveColumn: isNarrowView
            ? isChatShown
              ? "chatView"
              : "memberList"
            : state.ui.mobileViewActiveColumn,
        },
      };
    });
  },

  openChat: (serverId, target) => {
    const findServer = () => get().servers.find((s) => s.id === serverId);
    const server = findServer();
    if (!server) return null;
    const lower = target.toLowerCase();
    get().selectServer(serverId);
    const channel = server.channels.find((c) => c.name.toLowerCase() === lower);
    if (channel) {
      get().selectChannel(channel.id, { navigate: true });
      return channel.id;
    }
    if (ircClient.isChannel(serverId, target)) return null;
    const findPrivateChat = () =>
      findServer()?.privateChats?.find(
        (pc) => pc.username.toLowerCase() === lower,
      );
    if (!findPrivateChat()) get().openPrivateChat(serverId, target);
    const privateChat = findPrivateChat();
    if (!privateChat) return null;
    get().selectPrivateChat(privateChat.id, { navigate: true });
    return privateChat.id;
  },

  revealMessage: (messageId) => {
    const isLoaded = Object.values(get().messages).some((list) =>
      list.some((m) => m.id === messageId),
    );
    if (!isLoaded) return;
    set((state) => ({ ui: { ...state.ui, messageJump: { messageId } } }));
  },

  clearMessageJump: () => {
    set((state) => ({ ui: { ...state.ui, messageJump: null } }));
  },

  recordMention: (entry) => {
    set((state) => ({ mentionLog: addMention(state.mentionLog, entry) }));
  },

  jumpToMention: (entry) => {
    set((state) => ({
      mentionLog: markMentionsSeen(
        state.mentionLog,
        (m) => m.messageId === entry.messageId,
      ),
    }));
    // Loaded, saved, or fetched from the server around it; the module
    // reports a failure to the user itself. Loaded lazily: it imports the
    // store, and a static import here would make a cycle.
    void import("../lib/jumpToMention").then((m) => m.jumpToMention(entry));
  },

  dismissMentions: (channelKey) => {
    set((state) => ({
      mentionLog: markMentionsSeen(
        state.mentionLog,
        (m) => mentionChannelKey(m) === channelKey,
      ),
    }));
  },

  markAllMentionsSeen: () => {
    set((state) => ({
      mentionLog: markMentionsSeen(state.mentionLog, () => true),
    }));
  },

  requestChatInputFocus: () => {
    set((state) => ({
      ui: { ...state.ui, shouldFocusChatInput: true },
    }));
  },

  clearChatInputFocus: () => {
    set((state) => ({
      ui: { ...state.ui, shouldFocusChatInput: false },
    }));
  },

  setReplyTarget: (chatKey, message) => {
    if ((get().replyTargets[chatKey] ?? null) === message) return;
    set((state) => {
      const { [chatKey]: _, ...others } = state.replyTargets;
      return {
        replyTargets: message ? { ...others, [chatKey]: message } : others,
      };
    });
  },

  saveScrollPosition: (chatKey, position) => {
    set((state) => ({
      scrollPositions: { ...state.scrollPositions, [chatKey]: position },
    }));
  },

  setTopicModalRequest: (serverId, channelId) => {
    set((state) => ({
      ui: {
        ...state.ui,
        topicModalRequest: { serverId, channelId },
      },
    }));
  },

  clearTopicModalRequest: () => {
    set((state) => ({
      ui: {
        ...state.ui,
        topicModalRequest: null,
      },
    }));
  },

  toggleDarkMode: () => {
    set((state) => ({
      ui: {
        ...state.ui,
        isDarkMode: !state.ui.isDarkMode,
      },
    }));
  },

  toggleMobileMenu: (isOpen) => {
    set((state) => ({
      ui: {
        ...state.ui,
        isMobileMenuOpen:
          isOpen !== undefined ? isOpen : !state.ui.isMobileMenuOpen,
      },
    }));
  },

  toggleMemberList: (isOpen) => {
    set((state) => {
      const openState =
        isOpen !== undefined ? isOpen : !state.ui.isMemberListVisible;

      return {
        ui: {
          ...state.ui,
          isMemberListVisible: openState,
          mobileViewActiveColumn: state.ui.isNarrowView
            ? openState
              ? "memberList"
              : state.ui.mobileViewActiveColumn === "memberList"
                ? "chatView"
                : state.ui.mobileViewActiveColumn
            : state.ui.mobileViewActiveColumn,
        },
      };
    });

    const newState = get();
    const currentPrefs = newState.ui.sidebarPreferences || {
      channelList: { isVisible: true, width: 264 },
      memberList: { isVisible: true, width: 280 },
    };
    patchUISelections({
      sidebarPreferences: {
        ...currentPrefs,
        memberList: {
          ...currentPrefs.memberList,
          isVisible: newState.ui.isMemberListVisible,
        },
      },
    });
  },

  toggleChannelList: (isOpen) => {
    set((state) => {
      const openState =
        isOpen !== undefined ? isOpen : !state.ui.isChannelListVisible;

      return {
        ui: {
          ...state.ui,
          isChannelListVisible: openState,
        },
      };
    });

    const newState = get();
    const currentPrefs = newState.ui.sidebarPreferences || {
      channelList: { isVisible: true, width: 264 },
      memberList: { isVisible: true, width: 280 },
    };
    patchUISelections({
      sidebarPreferences: {
        ...currentPrefs,
        channelList: {
          ...currentPrefs.channelList,
          isVisible: newState.ui.isChannelListVisible,
        },
      },
    });
  },

  updateSidebarPreferences: (preferences) => {
    set((state) => {
      const currentPrefs = state.ui.sidebarPreferences || {
        channelList: { isVisible: true, width: 264 },
        memberList: { isVisible: true, width: 280 },
      };

      const newPrefs = {
        channelList: preferences.channelList || currentPrefs.channelList,
        memberList: preferences.memberList || currentPrefs.memberList,
      };

      patchUISelections({ sidebarPreferences: newPrefs });

      return {
        ui: { ...state.ui, sidebarPreferences: newPrefs },
      };
    });
  },

  requestBotCommandPick: (serverId, botNick, command) => {
    set((state) => ({
      ui: {
        ...state.ui,
        pendingBotCommandPick: { serverId, botNick, command },
      },
    }));
  },

  clearBotCommandPickRequest: () => {
    set((state) => ({
      ui: { ...state.ui, pendingBotCommandPick: null },
    }));
  },

  requestComposerCommand: (serverId, botNick, name) => {
    set((state) => ({
      ui: {
        ...state.ui,
        pendingComposerCommand: { serverId, botNick, name },
      },
    }));
  },

  clearComposerCommandRequest: () => {
    set((state) => ({
      ui: { ...state.ui, pendingComposerCommand: null },
    }));
  },

  toggleServerMenu: (isOpen) => {
    set((state) => ({
      ui: {
        ...state.ui,
        isServerMenuOpen:
          isOpen !== undefined ? isOpen : !state.ui.isServerMenuOpen,
      },
    }));
  },

  toggleTopicModal: (isOpen, context) => {
    set((state) => ({
      ui: {
        ...state.ui,
        isTopicModalOpen: isOpen,
        topicModalContext: isOpen && context ? context : null,
      },
    }));
  },

  setInviteUserRequest: (serverId, channelId) => {
    set((state) => ({
      ui: {
        ...state.ui,
        inviteUserRequest:
          serverId && channelId ? { serverId, channelId } : null,
      },
    }));
  },

  openMedia: (url, sourceMsgId, serverId, channelId) => {
    get().stopActiveMedia();
    set((state) => ({
      ui: {
        ...state.ui,
        openedMedia: { url, sourceMsgId, serverId, channelId },
      },
    }));
  },

  openDecryptedMedia: (url, type) => {
    get().stopActiveMedia();
    set((state) => ({
      ui: { ...state.ui, openedMedia: { url, decryptedType: type } },
    }));
  },

  openTopicMedia: (url, serverId, channelId) => {
    get().stopActiveMedia();
    set((state) => ({
      ui: {
        ...state.ui,
        openedMedia: { url, serverId, channelId, preferTopicEntry: true },
      },
    }));
  },

  openMediaExplorer: (serverId, channelId) => {
    get().stopActiveMedia();
    set((state) => ({
      ui: {
        ...state.ui,
        openedMedia: { url: "", serverId, channelId, preferLastEntry: true },
      },
    }));
  },

  closeMedia: () => {
    set((state) => ({ ui: { ...state.ui, openedMedia: null } }));
  },

  playMedia: (url, type, thumbnailUrl, msgid, serverId, channelId) => {
    set((state) => {
      const prev = state.ui.activeMedia;
      // Preserve isInlineVisible for the same URL so MiniMediaPlayer can resume
      // its hidden video when VideoPreview is unmounted (channel evicted).
      // New URLs always start inline-visible; VideoPreview will set it on mount.
      const isInlineVisible = prev?.url === url ? prev.isInlineVisible : true;
      return {
        ui: {
          ...state.ui,
          activeMedia: {
            url,
            type,
            thumbnailUrl,
            isPlaying: true,
            isInlineVisible,
            msgid,
            serverId,
            channelId,
          },
        },
      };
    });
  },

  pauseActiveMedia: () => {
    set((state) => {
      if (state.ui.activeMedia === null) return state;
      return {
        ui: {
          ...state.ui,
          activeMedia: { ...state.ui.activeMedia, isPlaying: false },
        },
      };
    });
  },

  resumeActiveMedia: () => {
    set((state) => {
      if (state.ui.activeMedia === null) return state;
      return {
        ui: {
          ...state.ui,
          activeMedia: { ...state.ui.activeMedia, isPlaying: true },
        },
      };
    });
  },

  stopActiveMedia: () => {
    set((state) => ({ ui: { ...state.ui, activeMedia: null } }));
  },

  setActiveMediaThumbnail: (url, thumbnailUrl) => {
    set((state) => {
      if (state.ui.activeMedia?.url !== url) return state;
      return {
        ui: {
          ...state.ui,
          activeMedia: { ...state.ui.activeMedia, thumbnailUrl },
        },
      };
    });
  },

  setMediaInlineVisible: (visible, currentTime) => {
    set((state) => {
      if (state.ui.activeMedia === null) return state;
      return {
        ui: {
          ...state.ui,
          activeMedia: {
            ...state.ui.activeMedia,
            isInlineVisible: visible,
            ...(currentTime !== undefined ? { currentTime } : {}),
          },
        },
      };
    });
  },

  setIsNarrowView: (isNarrow: boolean) => {
    set((state) => {
      if (state.ui.isNarrowView === isNarrow) return state;

      if (isNarrow) {
        const isResizingFromDesktop = !state.ui.isNarrowView;
        const shouldShowChat =
          isResizingFromDesktop &&
          state.ui.selectedServerId &&
          state.ui.mobileViewActiveColumn === "serverList";

        const activeColumn = shouldShowChat
          ? "chatView"
          : state.ui.mobileViewActiveColumn || "serverList";

        return {
          ui: {
            ...state.ui,
            isNarrowView: true,
            isChannelListVisible: false,
            isMemberListVisible: false,
            mobileViewActiveColumn: activeColumn,
          },
        };
      }

      return {
        ui: {
          ...state.ui,
          isNarrowView:
            typeof window !== "undefined"
              ? window.matchMedia(NARROW_VIEW_QUERY).matches
              : false,
          isChannelListVisible: true,
          isMemberListVisible: !window.matchMedia("(max-width: 1080px)")
            .matches,
        },
      };
    });
  },

  showContextMenu: (x, y, type, itemId) => {
    set((state) => ({
      ui: {
        ...state.ui,
        contextMenu: {
          isOpen: true,
          x,
          y,
          type,
          itemId,
        },
      },
    }));
  },

  hideContextMenu: () => {
    set((state) => ({
      ui: {
        ...state.ui,
        contextMenu: {
          ...state.ui.contextMenu,
          isOpen: false,
        },
      },
    }));
  },

  setHomeView: (view) =>
    set((state) => ({ ui: { ...state.ui, homeView: view } })),

  setMobileViewActiveColumn: (column: layoutColumn) => {
    // Dismiss mobile keyboard when navigating away
    if (document.activeElement instanceof HTMLElement) {
      document.activeElement.blur();
    }

    set((state) => ({
      ui: {
        ...state.ui,
        mobileViewActiveColumn: column,
        isMemberListVisible:
          state.ui.isNarrowView && column === "memberList"
            ? true
            : state.ui.isNarrowView && column !== "memberList"
              ? false
              : state.ui.isMemberListVisible,
      },
    }));
  },

  // Single source of truth for mobile navigation - syncs all related states
  setMobileView: (view: layoutColumn) => {
    set((state) => {
      const isNarrowView = state.ui.isNarrowView;
      if (!isNarrowView) return state;

      const updates = {
        serverList: {
          isChannelListVisible: true,
          isMemberListVisible: false,
        },
        chatView: {
          isChannelListVisible: false,
          isMemberListVisible: false,
        },
        memberList: {
          isChannelListVisible: false,
          isMemberListVisible: true,
        },
      }[view];

      return {
        ui: {
          ...state.ui,
          mobileViewActiveColumn: view,
          ...updates,
        },
      };
    });
  },

  toggleServerNoticesPopup: (isOpen) => {
    set((state) => ({
      ui: {
        ...state.ui,
        isServerNoticesPopupOpen:
          isOpen !== undefined ? isOpen : !state.ui.isServerNoticesPopupOpen,
        serverNoticesPopupMinimized: false, // Reset minimized state when toggling
      },
    }));
  },

  minimizeServerNoticesPopup: (isMinimized) => {
    set((state) => ({
      ui: {
        ...state.ui,
        serverNoticesPopupMinimized:
          isMinimized !== undefined
            ? isMinimized
            : !state.ui.serverNoticesPopupMinimized,
      },
    }));
  },

  triggerServerShimmer: (serverId) => {
    set((state) => {
      const newShimmer = new Set(state.ui.serverShimmer);
      newShimmer.add(serverId);
      return {
        ui: {
          ...state.ui,
          serverShimmer: newShimmer,
        },
      };
    });
    // Clear shimmer after animation duration (e.g., 2 seconds)
    setTimeout(() => {
      get().clearServerShimmer(serverId);
    }, 2000);
  },

  clearServerShimmer: (serverId) => {
    set((state) => {
      const newShimmer = new Set(state.ui.serverShimmer);
      newShimmer.delete(serverId);
      return {
        ui: {
          ...state.ui,
          serverShimmer: newShimmer,
        },
      };
    });
  },

  updateGlobalSettings: (settings: Partial<GlobalSettings>) => {
    let saved = true;
    set((state) => {
      const newGlobalSettings = {
        ...state.globalSettings,
        ...settings,
      };
      saved = saveGlobalSettingsToLocalStorage(newGlobalSettings);
      return {
        globalSettings: newGlobalSettings,
      };
    });
    if (!saved) notifyStorageFull();
  },

  // Ignore list actions
  addToIgnoreList: (pattern: string) => {
    const trimmedPattern = pattern.trim();
    const { ignoreList } = get().globalSettings;
    if (!trimmedPattern || ignoreList.includes(trimmedPattern)) return;
    get().updateGlobalSettings({
      ignoreList: [...ignoreList, trimmedPattern],
    });
  },

  removeFromIgnoreList: (pattern: string) => {
    get().updateGlobalSettings({
      ignoreList: get().globalSettings.ignoreList.filter((p) => p !== pattern),
    });
  },

  // Attachment actions
  addInputAttachment: (attachment: Attachment) => {
    set((state) => ({
      ui: {
        ...state.ui,
        inputAttachments: [...state.ui.inputAttachments, attachment],
      },
    }));
  },

  removeInputAttachment: (attachmentId: string) => {
    set((state) => ({
      ui: {
        ...state.ui,
        inputAttachments: state.ui.inputAttachments.filter(
          (att) => att.id !== attachmentId,
        ),
      },
    }));
  },

  clearInputAttachments: () => {
    set((state) => ({
      ui: {
        ...state.ui,
        inputAttachments: [],
      },
    }));
  },

  // Metadata actions
  metadataGet: (serverId, target, keys) => {
    if (serverSupportsMetadata(serverId)) {
      ircClient.metadataGet(serverId, target, keys);
    }
  },

  metadataList: (serverId, target) => {
    if (!serverSupportsMetadata(serverId)) {
      return;
    }

    // Check if we've already requested metadata for this user
    const requestedUsers = get().userMetadataRequested[serverId] || new Set();
    if (requestedUsers.has(target)) {
      return; // Already requested
    }

    // Check if we already have metadata for this user (case-insensitive)
    const savedMetadata = loadSavedMetadata();
    const serverMetadata = savedMetadata[serverId];
    const targetLc = target.toLowerCase();
    const savedKey = serverMetadata
      ? Object.keys(serverMetadata).find((k) => k.toLowerCase() === targetLc)
      : undefined;
    if (savedKey && Object.keys(serverMetadata[savedKey]).length > 0) {
      // We already have metadata, mark as requested to avoid future requests
      set((state) => ({
        userMetadataRequested: {
          ...state.userMetadataRequested,
          [serverId]: new Set([
            ...(state.userMetadataRequested[serverId] || []),
            target,
          ]),
        },
      }));
      return; // No need to request
    }

    // Check if user is in any channel and has metadata there
    const server = get().servers.find((s) => s.id === serverId);
    if (server) {
      for (const channel of server.channels) {
        const user = channel.users.find(
          (u) => u.username.toLowerCase() === target.toLowerCase(),
        );
        if (user?.metadata && Object.keys(user.metadata).length > 0) {
          // We already have metadata, mark as requested
          set((state) => ({
            userMetadataRequested: {
              ...state.userMetadataRequested,
              [serverId]: new Set([
                ...(state.userMetadataRequested[serverId] || []),
                target,
              ]),
            },
          }));
          return; // No need to request
        }
      }
    }

    // Mark as requested and fetch metadata
    set((state) => ({
      userMetadataRequested: {
        ...state.userMetadataRequested,
        [serverId]: new Set([
          ...(state.userMetadataRequested[serverId] || []),
          target,
        ]),
      },
    }));

    // Drip-feed through the lazy queue so a bursty source (scroll-stop
    // on a wall of unfamiliar nicks, NAMES landing, etc.) doesn't trip
    // server-side recvq flood protection.
    enqueueMetadataList(ircClient, serverId, target);
  },

  metadataSet: (serverId, target, key, value, visibility) => {
    if (serverSupportsMetadata(serverId)) {
      ircClient.metadataSet(serverId, target, key, value, visibility);
    }
  },

  metadataClear: (serverId, target) => {
    if (serverSupportsMetadata(serverId)) {
      ircClient.metadataClear(serverId, target);
    }
  },

  metadataSub: (serverId, keys) => {
    if (serverSupportsMetadata(serverId)) {
      ircClient.metadataSub(serverId, keys);
    } else {
    }
  },

  metadataUnsub: (serverId, keys) => {
    if (serverSupportsMetadata(serverId)) {
      ircClient.metadataUnsub(serverId, keys);
    }
  },

  metadataSubs: (serverId) => {
    if (serverSupportsMetadata(serverId)) {
      ircClient.metadataSubs(serverId);
    }
  },

  metadataSync: (serverId, target) => {
    if (serverSupportsMetadata(serverId)) {
      ircClient.metadataSync(serverId, target);
    }
  },

  bouncerListNetworks: (bouncerServerId) => {
    ircClient.bouncerListNetworks(bouncerServerId);
  },
  bouncerAddNetwork: (bouncerServerId, attrs) => {
    get().clearBouncerError(bouncerServerId);
    ircClient.bouncerAddNetwork(bouncerServerId, encodeBouncerAttrs(attrs));
  },
  bouncerChangeNetwork: (bouncerServerId, netid, attrs) => {
    get().clearBouncerError(bouncerServerId);
    ircClient.bouncerChangeNetwork(
      bouncerServerId,
      netid,
      encodeBouncerAttrs(attrs),
    );
  },
  bouncerDelNetwork: (bouncerServerId, netid) => {
    get().clearBouncerError(bouncerServerId);
    ircClient.bouncerDelNetwork(bouncerServerId, netid);
  },
  clearBouncerError: (bouncerServerId) => {
    set((state) => {
      const bouncer = state.bouncers[bouncerServerId];
      if (!bouncer?.lastError) return {};
      return {
        bouncers: {
          ...state.bouncers,
          [bouncerServerId]: { ...bouncer, lastError: undefined },
        },
      };
    });
  },

  bouncerConnectNetwork: async (bouncerServerId, netid) => {
    const state = get();
    const parent = state.servers.find((s) => s.id === bouncerServerId);
    if (!parent) return undefined;
    // Idempotent: if we already have a child server for this binding,
    // do nothing -- whatever its current connectionState is, a fresh
    // connect would re-issue BIND on top of the existing socket. The
    // user can use the per-server reconnect affordance to retry.
    const childId = uuidv5(`${bouncerServerId}:${netid}`, CHANNEL_NAMESPACE);
    if (state.servers.some((s) => s.id === childId)) return undefined;
    // Reuse the parent's persisted credentials. Bouncers authenticate
    // the user once on the control connection and then accept child
    // connections from the same client with the same auth.
    const savedParent = storage.servers
      .load()
      .find((s) => s.id === bouncerServerId);
    if (!savedParent) return undefined;

    // Network name from the bouncer's BOUNCER NETWORK announcement (if
    // any) -- a friendly label for the new Server.
    const bouncer = state.bouncers[bouncerServerId];
    const network = bouncer?.networks[netid];
    const friendly = network?.attributes.name || `${parent.name}/${netid}`;

    // Persist the child config so a subsequent connectToSavedServers
    // can restore the same child. ServerConfig carries the
    // bouncerServerId + bouncerNetid linkage.
    const savedServers = storage.servers.load();
    if (!savedServers.find((s) => s.id === childId)) {
      savedServers.push({
        ...withoutSecrets(savedParent),
        id: childId,
        name: friendly,
        bouncerServerId,
        bouncerNetid: netid,
        isBouncerControl: false,
        addedAt: Date.now(),
      });
      if (!storage.servers.save(savedServers)) notifyStorageFull();
    }

    // Seed an in-memory Server row in "connecting" state so the UI
    // can show it immediately.
    set((state) => {
      if (state.servers.some((s) => s.id === childId)) return state;
      const seed: Server = {
        id: childId,
        name: friendly,
        host: parent.host,
        port: parent.port,
        channels: [],
        privateChats: [],
        users: [],
        isConnected: false,
        connectionState: "connecting",
        bouncerServerId,
        bouncerNetid: netid,
        // A bound network is the bouncer's account speaking, so the read
        // markers it keeps are ours to send there.
        account: parent.account,
      };
      return { servers: [...state.servers, seed] };
    });

    // We connect with the persisted parent host, since the in-memory one lost its protocol and path.
    // A socket that never opens reports no state change, so we mark the row
    // disconnected ourselves and it offers its reconnect.
    return connectBouncerChild(childId, netid, friendly, savedParent).catch(
      (error) => {
        console.error(`Failed to connect bouncer network ${netid}`, error);
        set((state) => ({
          servers: state.servers.map((s) =>
            s.id === childId
              ? { ...s, connectionState: "disconnected" as const }
              : s,
          ),
        }));
        return undefined;
      },
    );
  },

  sendRaw: (serverId, command) => {
    ircClient.sendRaw(serverId, command);
  },

  capAck: (serverId, key, capabilities) => {
    ircClient.capAck(serverId, key, capabilities);
  },

  aiWorkflowSetCollapsed: (serverId, workflowId, collapsed) => {
    set((state) => {
      const server = state.aiWorkflows[serverId];
      const wf = server?.[workflowId];
      if (!wf) return state;
      return {
        aiWorkflows: {
          ...state.aiWorkflows,
          [serverId]: { ...server, [workflowId]: { ...wf, collapsed } },
        },
      };
    });
  },

  aiWorkflowDismiss: (serverId, workflowId) => {
    set((state) => {
      const server = state.aiWorkflows[serverId];
      const wf = server?.[workflowId];
      if (!wf) return state;
      return {
        aiWorkflows: {
          ...state.aiWorkflows,
          [serverId]: {
            ...server,
            [workflowId]: { ...wf, dismissed: true, userOpened: false },
          },
        },
      };
    });
  },

  aiWorkflowReopen: (serverId, workflowId) => {
    set((state) => {
      const server = state.aiWorkflows[serverId];
      const wf = server?.[workflowId];
      if (!wf) return state;
      // Clearing `historical` here is deliberate: the flag exists to
      // keep the tray quiet on channel-join chathistory replay, but
      // once the user has explicitly clicked the inline pill to view
      // this run they want the card surfaced even if it was replayed.
      // userOpened is what BotToolsTray gates on now (live workflows
      // no longer auto-pop), so setting it here is what makes the
      // dropdown's "View" item actually surface the card.
      return {
        aiWorkflows: {
          ...state.aiWorkflows,
          [serverId]: {
            ...server,
            [workflowId]: {
              ...wf,
              dismissed: false,
              collapsed: false,
              historical: false,
              userOpened: true,
            },
          },
        },
      };
    });
  },

  aiSendAction: (serverId, botNick, action) => {
    // base64 of compact JSON; its alphabet needs no IRC tag-value escaping.
    const value = encodeBotToolsValue(action);
    ircClient.sendRaw(serverId, `@${BOT_TOOLS_TAG}=${value} TAGMSG ${botNick}`);
  },
}));

let lastRecentPlaceId: string | null = null;
function recordRecentPlace(state: AppState, serverId: string, itemId: string) {
  if (itemId === lastRecentPlaceId) return;
  const server = state.servers.find((s) => s.id === serverId);
  const channel = server?.channels.find((c) => c.id === itemId);
  const privateChat = server?.privateChats.find((pc) => pc.id === itemId);
  if (!channel && !privateChat) return;
  if (state.globalSettings.keepHistory === false) return;
  lastRecentPlaceId = itemId;
  recordPlace(
    channel
      ? { serverId, name: channel.name, kind: "channel" }
      : { serverId, name: privateChat?.username ?? "", kind: "dm" },
  );
}

// Seed the shared selection history from whatever localStorage restored at
// startup, then keep it current for every later selection change however it
// arrives (click, Ctrl+Tab, or another restore) -- this is what makes a
// call's return target correct even when the active channel was never
// chosen through selectChannel/selectPrivateChat.
for (const [serverId, selection] of Object.entries(
  useStore.getState().ui.perServerSelections,
)) {
  const itemId = selection.selectedChannelId ?? selection.selectedPrivateChatId;
  if (itemId) recordSelection(serverId, itemId);
}
useStore.subscribe((state) => {
  const serverId = state.ui.selectedServerId;
  if (!serverId) return;
  const selection = state.ui.perServerSelections[serverId];
  const itemId =
    selection?.selectedChannelId ?? selection?.selectedPrivateChatId;
  if (itemId) recordSelection(serverId, itemId);
  if (itemId) recordRecentPlace(state, serverId, itemId);
});

// Initialize protocol handlers
registerAllProtocolHandlers(ircClient, useStore);

// Set up event listeners for IRC client events
//
// TODO: We should have actual events here, The commended ones are never fired and seems to be causing a bug with the state management
// ircClient.on(
//   "message",
//   (response: { serverId: string; channelId: string; message: Message }) => {
//     const { serverId, channelId, message } = response;
//     useStore.getState().addMessage(message);
//   },
// );

// ircClient.on("system_message", (response: { message: Message }) => {
//   const { message } = response;
//   useStore.getState().addMessage(message);
// });

// ircClient.on("connect", (response: { servers: Server[] }) => {
//   const { servers } = response;
//   useStore.setState({ servers });
// });

// ircClient.on("disconnect", (response: { serverId: string }) => {
//   const { serverId } = response;
//   if (serverId) {
//     // Update specific server status
//     useStore.setState((state) => ({
//       servers: state.servers.map((server) =>
//         server.id === serverId ? { ...server, isConnected: false } : server,
//       ),
//     }));
//   } else {
//     // Refresh servers list
//     const servers = ircClient.getServers();
//     useStore.setState({ servers });
//   }
// });

export default useStore;
// Saved before the handlers register, since they settle the restored log
// against the mutes as they start.
useStore.subscribe((state, prev) => {
  if (state.mentionLog !== prev.mentionLog) {
    storage.mentionLog.save(state.mentionLog);
  }
});
registerAllHandlers(useStore);
setVoiceStore(useStore);

setAllowedSiteCheck((url, serverId) => {
  const { globalSettings, servers } = useStore.getState();
  return isAllowedSiteOnly(
    url,
    mediaLevelToSettings(
      globalSettings.mediaVisibilityLevel,
      globalSettings.mediaAllowedHosts,
    ),
    serverFilehosts(servers.find((s) => s.id === serverId)),
  );
});

// Another tab saves the whole settings blob, so we follow its allowed sites:
// a site removed there must stop loading here, and our next save must keep it
// removed.
if (typeof window !== "undefined") {
  window.addEventListener("storage", (event) => {
    if (event.key !== "globalSettings" || event.newValue === null) return;
    const saved = loadSavedGlobalSettings().mediaAllowedHosts ?? [];
    const current = useStore.getState().globalSettings.mediaAllowedHosts ?? [];
    if (
      saved.length === current.length &&
      saved.every((host, i) => host === current[i])
    )
      return;
    useStore.setState((state) => ({
      globalSettings: { ...state.globalSettings, mediaAllowedHosts: saved },
    }));
  });
}
