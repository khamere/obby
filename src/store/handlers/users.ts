import { t } from "@lingui/core/macro";
import { v4 as uuidv4 } from "uuid";
import type { StoreApi } from "zustand";
import { releaseAutoAway } from "../../lib/autoAway";
import { voiceDisplayName } from "../../lib/channelMentions";
import { moveDraft } from "../../lib/drafts";
import { isUserIgnored } from "../../lib/ignoreUtils";
import ircClient from "../../lib/ircClient";
import { saveLeftReason } from "../../lib/leftChannels";
import { isSilenced, moveChatMute } from "../../lib/mutes";
import { playNotificationSound } from "../../lib/notificationSounds";
import { releaseVoiceClient } from "../../lib/voice";
import type { Channel, Message, User } from "../../types";
import {
  generateDeterministicId,
  getCurrentSelection,
  isCurrentUserOf,
  isHistoryEvent,
  resolveUserMetadata,
  serverSupportsMetadata,
  setUserAway,
  whoisWithNickGone,
} from "../helpers";
import type { AppState } from "../index";
import * as storage from "../localStorage";
import { withChannelId } from "../mentionLog";
import {
  isAutomaticJoin,
  setAutomaticJoin,
  takeKeyedJoin,
  takePendingJoin,
} from "../pendingJoins";
import { carrySavedChannelName, withRenamedChannel } from "../renamedChannel";
import {
  isMemberRefreshPending,
  noteMemberJoined,
  noteMemberLeft,
  noteMemberRenamed,
} from "../whoReplyBatcher";
import { reportServerReply, SERVER_NOTICES_ID } from "./serverReplies";

const ERR_BADCHANNELKEY = "475";

// The server's own words stay in Server Notices, and the toast says it in the user's language.
function joinRefusalText(numeric: string, channelName: string): string {
  switch (numeric) {
    case "403":
      return t`${channelName} does not exist on this server`;
    case "405":
      return t`You are in too many channels to join ${channelName}. Leave one first`;
    case "471":
      return t`${channelName} is full. Try joining again later`;
    case "473":
      return t`${channelName} is invite-only. Ask a channel operator to invite you`;
    case "474":
      return t`You are banned from ${channelName}`;
    case "476":
    case "479":
      return t`${channelName} is not a valid channel name`;
    case "477":
      return t`Log in to a registered account to join ${channelName}`;
    case "489":
      return t`${channelName} takes secure connections only. Connect with TLS to join it`;
    case "500":
      return t`Joining too fast. Wait a moment, then join ${channelName} again`;
    case "520":
      return t`Only IRC operators can join ${channelName}`;
    default:
      return t`Could not join ${channelName}`;
  }
}

function setNeedsKey(
  store: StoreApi<AppState>,
  serverId: string,
  channelName: string,
  needsKey: boolean,
): boolean {
  const isTarget = (name: string) =>
    name.toLowerCase() === channelName.toLowerCase();
  let isChanged = false;
  store.setState((state) => {
    const server = state.servers.find((s) => s.id === serverId);
    const channel = server?.channels.find((c) => isTarget(c.name));
    if (!channel || !!channel.needsKey === needsKey) return {};
    isChanged = true;
    return {
      servers: state.servers.map((s) =>
        s.id !== serverId
          ? s
          : {
              ...s,
              channels: s.channels.map((c) =>
                isTarget(c.name)
                  ? {
                      ...c,
                      needsKey,
                      ...(needsKey && {
                        isLoadingHistory: false,
                        hasMoreHistory: false,
                      }),
                    }
                  : c,
              ),
            },
      ),
    };
  });
  return isChanged;
}

// The server stops telling us who is in a channel once we are out of it, so we drop the member list with our membership.
function setLeftReason(
  store: StoreApi<AppState>,
  serverId: string,
  channelName: string,
  leftReason: Channel["leftReason"],
): boolean {
  const isTarget = (name: string) =>
    name.toLowerCase() === channelName.toLowerCase();
  let isChanged = false;
  let shownName = channelName;
  store.setState((state) => {
    const server = state.servers.find((s) => s.id === serverId);
    const channel = server?.channels.find((c) => isTarget(c.name));
    if (!channel || channel.leftReason === leftReason) return {};
    isChanged = true;
    shownName = channel.name;
    return {
      servers: state.servers.map((s) =>
        s.id !== serverId
          ? s
          : {
              ...s,
              channels: s.channels.map((c) =>
                isTarget(c.name)
                  ? {
                      ...c,
                      leftReason,
                      ...(leftReason && { users: [], isLoadingHistory: false }),
                    }
                  : c,
              ),
            },
      ),
    };
  });
  if (isChanged || !leftReason) saveLeftReason(serverId, shownName, leftReason);
  // A call runs on our membership of its channel, so it ends when the membership does.
  if (isChanged && leftReason) releaseVoiceClient(serverId, shownName);
  return isChanged;
}

// We save a private chat by its peer's nick, so the next page load reopens the chat under the nick its peer has now.
function carrySavedPrivateChatNick(
  serverId: string,
  host: string,
  oldNick: string,
  newNick: string,
): void {
  const isOld = (nick: string | null | undefined) =>
    nick?.toLowerCase() === oldNick.toLowerCase();
  try {
    const selections = storage.uiSelections.load();
    const selection = selections.perServerSelections?.[serverId];
    const last = selections.lastSelection;
    const isLast =
      !!last && last.serverHost === host && isOld(last.privateChatUsername);
    if (isOld(selection?.selectedPrivateChatUsername) || isLast)
      storage.uiSelections.save({
        ...selections,
        perServerSelections:
          selection && isOld(selection.selectedPrivateChatUsername)
            ? {
                ...selections.perServerSelections,
                [serverId]: {
                  ...selection,
                  selectedPrivateChatUsername: newNick,
                },
              }
            : selections.perServerSelections,
        lastSelection: isLast
          ? { ...last, privateChatUsername: newNick }
          : last,
      });
    const pinned = storage.pinnedChats.load();
    if (pinned[serverId]?.some((pin) => isOld(pin.username)))
      storage.pinnedChats.save({
        ...pinned,
        [serverId]: pinned[serverId].map((pin) =>
          isOld(pin.username) ? { ...pin, username: newNick } : pin,
        ),
      });
  } catch {
    // Storage is full or closed to us, and the open chat still carries the new nick until the page reloads.
  }
}

function isOwnNick(serverId: string, nick: string): boolean {
  return ircClient.getNick(serverId)?.toLowerCase() === nick.toLowerCase();
}

// History keeps the nick each line was sent under, which may have changed hands since, so the account decides whose line it is where both are known.
function isOwnHistoryLine(
  state: AppState,
  serverId: string,
  nick: string,
  account: string | undefined,
): boolean {
  const server = state.servers.find((s) => s.id === serverId);
  // A bouncer network carries the bouncer's login, which names no account on the network behind it.
  const ownAccount = server?.bouncerServerId ? undefined : server?.account;
  if (account && ownAccount)
    return account.toLowerCase() === ownAccount.toLowerCase();
  return isOwnNick(serverId, nick);
}

// We save only a nick the user asked for, so a nick the server assigns us never sticks.
const requestedNicks = new Map<string, string>();

export function rememberRequestedNick(serverId: string, nick: string): void {
  requestedNicks.set(serverId, nick.toLowerCase());
}

function saveConfirmedNick(
  store: StoreApi<AppState>,
  serverId: string,
  newNick: string,
): void {
  if (requestedNicks.get(serverId) !== newNick.toLowerCase()) return;
  if (ircClient.getNick(serverId) !== newNick) return;
  requestedNicks.delete(serverId);
  store.getState().updateServer(serverId, { nickname: newNick });
}

// Goes through addMessage so an event line replayed from chathistory on a
// later reconnect (same content, time and user) is dropped, not shown again.
function appendMessage(
  store: StoreApi<AppState>,
  _serverId: string,
  _channelId: string,
  message: Message,
): void {
  store.getState().addMessage(message);
}

function makeEventMessage(
  type: Message["type"],
  content: string,
  userId: string,
  channelId: string,
  serverId: string,
  timestamp: Date,
  fromHistory?: boolean,
  isOwnEvent?: boolean,
): Message {
  return {
    id: uuidv4(),
    type,
    content,
    timestamp,
    userId,
    channelId,
    serverId,
    reactions: [],
    replyMessage: null,
    mentioned: [],
    fromHistory,
    ...(isOwnEvent && { isOwnEvent }),
  };
}

function partContent(
  channelName: string,
  reason: string | undefined,
  isOwn: boolean,
): string {
  const channel = voiceDisplayName(channelName);
  if (isOwn)
    return reason
      ? t`You left ${{ channelName: channel }} (${reason})`
      : t`You left ${{ channelName: channel }}`;
  return reason
    ? t`left ${{ channelName: channel }} (${reason})`
    : t`left ${{ channelName: channel }}`;
}

function kickContent(
  channelName: string,
  username: string,
  reason: string | undefined,
  isOwn: boolean,
): string {
  const channel = voiceDisplayName(channelName);
  if (isOwn)
    return reason
      ? t`You were kicked from ${{ channelName: channel }} by ${username} (${reason})`
      : t`You were kicked from ${{ channelName: channel }} by ${username}`;
  return reason
    ? t`was kicked from ${{ channelName: channel }} by ${username} (${reason})`
    : t`was kicked from ${{ channelName: channel }} by ${username}`;
}

// Our own JOINs this soon after registration only restore membership: a
// bouncer like soju replays every channel to each new client, and we rejoin
// cached channels ourselves on reconnect. Announcing them would claim a join
// that nobody else saw, stamped with the reconnect time.
const MEMBERSHIP_RESTORE_WINDOW_MS = 15_000;
const registeredAt = new Map<string, number>();

export function isMembershipRestoreJoin(
  serverId: string,
  now: number = Date.now(),
): boolean {
  const at = registeredAt.get(serverId);
  return at !== undefined && now - at < MEMBERSHIP_RESTORE_WINDOW_MS;
}

export function registerUserHandlers(store: StoreApi<AppState>): void {
  ircClient.on("ready", ({ serverId }) => {
    registeredAt.set(serverId, Date.now());
  });

  ircClient.on("JOIN_REFUSED", ({ serverId, channelName, numeric }) => {
    // The server refused a join the user just asked for, so we drop the entry we added for it.
    const isNewJoin = takePendingJoin(serverId, channelName);
    const hadKey = takeKeyedJoin(serverId, channelName);
    if (isNewJoin) store.getState().forgetChannel(serverId, channelName);
    const isAutomatic = isAutomaticJoin(serverId, channelName);
    if (numeric !== ERR_BADCHANNELKEY) {
      if (!isAutomatic)
        store.getState().addGlobalNotification({
          type: "fail",
          command: "JOIN",
          code: numeric,
          message: joinRefusalText(numeric, channelName),
          target: channelName,
          serverId,
        });
      return;
    }
    if (!isNewJoin) setNeedsKey(store, serverId, channelName, true);
    if (!isAutomatic)
      store.setState({
        channelKeyPrompt: { serverId, channelName, isWrongKey: hadKey },
      });
  });

  ircClient.on(
    "JOIN",
    ({
      serverId,
      username,
      channelName,
      batchTag,
      time,
      account,
      realname,
    }) => {
      if (batchTag) {
        const state = store.getState();
        const batch = state.activeBatches[serverId]?.[batchTag];
        if (batch) {
          if (batch.type === "chathistory") {
            // Historical join from event-playback — create a message record, skip live mutation.
            // Use the channel scoped by the batch, not all channels.
            const batchChannelName = batch.parameters?.[0];
            if (
              batchChannelName &&
              !isOwnHistoryLine(state, serverId, username, account) &&
              state.globalSettings.showEvents &&
              state.globalSettings.showJoinsParts
            ) {
              const server = state.servers.find((s) => s.id === serverId);
              const channel = server?.channels.find(
                (c) => c.name.toLowerCase() === batchChannelName.toLowerCase(),
              );
              if (channel) {
                appendMessage(
                  store,
                  serverId,
                  channel.id,
                  makeEventMessage(
                    "join",
                    t`joined ${{ channelName: voiceDisplayName(channelName) }}`,
                    username,
                    channel.id,
                    serverId,
                    time ? new Date(time) : new Date(),
                    true,
                  ),
                );
              }
            }
            return;
          }
          // Netsplit/netjoin batch — defer to batch handler
          batch.events.push({
            type: "JOIN",
            data: { serverId, username, channelName, account, realname },
          });
          return;
        }
      }

      const isOurJoin = isOwnNick(serverId, username);

      if (isOurJoin) {
        takePendingJoin(serverId, channelName);
        takeKeyedJoin(serverId, channelName);
        setAutomaticJoin(serverId, channelName, false);
        // The history and member requests sent with the refused join failed, so we send them again now that we are in.
        const hadNeededKey = setNeedsKey(store, serverId, channelName, false);
        const hadLeft = setLeftReason(store, serverId, channelName, undefined);
        if (hadNeededKey || hadLeft)
          ircClient.loadHistoryOrMembers(serverId, channelName);
        // Server-initiated JOIN (Unreal persistence, sajoin, perform list,
        // perform-on-connect): joinChannel() never ran, so the CHATHISTORY
        // + WHO chain that normally lives inside it was never kicked off.
        // Mirror joinChannel's tail here for the channel-doesn't-exist case
        // so the nicklist actually populates. Don't add ourselves to the
        // member list — NAMES populates it with proper modes.
        let isNewChannel = false;
        let isAskingMembersNow = false;
        store.setState((state) => {
          const server = state.servers.find((s) => s.id === serverId);
          if (!server) return {};

          const isJoined = (c: Channel) =>
            c.name.toLowerCase() === channelName.toLowerCase();
          const existing = server.channels.find(isJoined);
          if (existing) {
            // Members we hold from an earlier stay may have left or changed status, so we ask who is here now unless a request sent with the join is still open.
            if (isMemberRefreshPending(serverId, channelName)) return {};
            // A history load in flight asks when it ends, and otherwise we ask right away.
            isAskingMembersNow = !existing.isLoadingHistory;
            return {
              servers: state.servers.map((s) =>
                s.id !== serverId
                  ? s
                  : {
                      ...s,
                      channels: s.channels.map((c) =>
                        isJoined(c)
                          ? { ...c, needsWhoRequest: !isAskingMembersNow }
                          : c,
                      ),
                    },
              ),
            };
          }

          // soju bouncer control session has no real chathistory.
          const hasChathistory =
            !server.isBouncerControl &&
            !!server.capabilities?.includes("draft/chathistory");
          isNewChannel = true;

          return {
            servers: state.servers.map((s) => {
              if (s.id !== serverId) return s;
              return {
                ...s,
                channels: [
                  ...s.channels,
                  {
                    id: generateDeterministicId(serverId, channelName),
                    name: channelName,
                    isPrivate: false,
                    serverId,
                    unreadCount: 0,
                    isMentioned: false,
                    messages: [],
                    users: [],
                    isLoadingHistory: hasChathistory,
                    hasMoreHistory: hasChathistory,
                    needsWhoRequest: !!hasChathistory,
                    chathistoryRequested: hasChathistory,
                  },
                ],
              };
            }),
          };
        });
        store.setState((state) => {
          const joined = state.servers
            .find((s) => s.id === serverId)
            ?.channels.find(
              (c) => c.name.toLowerCase() === channelName.toLowerCase(),
            );
          if (!joined) return {};
          const mentionLog = withChannelId(
            state.mentionLog,
            serverId,
            joined.name,
            joined.id,
          );
          return mentionLog === state.mentionLog ? {} : { mentionLog };
        });
        // ircClient I/O OUTSIDE setState: triggerEvent inside setState
        // causes a nested-setState race (see batches.ts:215-218).
        if (isNewChannel) ircClient.loadHistoryOrMembers(serverId, channelName);
        if (isAskingMembersNow) {
          ircClient.requestMembers(serverId, channelName);
          // The channel's own picture and name may have changed while we were away, so we ask for them with its members.
          if (serverSupportsMetadata(store.getState(), serverId))
            ircClient.metadataGet(serverId, channelName, [
              "avatar",
              "display-name",
            ]);
        }
        // Fall through to shared message creation below — same JOIN event, same path.
      } else {
        noteMemberJoined(serverId, channelName, username);
        store.setState((state) => {
          const updatedServers = state.servers.map((server) => {
            if (server.id !== serverId) return server;

            // Restore metadata so live joins show avatars immediately.
            const savedMetadata = storage.metadata.load();
            const serverMetadata = savedMetadata[serverId];
            const joinedUserMetadata = resolveUserMetadata(
              username,
              serverMetadata,
              server.channels,
            );

            const updatedChannels = server.channels.map((channel) => {
              if (channel.name.toLowerCase() !== channelName.toLowerCase())
                return channel;

              const alreadyIn = channel.users.some(
                (u) => u.username.toLowerCase() === username.toLowerCase(),
              );
              if (alreadyIn) return channel;

              const newUser: User = {
                id: uuidv4(),
                username,
                isOnline: true,
                account: account || undefined,
                realname: realname || undefined,
                metadata: joinedUserMetadata,
              };

              return { ...channel, users: [...channel.users, newUser] };
            });

            return { ...server, channels: updatedChannels };
          });

          return { servers: updatedServers };
        });
      }

      const state = store.getState();
      if (
        state.globalSettings.showEvents &&
        state.globalSettings.showJoinsParts &&
        !(isOurJoin && isMembershipRestoreJoin(serverId))
      ) {
        const server = state.servers.find((s) => s.id === serverId);
        const channel = server?.channels.find(
          (c) => c.name.toLowerCase() === channelName.toLowerCase(),
        );
        if (channel) {
          appendMessage(
            store,
            serverId,
            channel.id,
            makeEventMessage(
              "join",
              isOurJoin
                ? t`You joined ${{ channelName: voiceDisplayName(channelName) }}`
                : t`joined ${{ channelName: voiceDisplayName(channelName) }}`,
              username,
              channel.id,
              serverId,
              time ? new Date(time) : new Date(),
              undefined,
              isOurJoin,
            ),
          );
        }
      }
    },
  );

  ircClient.on("NICK", ({ serverId, oldNick, newNick, batchTag, mtags }) => {
    if (batchTag) {
      const state = store.getState();
      const batch = state.activeBatches[serverId]?.[batchTag];
      if (batch?.type === "chathistory") {
        // Historical nick change from event-playback — create a message record, skip live mutation.
        if (
          state.globalSettings.showEvents &&
          state.globalSettings.showNickChanges
        ) {
          const channelName = batch.parameters?.[0];
          if (channelName) {
            const server = state.servers.find((s) => s.id === serverId);
            const channel = server?.channels.find(
              (c) => c.name.toLowerCase() === channelName.toLowerCase(),
            );
            if (channel) {
              const isOurNickChange =
                isOwnNick(serverId, oldNick) || isOwnNick(serverId, newNick);
              appendMessage(
                store,
                serverId,
                channel.id,
                makeEventMessage(
                  "nick",
                  isOurNickChange
                    ? t`You are now known as **${newNick}**`
                    : t`is now known as **${newNick}**`,
                  oldNick,
                  channel.id,
                  serverId,
                  mtags?.time ? new Date(mtags.time) : new Date(),
                  true,
                  isOurNickChange,
                ),
              );
            }
          }
        }
        return;
      }
    }
    saveConfirmedNick(store, serverId, newNick);
    noteMemberRenamed(serverId, oldNick, newNick);
    moveChatMute(serverId, "dm", oldNick, newNick);
    moveDraft(serverId, oldNick, newNick);
    const renamedServer = store
      .getState()
      .servers.find((s) => s.id === serverId);
    const renamedChat = renamedServer?.privateChats?.find(
      (pc) => pc.username.toLowerCase() === oldNick.toLowerCase(),
    );
    if (renamedServer && renamedChat)
      carrySavedPrivateChatNick(serverId, renamedServer.host, oldNick, newNick);
    store.setState((state) => {
      const updatedServers = state.servers.map((server) => {
        if (server.id === serverId) {
          const updatedChannels = server.channels.map((channel) => {
            const updatedUsers = channel.users.map((user) => {
              if (user.username === oldNick) {
                return { ...user, username: newNick };
              }
              return user;
            });
            return { ...channel, users: updatedUsers };
          });
          // The open DM takes the new nick whether or not nick changes are
          // shown: its mute has moved to that nick, and the person's next
          // message arrives under it.
          const updatedPrivateChats = server.privateChats?.map((pc) =>
            pc.username.toLowerCase() === oldNick.toLowerCase()
              ? { ...pc, username: newNick }
              : pc,
          );
          return {
            ...server,
            channels: updatedChannels,
            privateChats: updatedPrivateChats,
          };
        }
        return server;
      });

      // Update currentUser only if this nick change is for the currently selected server
      // and it's our own nick that changed
      let updatedCurrentUser = state.currentUser;
      const serverCurrentUser = ircClient.getCurrentUser(serverId);
      const isOurNick =
        serverCurrentUser?.username === oldNick ||
        serverCurrentUser?.username === newNick;

      if (
        isCurrentUserOf(state.currentUser, serverCurrentUser) &&
        isOurNick &&
        state.currentUser &&
        state.currentUser.username === oldNick
      ) {
        updatedCurrentUser = { ...state.currentUser, username: newNick };
      }

      const selection = state.ui.perServerSelections[serverId];
      return {
        servers: updatedServers,
        currentUser: updatedCurrentUser,
        ...(renamedChat &&
          selection?.selectedPrivateChatId === renamedChat.id && {
            ui: {
              ...state.ui,
              perServerSelections: {
                ...state.ui.perServerSelections,
                [serverId]: {
                  ...selection,
                  selectedPrivateChatUsername: newNick,
                },
              },
            },
          }),
        // The profile stays on the old nick, which no one holds now; a change of case only keeps the same nick.
        whoisData:
          oldNick.toLowerCase() === newNick.toLowerCase()
            ? state.whoisData
            : whoisWithNickGone(state.whoisData, serverId, oldNick),
      };
    });

    const state = store.getState();
    const server = state.servers.find((s) => s.id === serverId);
    if (
      server &&
      state.globalSettings.showEvents &&
      state.globalSettings.showNickChanges
    ) {
      const isOurNickChange =
        isOwnNick(serverId, oldNick) || isOwnNick(serverId, newNick);
      const nickContent = isOurNickChange
        ? t`You are now known as **${newNick}**`
        : t`is now known as **${newNick}**`;
      const nickTime = mtags?.time ? new Date(mtags.time) : new Date();

      server.channels.forEach((channel) => {
        const userWasInChannel = channel.users.some(
          (user) => user.username === newNick,
        );
        if (userWasInChannel) {
          appendMessage(
            store,
            serverId,
            channel.id,
            makeEventMessage(
              "nick",
              nickContent,
              oldNick, // userId is old nick so the message avatar/link resolves correctly
              channel.id,
              serverId,
              nickTime,
              undefined,
              isOurNickChange,
            ),
          );
        }
      });

      const privateChat = server.privateChats?.find(
        (pc) => pc.username.toLowerCase() === newNick.toLowerCase(),
      );
      if (privateChat) {
        appendMessage(
          store,
          serverId,
          privateChat.id,
          makeEventMessage(
            "nick",
            nickContent,
            oldNick,
            privateChat.id,
            serverId,
            nickTime,
            undefined,
            isOurNickChange,
          ),
        );
      }
    }
  });

  ircClient.on(
    "QUIT",
    ({ serverId, username, reason, batchTag, time, account }) => {
      if (batchTag) {
        const state = store.getState();
        const batch = state.activeBatches[serverId]?.[batchTag];
        if (batch) {
          if (batch.type === "chathistory") {
            // Historical quit from event-playback — create a message record, skip live mutation.
            // Our own quit ended a connection we have since replaced, and history leaves out the JOIN that brought us back, so we leave the quit out with it.
            if (
              !isOwnHistoryLine(state, serverId, username, account) &&
              state.globalSettings.showEvents &&
              state.globalSettings.showQuits
            ) {
              const channelName = batch.parameters?.[0];
              if (channelName) {
                const server = state.servers.find((s) => s.id === serverId);
                const channel = server?.channels.find(
                  (c) => c.name.toLowerCase() === channelName.toLowerCase(),
                );
                if (channel) {
                  appendMessage(
                    store,
                    serverId,
                    channel.id,
                    makeEventMessage(
                      "quit",
                      reason ? t`quit (${reason})` : t`quit`,
                      username,
                      channel.id,
                      serverId,
                      time ? new Date(time) : new Date(),
                      true,
                    ),
                  );
                }
              }
            }
            return;
          }
          // Netsplit/netjoin batch — defer to batch handler
          batch.events.push({
            type: "QUIT",
            data: { serverId, username, reason },
          });
          return;
        }
      }

      noteMemberLeft(serverId, undefined, username);
      // Capture which channels the user was in before the store mutation removes them
      const state = store.getState();
      const server = state.servers.find((s) => s.id === serverId);
      const channelsUserWasIn: string[] = [];

      if (server) {
        server.channels.forEach((channel) => {
          const userWasInChannel = channel.users.some(
            (user) => user.username === username,
          );
          if (userWasInChannel) {
            channelsUserWasIn.push(channel.id);
          }
        });
      }

      store.setState((state) => {
        const updatedServers = state.servers.map((server) => {
          if (server.id === serverId) {
            const updatedChannels = server.channels.map((channel) => {
              const updatedUsers = channel.users.filter(
                (user) => user.username !== username,
              );
              return { ...channel, users: updatedUsers };
            });

            return { ...server, channels: updatedChannels };
          }
          return server;
        });

        return {
          servers: updatedServers,
          whoisData: whoisWithNickGone(state.whoisData, serverId, username),
        };
      });

      if (state.globalSettings.showEvents && state.globalSettings.showQuits) {
        if (server) {
          const isOurQuit = isOwnNick(serverId, username);
          const quitContent = isOurQuit
            ? reason
              ? t`You quit (${reason})`
              : t`You quit`
            : reason
              ? t`quit (${reason})`
              : t`quit`;
          server.channels.forEach((channel) => {
            if (channelsUserWasIn.includes(channel.id)) {
              appendMessage(
                store,
                serverId,
                channel.id,
                makeEventMessage(
                  "quit",
                  quitContent,
                  username,
                  channel.id,
                  serverId,
                  time ? new Date(time) : new Date(),
                  undefined,
                  isOurQuit,
                ),
              );
            }
          });
        }
      }

      if (server) {
        channelsUserWasIn.forEach((channelId) => {
          const key = `${serverId}-${channelId}`;
          store.setState((state) => {
            const currentUsers = state.typingUsers[key] || [];
            const currentTimers = state.typingTimers[key] || {};

            if (currentTimers[username]) {
              clearTimeout(currentTimers[username]);
            }

            const { [username]: removedTimer, ...remainingTimers } =
              currentTimers;

            return {
              typingUsers: {
                ...state.typingUsers,
                [key]: currentUsers.filter((u) => u.username !== username),
              },
              typingTimers: {
                ...state.typingTimers,
                [key]: remainingTimers,
              },
            };
          });
        });
      }
    },
  );

  ircClient.on(
    "PART",
    ({ serverId, username, channelName, reason, batchTag, time }) => {
      if (batchTag) {
        const state = store.getState();
        const batch = state.activeBatches[serverId]?.[batchTag];
        if (batch?.type === "chathistory") {
          // Historical part from event-playback — create a message record, skip live mutation.
          if (
            state.globalSettings.showEvents &&
            state.globalSettings.showJoinsParts
          ) {
            const batchChannelName = batch.parameters?.[0] ?? channelName;
            const server = state.servers.find((s) => s.id === serverId);
            const channel = server?.channels.find(
              (c) => c.name.toLowerCase() === batchChannelName.toLowerCase(),
            );
            if (channel) {
              appendMessage(
                store,
                serverId,
                channel.id,
                makeEventMessage(
                  "part",
                  partContent(
                    channelName,
                    reason,
                    isOwnNick(serverId, username),
                  ),
                  username,
                  channel.id,
                  serverId,
                  time ? new Date(time) : new Date(),
                  true,
                  isOwnNick(serverId, username),
                ),
              );
            }
          }
          return;
        }
      }
      noteMemberLeft(serverId, channelName, username);
      store.setState((state) => {
        const updatedServers = state.servers.map((server) => {
          if (server.id === serverId) {
            const updatedChannels = server.channels.map((channel) => {
              if (channel.name.toLowerCase() === channelName.toLowerCase()) {
                return {
                  ...channel,
                  users: channel.users.filter(
                    (user) => user.username !== username,
                  ),
                };
              }
              return channel;
            });
            return { ...server, channels: updatedChannels };
          }
          return server;
        });

        return { servers: updatedServers };
      });
      if (isOwnNick(serverId, username))
        setLeftReason(store, serverId, channelName, "parted");

      const state = store.getState();
      if (
        state.globalSettings.showEvents &&
        state.globalSettings.showJoinsParts
      ) {
        const server = state.servers.find((s) => s.id === serverId);
        if (server) {
          const channel = server.channels.find(
            (c) => c.name.toLowerCase() === channelName.toLowerCase(),
          );
          if (channel) {
            appendMessage(
              store,
              serverId,
              channel.id,
              makeEventMessage(
                "part",
                partContent(channelName, reason, isOwnNick(serverId, username)),
                username,
                channel.id,
                serverId,
                time ? new Date(time) : new Date(),
                undefined,
                isOwnNick(serverId, username),
              ),
            );
          }
        }
      }

      const server = state.servers.find((s) => s.id === serverId);
      if (server) {
        const channel = server.channels.find(
          (c) => c.name.toLowerCase() === channelName.toLowerCase(),
        );
        if (channel) {
          const key = `${serverId}-${channel.id}`;
          store.setState((state) => {
            const currentUsers = state.typingUsers[key] || [];
            const currentTimers = state.typingTimers[key] || {};

            if (currentTimers[username]) {
              clearTimeout(currentTimers[username]);
            }

            const { [username]: removedTimer, ...remainingTimers } =
              currentTimers;

            return {
              typingUsers: {
                ...state.typingUsers,
                [key]: currentUsers.filter((u) => u.username !== username),
              },
              typingTimers: {
                ...state.typingTimers,
                [key]: remainingTimers,
              },
            };
          });
        }
      }
    },
  );

  ircClient.on(
    "KICK",
    ({ serverId, mtags, username, target, channelName, reason }) => {
      const historical = isHistoryEvent(store.getState(), serverId, mtags);
      if (!historical) {
        noteMemberLeft(serverId, channelName, target);
        store.setState((state) => {
          const updatedServers = state.servers.map((server) => {
            if (server.id !== serverId) return server;
            const updatedChannels = server.channels.map((channel) => {
              if (channel.name.toLowerCase() === channelName.toLowerCase()) {
                return {
                  ...channel,
                  users: channel.users.filter(
                    (user) => user.username !== target,
                  ),
                };
              }
              return channel;
            });
            return { ...server, channels: updatedChannels };
          });

          return { servers: updatedServers };
        });
      }
      if (!historical && isOwnNick(serverId, target)) {
        setLeftReason(store, serverId, channelName, "kicked");
        // A kick can land while another chat is open or the app is in the background, so we tell the user wherever they are.
        if (!isOwnNick(serverId, username)) {
          const channel = voiceDisplayName(channelName);
          store.getState().addGlobalNotification({
            type: "warn",
            command: "KICK",
            code: "KICKED",
            message: reason
              ? t`${username} kicked you from ${channel}: ${reason}`
              : t`${username} kicked you from ${channel}`,
            target: channelName,
            serverId,
          });
        }
      }

      const state = store.getState();
      if (state.globalSettings.showEvents && state.globalSettings.showKicks) {
        const server = state.servers.find((s) => s.id === serverId);
        if (server) {
          const channel = server.channels.find(
            (c) => c.name.toLowerCase() === channelName.toLowerCase(),
          );
          if (channel) {
            appendMessage(store, serverId, channel.id, {
              ...makeEventMessage(
                "kick",
                kickContent(
                  channelName,
                  username,
                  reason,
                  isOwnNick(serverId, target),
                ),
                target,
                channel.id,
                serverId,
                mtags?.time ? new Date(mtags.time) : new Date(),
                historical,
                isOwnNick(serverId, target),
              ),
              actor: username,
              ...(isOwnNick(serverId, username) && { involvesUs: true }),
            });
          }
        }
      }
      if (historical) return;

      const server = state.servers.find((s) => s.id === serverId);
      if (server) {
        const channel = server.channels.find(
          (c) => c.name.toLowerCase() === channelName.toLowerCase(),
        );
        if (channel) {
          const key = `${serverId}-${channel.id}`;
          store.setState((state) => {
            const currentUsers = state.typingUsers[key] || [];
            const currentTimers = state.typingTimers[key] || {};

            if (currentTimers[target]) {
              clearTimeout(currentTimers[target]);
            }

            const { [target]: removedTimer, ...remainingTimers } =
              currentTimers;

            return {
              typingUsers: {
                ...state.typingUsers,
                [key]: currentUsers.filter((u) => u.username !== target),
              },
              typingTimers: {
                ...state.typingTimers,
                [key]: remainingTimers,
              },
            };
          });
        }
      }
    },
  );

  ircClient.on("INVITE", ({ serverId, mtags, inviter, target, channel }) => {
    const state = store.getState();
    if (isHistoryEvent(state, serverId, mtags)) return;
    const server = state.servers.find((s) => s.id === serverId);
    if (!server) return;

    const currentUser = ircClient.getCurrentUser(serverId);
    if (!currentUser) return;

    const isForCurrentUser =
      target.toLowerCase() === currentUser.username.toLowerCase();
    const content = isForCurrentUser
      ? t`${inviter} has invited you to join ${channel}`
      : t`${inviter} has invited ${target} to join ${channel}`;
    // An invite for us waits in Server Notices, which every server has, and one for someone else goes to the channel it names.
    const namedChannel = server.channels.find(
      (c) => c.name.toLowerCase() === channel.toLowerCase(),
    );
    const targetChannelId =
      !isForCurrentUser && namedChannel ? namedChannel.id : SERVER_NOTICES_ID;

    const inviteMessage: Message = {
      ...makeEventMessage(
        "invite",
        content,
        inviter,
        targetChannelId,
        serverId,
        new Date(),
      ),
      inviteChannel: channel,
      inviteTarget: target,
    };

    appendMessage(store, serverId, targetChannelId, inviteMessage);
    if (
      !isForCurrentUser ||
      isSilenced(serverId, undefined, true) ||
      isUserIgnored(
        inviter,
        undefined,
        undefined,
        state.globalSettings.ignoreList,
      )
    )
      return;
    state.addGlobalNotification({
      type: "note",
      command: "INVITE",
      code: "INVITED",
      message: t`${inviter} invited you to ${channel}. Open Server Notices to join`,
      target: channel,
      serverId,
    });
    void playNotificationSound(state.globalSettings);
  });

  ircClient.on("INVITE_SENT", ({ serverId, target, channel }) => {
    const state = store.getState();
    const server = state.servers.find((s) => s.id === serverId);
    if (!server) return;

    // Show the confirmation in the currently selected channel on this server
    const selection = state.ui.perServerSelections[serverId];
    const targetChannelId =
      selection?.selectedChannelId ?? server.channels[0]?.id ?? null;
    if (!targetChannelId) return;

    const inviteMessage: Message = {
      ...makeEventMessage(
        "invite",
        t`You invited ${target} to join ${channel}`,
        "",
        targetChannelId,
        serverId,
        new Date(),
      ),
      inviteChannel: channel,
      inviteTarget: target,
    };

    appendMessage(store, serverId, targetChannelId, inviteMessage);
  });

  // A server can cut a retried nick back to its NICKLEN, so we count our retries on each connection.
  const nickRetries = new Map<string, number>();
  ircClient.on("connectionStateChange", ({ serverId, connectionState }) => {
    if (connectionState === "connected") nickRetries.delete(serverId);
  });

  ircClient.on("NICK_ERROR", ({ serverId, code, error, nick, message }) => {
    // Only registration needs some nick to go on, so a registered user keeps their nick, and we stop after a few tries.
    const registered = store
      .getState()
      .servers.find((s) => s.id === serverId)?.isRegistered;
    const retries = nickRetries.get(serverId) ?? 0;
    if (code === "433" && nick && !registered && retries < 3) {
      nickRetries.set(serverId, retries + 1);
      const newNick = `${nick}_`;
      ircClient.changeNick(serverId, newNick);

      const state = store.getState();
      const server = state.servers.find((s) => s.id === serverId);
      if (server && getCurrentSelection(state).selectedChannelId) {
        const channel = server.channels.find(
          (c) => c.id === getCurrentSelection(state).selectedChannelId,
        );
        if (channel) {
          appendMessage(
            store,
            serverId,
            channel.id,
            makeEventMessage(
              "system",
              t`Nickname “${nick}” already in use, retrying with “${newNick}”`,
              "system",
              channel.id,
              serverId,
              new Date(),
            ),
          );
        }
      }

      // Don't show error notification for 433 since we're auto-retrying
      return;
    }

    const state = store.getState();
    state.addGlobalNotification({
      type: "fail",
      command: "NICK",
      code,
      message: `${error}: ${message}`,
      target: nick,
      serverId,
    });

    const server = state.servers.find((s) => s.id === serverId);
    if (server && getCurrentSelection(state).selectedChannelId) {
      const channel = server.channels.find(
        (c) => c.id === getCurrentSelection(state).selectedChannelId,
      );
      if (channel) {
        appendMessage(
          store,
          serverId,
          channel.id,
          makeEventMessage(
            "system",
            t`Nick change failed: ${error} ${nick ? `(${nick})` : ""}`,
            "system",
            channel.id,
            serverId,
            new Date(),
          ),
        );
      }
    }
  });

  ircClient.on(
    "FAIL",
    ({ serverId, command, code, target, context, message }) => {
      reportServerReply(store, {
        serverId,
        type: "fail",
        command,
        code,
        message,
        target,
      });
      // A CHATHISTORY FAIL never opens a batch, so the LOADING(false)
      // event that normally chains the WHO request will never fire on
      // its own. Synthesise it here so the channel doesn't stay
      // permanently flagged needsWhoRequest=true.
      if (command !== "CHATHISTORY") return;
      const channelName = context.find((part) =>
        ircClient.isChannel(serverId, part),
      );
      if (channelName)
        ircClient.triggerEvent("CHATHISTORY_LOADING", {
          serverId,
          channelName,
          isLoading: false,
        });
    },
  );

  ircClient.on(
    "WARN",
    ({ serverId, command, code, target, context, message }) =>
      reportServerReply(store, {
        serverId,
        type: "warn",
        command,
        code,
        message,
        target,
        context,
      }),
  );

  ircClient.on(
    "NOTE",
    ({ serverId, command, code, target, context, message }) =>
      reportServerReply(store, {
        serverId,
        type: "note",
        command,
        code,
        message,
        target,
        context,
      }),
  );

  ircClient.on("RENAME", ({ serverId, oldName, newName, reason, user }) => {
    const isOld = (name: string) =>
      name.toLowerCase() === oldName.toLowerCase();
    const isNew = (name: string) =>
      name.toLowerCase() === newName.toLowerCase();
    const rows =
      store.getState().servers.find((s) => s.id === serverId)?.channels ?? [];
    const renamed = rows.find((c) => isOld(c.name));
    // A server renames a channel only for its members and never onto a channel that exists, so we follow a rename only for a channel we are in and never onto another one we are in.
    if (!renamed || renamed.leftReason) return;
    if (rows.some((c) => c.id !== renamed.id && isNew(c.name) && !c.leftReason))
      return;
    store.setState((state) => {
      const server = state.servers.find((s) => s.id === serverId);
      if (!server) return {};

      const channel = server.channels.find((c) => c.id === renamed.id);
      if (!channel) return {};

      const renameMessage: Message = {
        id: `rename-${Date.now()}`,
        content: t`Channel has been renamed from ${oldName} to ${newName} by ${user}${reason ? ` (${reason})` : ""}`,
        timestamp: new Date(),
        userId: "system",
        channelId: channel.id,
        serverId,
        type: "system",
        reactions: [],
        replyMessage: null,
        mentioned: [],
      };

      const channelKey = `${serverId}-${channel.id}`;
      const currentMessages = state.messages[channelKey] || [];
      const order = state.channelOrder[serverId];
      const selection = state.ui.perServerSelections[serverId];
      return {
        servers: state.servers.map((s) =>
          s.id === serverId
            ? {
                ...s,
                // A row we had left under the new name is the same channel on the server, so the renamed row replaces it.
                channels: s.channels
                  .filter((c) => c.id === channel.id || !isNew(c.name))
                  .map((c) =>
                    c.id === channel.id ? { ...c, name: newName } : c,
                  ),
              }
            : s,
        ),
        ...(order && {
          channelOrder: {
            ...state.channelOrder,
            [serverId]: withRenamedChannel(order, oldName, newName),
          },
        }),
        ...(selection?.selectedChannelId === channel.id && {
          ui: {
            ...state.ui,
            perServerSelections: {
              ...state.ui.perServerSelections,
              [serverId]: { ...selection, selectedChannelName: newName },
            },
          },
        }),
        // Logged mentions are matched to a mute by channel name, so they
        // take the new name along with the channel.
        mentionLog: state.mentionLog.map((m) =>
          m.serverId === serverId && m.channelId === channel.id
            ? { ...m, channelName: newName }
            : m,
        ),
        messages: {
          ...state.messages,
          [channelKey]: [...currentMessages, renameMessage],
        },
      };
    });
    ircClient.renameKnownChannel(serverId, oldName, newName);
    const { channelOrder, servers } = store.getState();
    if (channelOrder[serverId]) storage.channelOrder.save(channelOrder);
    // The channel keeps its id and everything we save for it is kept by name, so the saved state moves once the channel carries the new name.
    carrySavedChannelName(
      serverId,
      servers.find((s) => s.id === serverId)?.host ?? "",
      oldName,
      newName,
    );
  });

  ircClient.on("SETNAME", ({ serverId, user, realname, ident, host }) => {
    store.setState((state) => {
      const server = state.servers.find((s) => s.id === serverId);
      if (!server) return {};

      const isSelf = user === ircClient.getNick(serverId);

      if (isSelf) {
        // Self-SETNAME: update currentUser realname and, if we have prefix info from
        // the draft/whoami registration burst, record myIdent/myHost on the server.
        const updatedServers =
          ident && host
            ? state.servers.map((s) =>
                s.id === serverId ? { ...s, myIdent: ident, myHost: host } : s,
              )
            : state.servers;
        return {
          currentUser:
            isCurrentUserOf(
              state.currentUser,
              ircClient.getCurrentUser(serverId),
            ) && state.currentUser?.username === user
              ? { ...state.currentUser, realname }
              : state.currentUser,
          servers: updatedServers,
        };
      }

      const updatedServers = state.servers.map((s) => {
        if (s.id === serverId) {
          const updatedChannels = s.channels.map((c) => ({
            ...c,
            users: c.users.map((u) =>
              u.username === user ? { ...u, realname: realname } : u,
            ),
          }));
          return { ...s, channels: updatedChannels };
        }
        return s;
      });

      return { servers: updatedServers };
    });
  });

  ircClient.on("MONONLINE", ({ serverId, targets }) => {
    store.setState((state) => {
      const server = state.servers.find((s) => s.id === serverId);
      if (!server) return {};

      const updatedServers = state.servers.map((s) => {
        if (s.id === serverId) {
          const updatedPrivateChats = s.privateChats?.map((pm) => {
            const target = targets.find(
              (t) => t.nick.toLowerCase() === pm.username.toLowerCase(),
            );
            if (target) {
              // Correct the stored username to the server-authoritative casing
              return {
                ...pm,
                isOnline: true,
                isAway: false,
                username: target.nick,
              };
            }
            return pm;
          });
          return { ...s, privateChats: updatedPrivateChats };
        }
        return s;
      });

      return { servers: updatedServers };
    });
  });

  ircClient.on("MONOFFLINE", ({ serverId, targets }) => {
    store.setState((state) => {
      const server = state.servers.find((s) => s.id === serverId);
      if (!server) return {};

      const updatedServers = state.servers.map((s) => {
        if (s.id === serverId) {
          const updatedPrivateChats = s.privateChats?.map((pm) => {
            const isOffline = targets.some(
              (t) => t.toLowerCase() === pm.username.toLowerCase(),
            );
            if (isOffline) {
              return { ...pm, isOnline: false, isAway: false };
            }
            return pm;
          });
          return { ...s, privateChats: updatedPrivateChats };
        }
        return s;
      });

      return { servers: updatedServers };
    });
  });

  // away-notify extension
  ircClient.on("AWAY", ({ serverId, username, awayMessage }) => {
    store.setState((state) => {
      const server = state.servers.find((s) => s.id === serverId);
      if (!server) return {};

      const updatedServers = state.servers.map((s) => {
        if (s.id === serverId) {
          const updatedPrivateChats = s.privateChats?.map((pm) => {
            if (pm.username.toLowerCase() === username.toLowerCase()) {
              return {
                ...pm,
                isAway: awayMessage !== undefined && awayMessage !== null,
                awayMessage: awayMessage || undefined,
                isOnline: true, // They're still online, just away
              };
            }
            return pm;
          });
          return { ...s, privateChats: updatedPrivateChats };
        }
        return s;
      });

      return { servers: updatedServers };
    });
  });

  ircClient.on("RPL_AWAY", ({ serverId, nick, awayMessage }) => {
    store.setState((state) => {
      const updatedServers = state.servers.map((s) => {
        if (s.id === serverId) {
          const updatedPrivateChats = s.privateChats?.map((pm) => {
            if (pm.username.toLowerCase() === nick.toLowerCase()) {
              return {
                ...pm,
                awayMessage: awayMessage || undefined,
                isAway: true,
              };
            }
            return pm;
          });
          // WHO flags tell us only that a member is away, so we take the text from this reply for the member lists too.
          return setUserAway(
            { ...s, privateChats: updatedPrivateChats },
            nick,
            true,
            awayMessage || undefined,
            ircClient.getNick(serverId),
          );
        }
        return s;
      });

      return { servers: updatedServers };
    });
  });

  ircClient.on("AWAY", ({ serverId, username, awayMessage }) => {
    store.setState((state) => {
      const updatedServers = state.servers.map((s) => {
        if (s.id === serverId) {
          return setUserAway(
            s,
            username,
            !!awayMessage,
            awayMessage || undefined,
            ircClient.getNick(serverId),
          );
        }
        return s;
      });

      let updatedCurrentUser = state.currentUser;
      if (
        isCurrentUserOf(
          state.currentUser,
          ircClient.getCurrentUser(serverId),
        ) &&
        state.currentUser?.username === username
      ) {
        const newIsAway = !!awayMessage;
        const newAwayMessage = awayMessage || undefined;

        if (
          state.currentUser.isAway !== newIsAway ||
          state.currentUser.awayMessage !== newAwayMessage
        ) {
          updatedCurrentUser = {
            ...state.currentUser,
            isAway: newIsAway,
            awayMessage: newAwayMessage,
          };
        }
      }

      if (
        updatedServers === state.servers &&
        updatedCurrentUser === state.currentUser
      ) {
        return {};
      }

      return { servers: updatedServers, currentUser: updatedCurrentUser };
    });
  });

  ircClient.on("CHGHOST", ({ serverId, username, newUser, newHost }) => {
    store.setState((state) => {
      const isSelf = username === ircClient.getNick(serverId);

      const updatedServers = state.servers.map((s) => {
        if (s.id === serverId) {
          const updatedChannels = s.channels.map((channel) => {
            const updatedUsers = channel.users.map((user) => {
              if (user.username === username && user.hostname !== newHost) {
                return {
                  ...user,
                  hostname: newHost,
                };
              }
              return user;
            });

            if (updatedUsers === channel.users) {
              return channel;
            }

            return { ...channel, users: updatedUsers };
          });

          const updatedServerUsers = s.users.map((user) => {
            if (user.username === username && user.hostname !== newHost) {
              return {
                ...user,
                hostname: newHost,
              };
            }
            return user;
          });

          const selfChanged =
            isSelf && (s.myIdent !== newUser || s.myHost !== newHost);

          if (
            updatedChannels === s.channels &&
            updatedServerUsers === s.users &&
            !selfChanged
          ) {
            return s;
          }

          return {
            ...s,
            channels: updatedChannels,
            users: updatedServerUsers,
            ...(selfChanged ? { myIdent: newUser, myHost: newHost } : {}),
          };
        }
        return s;
      });

      let updatedCurrentUser = state.currentUser;
      if (
        isCurrentUserOf(
          state.currentUser,
          ircClient.getCurrentUser(serverId),
        ) &&
        state.currentUser?.username === username &&
        state.currentUser.hostname !== newHost
      ) {
        updatedCurrentUser = {
          ...state.currentUser,
          hostname: newHost,
        };
      }

      if (
        updatedServers === state.servers &&
        updatedCurrentUser === state.currentUser
      ) {
        return {};
      }

      return { servers: updatedServers, currentUser: updatedCurrentUser };
    });
  });

  // Handle 306 numeric - we are now marked as away
  ircClient.on("RPL_NOWAWAY", ({ serverId, message }) => {
    store.setState((state) => {
      const updatedServers = state.servers.map((s) => {
        if (s.id === serverId) {
          return setUserAway(
            { ...s, isAway: true, awayMessage: message },
            ircClient.getNick(serverId),
            true,
            message,
            ircClient.getNick(serverId),
          );
        }
        return s;
      });

      let updatedCurrentUser = state.currentUser;
      if (
        isCurrentUserOf(
          state.currentUser,
          ircClient.getCurrentUser(serverId),
        ) &&
        state.currentUser
      ) {
        updatedCurrentUser = {
          ...state.currentUser,
          isAway: true,
          awayMessage: message,
        };
      }

      return { servers: updatedServers, currentUser: updatedCurrentUser };
    });
  });

  // Handle 305 numeric - we are no longer marked as away
  ircClient.on("RPL_UNAWAY", ({ serverId, message }) => {
    releaseAutoAway(serverId);
    store.setState((state) => {
      const updatedServers = state.servers.map((s) => {
        if (s.id === serverId) {
          return setUserAway(
            { ...s, isAway: false, awayMessage: undefined },
            ircClient.getNick(serverId),
            false,
            undefined,
            ircClient.getNick(serverId),
          );
        }
        return s;
      });

      let updatedCurrentUser = state.currentUser;
      if (
        isCurrentUserOf(
          state.currentUser,
          ircClient.getCurrentUser(serverId),
        ) &&
        state.currentUser
      ) {
        updatedCurrentUser = {
          ...state.currentUser,
          isAway: false,
          awayMessage: undefined,
        };
      }

      return { servers: updatedServers, currentUser: updatedCurrentUser };
    });
  });
}
