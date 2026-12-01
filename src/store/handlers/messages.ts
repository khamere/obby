import { plural, t } from "@lingui/core/macro";
import { v4 as uuidv4 } from "uuid";
import type { StoreApi } from "zustand";
import { canCarryPassword } from "../../hooks/useMessageHistory";
import {
  applyBridgeRules,
  getCompiledBridgeRules,
  isBridgedNameIgnored,
  type LastRelayed,
} from "../../lib/bridgeRules";
import {
  E2EE_UNDECRYPTABLE_TAG,
  E2EE_UNPROTECTED_TAG,
} from "../../lib/e2ee/messageFlags";
import { e2eeSessionKey, expectsProtection } from "../../lib/e2ee/session";
import {
  isCredentialLine,
  isLocalReplay,
  isServicesNick,
} from "../../lib/history/historyLines";
import { isUserIgnored } from "../../lib/ignoreUtils";
import { readUnsent } from "../../lib/irc/unsentLines";
import ircClient from "../../lib/ircClient";
import { splitStatusTarget } from "../../lib/ircUtils";
import { isSilenced } from "../../lib/mutes";
import { upstreamHostForServer } from "../../lib/networkHost";
import {
  playNotificationSound,
  shouldPlayNotificationSound,
} from "../../lib/notificationSounds";
import { checkForMention, extractMentions } from "../../lib/notifications";
import { privateChatForOwnMessage } from "../../lib/ownPrivateMessage";
import type { Channel, Message, PrivateChat, Server, User } from "../../types";
import {
  compareMessageOrder,
  generateDeterministicId,
  getViewedSelection,
  hasLabel,
  isHistoryEvent,
  redactedMessage,
  resolveReplyMessage,
  serverSupportsMetadata,
  updateMessageByMsgid,
  waitingRowFor,
  withoutReaction,
  withReaction,
} from "../helpers";
import {
  type AppState,
  hasSeenMsgId,
  rememberMsgId,
  rememberMsgIds,
} from "../index";
import * as storage from "../localStorage";
import { bufferChathistoryMessage, bufferHistoryEdit } from "./batches";
import { notifyChatMessage } from "./chatNotifications";
import { handleInboundObby } from "./e2ee";
import { confirmEncryptedEcho } from "./e2eeConversation";
import { handleInboundOtr } from "./otr";
import { laterActivity, notePrivateMessageArrived } from "./privateChatArrival";

function isAlreadyProcessed(
  state: AppState,
  serverId: string,
  mtags: Record<string, string> | undefined,
  msgids = mtags?.msgid ? [mtags.msgid] : [],
): boolean {
  return (
    !isLocalReplay(mtags) &&
    msgids.some((id) => hasSeenMsgId(state.processedMessageIds, serverId, id))
  );
}

// A mention in the open channel of a visible window, read at its newest
// lines, has been seen as it arrived; anywhere else it waits in the jump bar.
// One from a muted channel is kept for the inbox's muted list and never waits
// anywhere.
function recordChannelMention(
  store: StoreApi<AppState>,
  message: Message,
  channelName: string,
  isActiveChannel: boolean,
): void {
  const isMuted = isSilenced(message.serverId, message.channelId, true);
  const isInView =
    isActiveChannel &&
    !store.getState().ui.isChatAwayFromPresent &&
    document.visibilityState === "visible";
  store.getState().recordMention({
    messageId: message.id,
    msgid: message.msgid,
    serverId: message.serverId,
    channelId: message.channelId,
    channelName,
    sender: message.userId,
    content: message.content,
    timestamp: new Date(message.timestamp).toISOString(),
    seen: isMuted || isInView,
  });
}

// A live message from a nick proves they're connected, even on servers
// where MONITOR never answers.

// The last person each bridge bot relayed for, per server and channel, so the
// nameless next part of a split post can follow them.
const lastRelayed = new Map<string, LastRelayed>();

export function markPrivateChatPeerOnline(
  store: StoreApi<AppState>,
  serverId: string,
  nick: string,
): void {
  const lower = nick.toLowerCase();
  const server = store.getState().servers.find((s) => s.id === serverId);
  const chat = server?.privateChats?.find(
    (pc) => pc.username.toLowerCase() === lower,
  );
  if (!chat || chat.isOnline === true) return;
  store.setState((state) => ({
    servers: state.servers.map((s) =>
      s.id === serverId
        ? {
            ...s,
            privateChats: s.privateChats?.map((pc) =>
              pc.username.toLowerCase() === lower
                ? { ...pc, isOnline: true }
                : pc,
            ),
          }
        : s,
    ),
  }));
}

// Our line from another session of the account lists its chat as the peer's
// reply would, and a chat the user closed keeps the line without coming back.
// A line to a service or one that can carry a password gets neither, as when
// we send it here.
function ownEchoChat(
  server: Server,
  target: string,
  body: string,
  replayed: boolean,
): Pick<PrivateChat, "id"> | undefined {
  const chat = server.privateChats?.find(
    (pc) => pc.username.toLowerCase() === target.toLowerCase(),
  );
  if (
    chat ||
    replayed ||
    isServicesNick(target) ||
    body
      .split("\n")
      .some(
        (line) =>
          isCredentialLine(line) || canCarryPassword(`/msg ${target} ${line}`),
      )
  )
    return chat;
  if (storage.closedChats.closedAt(server.id, target)) {
    const id = generateDeterministicId(server.id, target);
    // A chat whose peer changed nick keeps the id its first nick gave, and this line is not for that peer.
    return server.privateChats?.some((pc) => pc.id === id) ? undefined : { id };
  }
  return privateChatForOwnMessage(server.id, target);
}

// A CTCP request (VERSION, PING, TIME): not a conversation, just a question
// a bot or another client asks. ACTION is a normal message.
function ctcpRequest(message: string): { name: string; arg: string } | null {
  if (!message.startsWith("\u0001")) return null;
  const body = message.split("\u0001").join("");
  const [name, ...rest] = body.split(" ");
  if (!name || name.toUpperCase() === "ACTION") return null;
  return { name: name.toUpperCase(), arg: rest.join(" ") };
}

// Our replies share the network's send queue with what the user types, so we
// take only a few requests per server and drop a flood of them unanswered.
const CTCP_REPLIES_PER_WINDOW = 3;
const CTCP_WINDOW_MS = 10_000;
const ctcpTakenAt = new Map<string, number[]>();

function takeCtcpRequest(serverId: string, now: number): boolean {
  const recent = (ctcpTakenAt.get(serverId) ?? []).filter(
    (at) => now - at < CTCP_WINDOW_MS,
  );
  if (recent.length >= CTCP_REPLIES_PER_WINDOW) return false;
  ctcpTakenAt.set(serverId, [...recent, now]);
  return true;
}

function answerCtcp(
  serverId: string,
  sender: string,
  request: { name: string; arg: string },
): void {
  const reply = (body: string) =>
    ircClient.sendRaw(serverId, `NOTICE ${sender} :\u0001${body}\u0001`);
  if (request.name === "VERSION") reply(`VERSION Obby v${ircClient.version}`);
  else if (request.name === "PING") reply(`PING ${request.arg.slice(0, 32)}`);
  else if (request.name === "TIME") reply(`TIME ${new Date().toUTCString()}`);
}

// A chat that shows the past keeps its newest rows aside, and a line sent before the user went there is among them.
function hasPendingRow(state: AppState, key: string, label: string): boolean {
  return [
    ...(state.messages[key] ?? []),
    ...(state.historyWindows[key]?.present ?? []),
  ].some((m) => hasLabel(m, label));
}

// Our line can come back without its label after the connection changed, so we settle the oldest of our rows that waits for that text.
function waitingLabelFor(
  state: AppState,
  key: string,
  text: string,
  time: Date | string | number,
): string | undefined {
  return waitingRowFor(
    [
      ...(state.messages[key] ?? []),
      ...(state.historyWindows[key]?.present ?? []),
    ],
    text,
    new Date(time).getTime(),
  )?.pendingLabel;
}

function notDeliveredRow(
  serverId: string,
  bufferId: string,
  content: string,
): Message {
  return {
    id: uuidv4(),
    type: "error",
    content,
    timestamp: new Date(),
    userId: "system",
    channelId: bufferId,
    serverId,
    reactions: [],
    replyMessage: null,
    mentioned: [],
  };
}

export function registerMessageHandlers(store: StoreApi<AppState>): void {
  const refusedRuns = new Map<string, number>();
  // A refused send: the pending line it belongs to turns failed with the
  // server's reason under it; without a pending line (no labeled-response)
  // the reason is posted into the chat on its own, as long as we did just
  // send a message there. A moderated channel refuses our typing notices
  // with the same numeric, and those are nobody's business.
  ircClient.on("SEND_REFUSED", ({ serverId, target, reason, label }) => {
    const server = store.getState().servers.find((s) => s.id === serverId);
    if (!server) return;
    const lower = splitStatusTarget(
      target,
      ircClient.statusmsg(serverId),
      ircClient.chantypes(serverId),
    ).target.toLowerCase();
    const bufferId =
      server.channels.find((c) => c.name.toLowerCase() === lower)?.id ??
      server.privateChats?.find((p) => p.username.toLowerCase() === lower)?.id;
    if (!bufferId) return;
    const actions = store.getState();
    if (label) {
      if (hasPendingRow(actions, `${serverId}-${bufferId}`, label)) {
        actions.failPendingMessage(serverId, bufferId, label, reason);
        ircClient.takeRecentSend(serverId, target);
        return;
      }
    }
    // While messages wait, the newest pending line may not have left yet, so a refusal without a label is not about it.
    if (
      !ircClient.hasWaitingLines(serverId) &&
      actions.failLatestPendingMessage(serverId, bufferId, reason)
    ) {
      ircClient.takeRecentSend(serverId, target);
      return;
    }
    if (!ircClient.takeRecentSend(serverId, target)) return;
    const content = t`Not delivered: ${reason}`;
    // A server refuses every line of a long send with the same words, and one
    // row says it for that send. A later send gets a row of its own. Pending
    // lines sort below every row, so we look above them.
    const key = `${serverId}-${bufferId}`;
    const run = ircClient.sendRun(serverId, target);
    const last = [...(actions.messages[key] ?? [])]
      .reverse()
      .find((m) => m.status !== "pending");
    if (
      run !== undefined &&
      refusedRuns.get(key) === run &&
      last?.type === "error" &&
      last.content === content
    )
      return;
    if (run !== undefined) refusedRuns.set(key, run);
    actions.addMessage(notDeliveredRow(serverId, bufferId, content));
  });

  ircClient.on("SEND_FAILED", ({ serverId, label, reason }) => {
    const server = store.getState().servers.find((s) => s.id === serverId);
    if (!server) return;
    const actions = store.getState();
    const buffer = [...server.channels, ...(server.privateChats ?? [])].find(
      (b) => hasPendingRow(actions, `${serverId}-${b.id}`, label),
    );
    if (buffer) actions.failPendingMessage(serverId, buffer.id, label, reason);
  });

  // Lines dropped before they left: a pending line turns failed, and the rest
  // are counted per chat, since their text was never drawn.
  ircClient.on("linesNotSent", ({ serverId, lines }) => {
    const server = store.getState().servers.find((s) => s.id === serverId);
    if (!server) return;
    const bufferOf = (name?: string) => {
      const lower = name?.toLowerCase();
      return (
        server.channels.find((c) => c.name.toLowerCase() === lower)?.id ??
        server.privateChats?.find((p) => p.username.toLowerCase() === lower)?.id
      );
    };
    const lost = new Map<string, number>();
    for (const { target, context, label } of readUnsent(lines)) {
      // A whisper is shown in its channel, so its channel comes before a chat open with that nick.
      const bufferId = bufferOf(context) ?? bufferOf(target);
      if (!bufferId) continue;
      const actions = store.getState();
      if (label && hasPendingRow(actions, `${serverId}-${bufferId}`, label))
        actions.failPendingMessage(serverId, bufferId, label);
      else lost.set(bufferId, (lost.get(bufferId) ?? 0) + 1);
    }
    for (const [bufferId, totalLines] of lost) {
      const reason = plural(totalLines, { one: "# line", other: "# lines" });
      store
        .getState()
        .addMessage(
          notDeliveredRow(serverId, bufferId, t`Not delivered: ${reason}`),
        );
    }
  });

  ircClient.on("CHANMSG", (response) => {
    const { mtags, channelName, message, timestamp } = response;

    // A CTCP request to a whole channel is a question for every client in it,
    // not a line anyone wrote, so we neither show nor answer it.
    if (ctcpRequest(message)) return;

    // Check for duplicate messages based on msgid
    if (
      !isHistoryEvent(store.getState(), response.serverId, mtags) &&
      mtags?.msgid
    ) {
      const currentState = store.getState();
      if (isAlreadyProcessed(currentState, response.serverId, mtags)) {
        return;
      }

      // Skip if this message is already part of a combined multiline message
      const server = currentState.servers.find(
        (s) => s.id === response.serverId,
      );
      const ch = server?.channels.find(
        (c) => c.name.toLowerCase() === channelName.toLowerCase(),
      );
      if (ch) {
        const channelKey = `${response.serverId}-${ch.id}`;
        const existing = currentState.messages[channelKey] || [];
        if (
          existing.some((m) => m.multilineMessageIds?.includes(mtags.msgid))
        ) {
          return;
        }
      }
    }

    // A shoutbox bridge speaks for someone else: file the line under that
    // person, so colour, grouping, mentions and search all see them.
    const globalSettings = store.getState().globalSettings;
    const relayKey = `${response.serverId}\u0000${channelName.toLowerCase()}\u0000${response.sender.replace(/^[~&@%+!]+/, "").toLowerCase()}`;
    const lineTime = new Date(timestamp).getTime();
    const bridged = globalSettings.bridgedUsers
      ? applyBridgeRules(
          getCompiledBridgeRules(),
          upstreamHostForServer(store.getState(), response.serverId),
          channelName,
          response.sender,
          message,
          { previous: lastRelayed.get(relayKey), time: lineTime },
        )
      : null;
    if (bridged?.kind === "bot") {
      lastRelayed.set(relayKey, {
        nick: bridged.nick,
        via: bridged.via,
        time: lineTime,
        filled: bridged.filled === true,
      });
    }
    const shownSender =
      bridged?.kind === "bot" ? bridged.nick : response.sender;
    const shownText = bridged?.kind === "bot" ? bridged.text : message;

    // Ignoring the bridge silences everything it relays; ignoring the
    // person silences only them.
    const ignored = (nick: string) =>
      isUserIgnored(nick, undefined, undefined, globalSettings.ignoreList);
    if (
      ignored(response.sender) ||
      (bridged?.kind === "bot" &&
        isBridgedNameIgnored(bridged.nick, globalSettings.ignoreList))
    ) {
      return;
    }

    // Find the server and channel
    const server = store
      .getState()
      .servers.find((s) => s.id === response.serverId);

    if (server) {
      const channel = server.channels.find(
        (c) => c.name.toLowerCase() === channelName.toLowerCase(),
      );
      if (channel) {
        const channelKey = `${server.id}-${channel.id}`;
        const replyMessage = resolveReplyMessage(
          mtags,
          server.id,
          channel.id,
          store.getState().messages[channelKey] || [],
        );

        // Check for mentions and get current state
        const currentState = store.getState();
        const currentServerUser = ircClient.getCurrentUser(response.serverId);
        // Don't trigger mentions for our own messages
        const isOwnMessage =
          response.sender.toLowerCase() ===
          currentServerUser?.username?.toLowerCase();
        // Lazy-fetch the sender's metadata the first time they speak in
        // this session. metadataList() is idempotent + cached so the
        // cost is one METADATA LIST per unique speaker.
        if (
          !isOwnMessage &&
          response.sender &&
          !isHistoryEvent(currentState, response.serverId, mtags)
        ) {
          store.getState().metadataList(response.serverId, response.sender);
        }
        // Our own words relayed from the site's shoutbox are not a ping either.
        const isOwnWords =
          isOwnMessage ||
          shownSender.toLowerCase() ===
            currentServerUser?.username?.toLowerCase();
        const isReplyToMe =
          !isOwnWords &&
          !!replyMessage &&
          replyMessage.userId.toLowerCase() ===
            currentServerUser?.username?.toLowerCase();
        const hasMention =
          isReplyToMe ||
          (!isOwnWords &&
            checkForMention(
              shownText,
              currentServerUser,
              currentState.globalSettings,
            ));
        const mentions = !isOwnWords
          ? extractMentions(
              shownText,
              currentServerUser,
              currentState.globalSettings,
            )
          : [];

        // The bot mode belongs to the bridge, not to the person it relays.
        const { bot: _bridgeBot, ...tagsWithoutBot } = mtags ?? {};
        const bridgedFields: Partial<Message> =
          bridged?.kind === "bot"
            ? {
                bridgedVia: bridged.via,
                bridgedOriginal: message,
                tags: mtags ? tagsWithoutBot : undefined,
              }
            : bridged?.kind === "nick"
              ? { bridgedVia: bridged.via, displayNick: bridged.displayNick }
              : {};

        const newMessage: Message = {
          id: uuidv4(),
          msgid: mtags?.msgid,
          content: shownText,
          timestamp,
          userId: shownSender,
          channelId: channel.id,
          serverId: server.id,
          type: "message" as const,
          reactions: [],
          replyMessage: replyMessage,
          mentioned: mentions,
          tags: mtags,
          ...(response.statusPrefix && { statusPrefix: response.statusPrefix }),
          ...bridgedFields,
        };

        // labeled-response: if this is the echo of a message we just
        // sent, the server MUST repeat the same label tag back.  Find
        // the local pending placeholder by label and update it in
        // place with the server's authoritative msgid + content.
        const pendingLabel =
          mtags?.label ??
          (isOwnMessage &&
          !isHistoryEvent(currentState, response.serverId, mtags)
            ? waitingLabelFor(currentState, channelKey, message, timestamp)
            : undefined);
        if (pendingLabel && isOwnMessage) {
          const matched = store
            .getState()
            .confirmPendingMessage(server.id, channel.id, pendingLabel, {
              msgid: mtags?.msgid,
              content: message,
              userId: response.sender,
              timestamp,
              tags: mtags,
            });
          if (matched) {
            // Track the msgid so subsequent duplicate-echo guards work.
            const msgid = mtags?.msgid;
            if (msgid) {
              store.setState((state) => ({
                processedMessageIds: rememberMsgId(
                  state.processedMessageIds,
                  server.id,
                  msgid,
                ),
              }));
            }
            return;
          }
        }

        // Update channel unread count and mention flag if not the active channel
        const isActiveChannel =
          getViewedSelection(currentState).selectedChannelId === channel.id &&
          currentState.ui.selectedServerId === server.id;

        // Don't count unread/mentions for historical messages (batch tag indicates chathistory playback)
        const isHistoricalMessage = isHistoryEvent(
          store.getState(),
          response.serverId,
          mtags,
        );

        if (isHistoricalMessage && mtags?.batch) {
          bufferChathistoryMessage(response.serverId, mtags.batch, newMessage);
          return;
        }

        if (!isOwnWords && !isHistoricalMessage && hasMention)
          notifyChatMessage(
            store,
            {
              serverId: server.id,
              target: channelName,
              sender: shownSender,
              text: shownText,
              isPrivate: false,
              time: new Date(timestamp).getTime(),
              msgid: mtags?.msgid,
            },
            isActiveChannel,
          );

        // If message has bot tag, mark user as bot (skip for historical — live messages will set this)
        if (!isHistoricalMessage && mtags?.bot !== undefined) {
          store.setState((state) => {
            let hasChanges = false;
            const updatedServers = state.servers.map((s) => {
              if (s.id === server.id) {
                const updatedChannels = s.channels.map((channel) => {
                  const updatedUsers = channel.users.map((user) => {
                    if (user.username === response.sender && !user.isBot) {
                      hasChanges = true;
                      return {
                        ...user,
                        isBot: true,
                        metadata: {
                          ...user.metadata,
                          bot: { value: "true", visibility: "public" },
                        },
                      };
                    }
                    return user;
                  });
                  if (updatedUsers !== channel.users) {
                    return { ...channel, users: updatedUsers };
                  }
                  return channel;
                });
                if (updatedChannels !== s.channels) {
                  return { ...s, channels: updatedChannels };
                }
              }
              return s;
            });
            return hasChanges ? { servers: updatedServers } : {};
          });
        }

        // Combine message addition, message ID tracking, and typing user removal into single state update
        store.setState((state) => {
          const channelKey = `${newMessage.serverId}-${newMessage.channelId}`;
          const currentMessages = state.messages[channelKey] || [];

          // We match by id only, so a pasted run of identical lines keeps
          // every row on a server that sends no msgids.
          if (
            currentMessages.some(
              (m) =>
                m.id === newMessage.id ||
                (!!m.msgid && m.msgid === newMessage.msgid),
            )
          )
            return state;

          const updatedMessages = [...currentMessages, newMessage].sort(
            compareMessageOrder,
          );

          // Remove typing user
          const typingKey = `${server.id}-${channel.id}`;
          const currentTypingUsers = state.typingUsers[typingKey] || [];
          const updatedTypingUsers = currentTypingUsers.filter(
            (u) => u.username !== response.sender,
          );

          // Build combined state update
          const newState: Partial<AppState> = {
            messages: {
              ...state.messages,
              [channelKey]: updatedMessages,
            },
            typingUsers: {
              ...state.typingUsers,
              [typingKey]: updatedTypingUsers,
            },
          };

          // Add processed message ID if present
          if (mtags?.msgid) {
            newState.processedMessageIds = rememberMsgId(
              state.processedMessageIds,
              server.id,
              mtags.msgid,
            );
          }

          return newState;
        });

        if (hasMention && !isHistoricalMessage) {
          recordChannelMention(store, newMessage, channelName, isActiveChannel);
        }

        // Play notification sound if appropriate (but not for historical messages)
        if (!isHistoricalMessage) {
          const state = store.getState();
          const serverCurrentUser = ircClient.getCurrentUser(response.serverId);
          if (
            shouldPlayNotificationSound(
              newMessage,
              serverCurrentUser,
              state.globalSettings,
            )
          ) {
            playNotificationSound(state.globalSettings);
          }
        }
      }
    }
  });

  // Handle multiline messages
  ircClient.on("MULTILINE_MESSAGE", (response) => {
    const {
      mtags,
      channelName,
      target,
      sender,
      message,
      messageIds,
      timestamp,
    } = response;
    const replayed = isHistoryEvent(store.getState(), response.serverId, mtags);
    const addOrBuffer = (message: Message) => {
      if (replayed && mtags?.batch)
        bufferChathistoryMessage(response.serverId, mtags.batch, message);
      else store.getState().addMessage(message);
    };

    // History is deduplicated at batch end so cached pages still count as nonempty.
    const currentState = store.getState();
    if (messageIds && messageIds.length > 0) {
      const hasDuplicate = isAlreadyProcessed(
        currentState,
        response.serverId,
        mtags,
        messageIds,
      );
      if (hasDuplicate) {
        return;
      }
    } else if (
      mtags?.msgid &&
      isAlreadyProcessed(currentState, response.serverId, mtags)
    ) {
      return;
    }

    // Check if sender is ignored
    const globalSettings = store.getState().globalSettings;
    if (
      isUserIgnored(sender, undefined, undefined, globalSettings.ignoreList)
    ) {
      // User is ignored, skip processing this message
      return;
    }

    // Find the server and channel
    const server = store
      .getState()
      .servers.find((s) => s.id === response.serverId);

    if (server) {
      const channel = channelName
        ? server.channels.find(
            (c) => c.name.toLowerCase() === channelName.toLowerCase(),
          )
        : null;

      if (channel) {
        const channelKey = `${server.id}-${channel.id}`;
        const replyMessage = resolveReplyMessage(
          mtags,
          server.id,
          channel.id,
          store.getState().messages[channelKey] || [],
        );

        const multilineCurrentState = store.getState();
        const multilineCurrentUser = ircClient.getCurrentUser(
          response.serverId,
        );
        const isOwnMessage =
          sender.toLowerCase() ===
          multilineCurrentUser?.username?.toLowerCase();
        const isReplyToMe =
          !isOwnMessage &&
          !!replyMessage &&
          replyMessage.userId.toLowerCase() ===
            multilineCurrentUser?.username?.toLowerCase();
        const hasMention =
          isReplyToMe ||
          (!isOwnMessage &&
            checkForMention(
              message,
              multilineCurrentUser,
              multilineCurrentState.globalSettings,
            ));
        const mentions = !isOwnMessage
          ? extractMentions(
              message,
              multilineCurrentUser,
              multilineCurrentState.globalSettings,
            )
          : [];

        const newMessage = {
          id: uuidv4(),
          msgid: mtags?.msgid,
          multilineMessageIds: messageIds,
          content: message,
          timestamp,
          userId: sender,
          channelId: channel.id,
          serverId: server.id,
          type: "message" as const,
          reactions: [],
          replyMessage: replyMessage,
          mentioned: mentions,
          tags: mtags,
          ...(response.statusPrefix && { statusPrefix: response.statusPrefix }),
        };

        if (!replayed && mtags?.bot !== undefined) {
          store.setState((state) => {
            const updatedServers = state.servers.map((s) => {
              if (s.id === server.id) {
                const updatedChannels = s.channels.map((channel) => {
                  const updatedUsers = channel.users.map((user) => {
                    if (user.username === sender) {
                      return {
                        ...user,
                        isBot: true,
                      };
                    }
                    return user;
                  });
                  return { ...channel, users: updatedUsers };
                });
                return { ...s, channels: updatedChannels };
              }
              return s;
            });
            return { servers: updatedServers };
          });
        }

        if (
          isHistoryEvent(store.getState(), response.serverId, mtags) &&
          mtags?.batch
        ) {
          bufferChathistoryMessage(response.serverId, mtags.batch, newMessage);
          return;
        }

        // Mark these message IDs as processed to prevent duplicates
        const idsToTrack =
          messageIds && messageIds.length > 0
            ? messageIds
            : mtags?.msgid
              ? [mtags.msgid]
              : [];
        if (idsToTrack.length > 0) {
          store.setState((state) => ({
            processedMessageIds: rememberMsgIds(
              state.processedMessageIds,
              server.id,
              idsToTrack,
            ),
          }));
        }

        addOrBuffer(newMessage);
        if (replayed) return;
        const isActiveChannel =
          getViewedSelection(multilineCurrentState).selectedChannelId ===
            channel.id &&
          multilineCurrentState.ui.selectedServerId === server.id;

        if (!isOwnMessage && hasMention)
          notifyChatMessage(
            store,
            {
              serverId: server.id,
              target: channel.name,
              sender,
              text: message,
              isPrivate: false,
              time: new Date(timestamp).getTime(),
              msgid: newMessage.msgid,
            },
            isActiveChannel,
          );
        if (hasMention)
          recordChannelMention(
            store,
            newMessage,
            channel.name,
            isActiveChannel,
          );

        const soundState = store.getState();
        if (
          shouldPlayNotificationSound(
            newMessage,
            multilineCurrentUser,
            soundState.globalSettings,
          )
        ) {
          playNotificationSound(soundState.globalSettings);
        }

        // Remove any typing users from the state
        store.setState((state) => {
          const key = `${server.id}-${channel.id}`;
          const currentUsers = state.typingUsers[key] || [];
          return {
            typingUsers: {
              ...state.typingUsers,
              [key]: currentUsers.filter((u) => u.username !== sender),
            },
          };
        });
      } else if (!channelName) {
        const currentUser = ircClient.getCurrentUser(response.serverId);

        if (currentUser?.username.toLowerCase() === sender.toLowerCase()) {
          // Own message echo — store under DM keyed by `target`, same as USERMSG echo handler.
          if (!target) return;
          const privateChat = ownEchoChat(server, target, message, replayed);
          if (privateChat) {
            // labeled-response: confirm the pending placeholder when
            // a matching label tag is on the BATCH-wrapped echo.
            if (mtags?.label) {
              const matched = store
                .getState()
                .confirmPendingMessage(server.id, privateChat.id, mtags.label, {
                  msgid: mtags.msgid,
                  multilineMessageIds: messageIds,
                  content: message,
                  userId: sender,
                  timestamp,
                  tags: mtags,
                });
              if (matched) {
                const idsToTrack =
                  messageIds?.length > 0
                    ? messageIds
                    : mtags?.msgid
                      ? [mtags.msgid]
                      : [];
                if (idsToTrack.length > 0) {
                  store.setState((state) => ({
                    processedMessageIds: rememberMsgIds(
                      state.processedMessageIds,
                      server.id,
                      idsToTrack,
                    ),
                  }));
                }
                return;
              }
            }
            const privateChatKey = `${server.id}-${privateChat.id}`;
            const newMessage = {
              id: uuidv4(),
              msgid: mtags?.msgid,
              multilineMessageIds: messageIds,
              content: message,
              timestamp,
              userId: sender,
              channelId: privateChat.id,
              serverId: server.id,
              type: "message" as const,
              reactions: [],
              replyMessage: resolveReplyMessage(
                mtags,
                server.id,
                privateChat.id,
                store.getState().messages[privateChatKey] || [],
              ),
              mentioned: [],
              tags: mtags,
            };
            const idsToTrack =
              messageIds?.length > 0
                ? messageIds
                : mtags?.msgid
                  ? [mtags.msgid]
                  : [];
            if (
              isHistoryEvent(store.getState(), response.serverId, mtags) &&
              mtags?.batch
            ) {
              bufferChathistoryMessage(
                response.serverId,
                mtags.batch,
                newMessage,
              );
              return;
            }
            if (idsToTrack.length > 0) {
              store.setState((state) => ({
                processedMessageIds: rememberMsgIds(
                  state.processedMessageIds,
                  server.id,
                  idsToTrack,
                ),
              }));
            }
            addOrBuffer(newMessage);
          }
          return;
        }

        // Incoming DM from another user
        const findChat = () =>
          store
            .getState()
            .servers.find((s) => s.id === server.id)
            ?.privateChats?.find(
              (chat) => chat.username.toLowerCase() === sender.toLowerCase(),
            );
        if (!findChat()) store.getState().openPrivateChat(server.id, sender);
        const privateChat = findChat();
        if (!privateChat) return;
        if (mtags?.batch === undefined)
          markPrivateChatPeerOnline(store, server.id, sender);
        const unprotectedUnderLock =
          !replayed &&
          expectsProtection(
            store.getState().e2eeSessions[e2eeSessionKey(server.id, sender)],
          );

        const privateChatKey = `${server.id}-${privateChat.id}`;
        const newMessage = {
          id: uuidv4(),
          msgid: mtags?.msgid,
          multilineMessageIds: messageIds,
          content: message,
          timestamp,
          userId: sender,
          channelId: privateChat.id,
          serverId: server.id,
          type: "message" as const,
          reactions: [],
          replyMessage: resolveReplyMessage(
            mtags,
            server.id,
            privateChat.id,
            store.getState().messages[privateChatKey] || [],
          ),
          mentioned: [],
          tags: unprotectedUnderLock
            ? { ...(mtags ?? {}), [E2EE_UNPROTECTED_TAG]: "1" }
            : mtags,
        };

        const idsToTrack =
          messageIds?.length > 0
            ? messageIds
            : mtags?.msgid
              ? [mtags.msgid]
              : [];
        if (
          isHistoryEvent(store.getState(), response.serverId, mtags) &&
          mtags?.batch
        ) {
          bufferChathistoryMessage(response.serverId, mtags.batch, newMessage);
          return;
        }
        if (idsToTrack.length > 0) {
          store.setState((state) => ({
            processedMessageIds: rememberMsgIds(
              state.processedMessageIds,
              server.id,
              idsToTrack,
            ),
          }));
        }

        addOrBuffer(newMessage);
        notePrivateMessageArrived(store, {
          serverId: response.serverId,
          privateChatId: privateChat.id,
          sender,
          message: newMessage,
          body: message,
          isHistorical: replayed,
        });
      }
    }
  });

  // Handle private messages (USERMSG)
  ircClient.on("USERMSG", (response) => {
    const { mtags, sender, target, message, timestamp } = response;
    const replayed = isHistoryEvent(store.getState(), response.serverId, mtags);
    const addOrBuffer = (newMessage: Message) => {
      if (replayed && mtags?.batch)
        bufferChathistoryMessage(response.serverId, mtags.batch, newMessage);
      else store.getState().addMessage(newMessage);
    };

    // History is deduplicated at batch end so cached pages still count as nonempty.
    if (!replayed && mtags?.msgid) {
      const currentState = store.getState();
      if (isAlreadyProcessed(currentState, response.serverId, mtags)) {
        return;
      }
    }

    // Find the server
    const server = store
      .getState()
      .servers.find((s) => s.id === response.serverId);

    // A CTCP request to us is answered and noted in Server Notices; it would
    // otherwise open a private chat showing "VERSION" from a bot every time
    // the network checks clients.
    const ctcp = ctcpRequest(message);
    if (ctcp) {
      if (replayed || !server) return;
      // We answer only a request addressed to our nick alone, so neither our
      // own echoed request nor one sent to a channel's operators gets a reply.
      const ownNick = ircClient.getNick(server.id)?.toLowerCase();
      if (
        sender.toLowerCase() === ownNick ||
        target.toLowerCase() !== ownNick ||
        isUserIgnored(
          sender,
          undefined,
          undefined,
          store.getState().globalSettings.ignoreList,
        ) ||
        !takeCtcpRequest(server.id, Date.now())
      )
        return;
      answerCtcp(server.id, sender, ctcp);
      store.getState().addMessage({
        id: uuidv4(),
        type: "notice",
        content: `CTCP ${ctcp.name}${ctcp.arg ? ` ${ctcp.arg}` : ""} request from ${sender}`,
        timestamp: new Date(timestamp),
        userId: sender,
        channelId: "server-notices",
        serverId: server.id,
        reactions: [],
        replyMessage: null,
        mentioned: [],
        preformatted: true,
      });
      return;
    }

    // A plaintext PM arriving while an encrypted session is active: the row is
    // rendered but flagged. obbyircd is multi-client, so this is often just the
    // peer replying from another client that isn't encrypting, not a downgrade.
    let unprotectedUnderLock = false;
    let undecryptableReplay = false;

    if (server) {
      // Lazy-fetch sender metadata on first PM, same as CHANMSG path.
      // Skip server pseudo-sources (those have a "." in the source) and
      // our own echoes.
      const ourNick = ircClient
        .getCurrentUser(response.serverId)
        ?.username?.toLowerCase();
      if (
        !replayed &&
        sender &&
        !sender.includes(".") &&
        sender.toLowerCase() !== ourNick
      ) {
        store.getState().metadataList(response.serverId, sender);
      }

      // Both E2EE schemes ride in the PRIVMSG body; divert them before the body
      // renders as gibberish. Our own echoes and replayed history
      // are swallowed without driving a live session — replayed ciphertext can't
      // decrypt and a replayed handshake would spawn a spurious session. Obby
      // passes the msgid so the decrypted row keeps the real IRC message identity.
      const isSelfEcho = sender.toLowerCase() === ourNick;
      const skipE2EE = isSelfEcho || replayed;
      const consumedByE2EE =
        handleInboundObby(
          response.serverId,
          sender,
          mtags,
          message,
          mtags?.msgid,
          skipE2EE,
        ) || handleInboundOtr(response.serverId, sender, message, skipE2EE);
      if (consumedByE2EE) {
        // Replayed ciphertext is undecryptable, but dropping it would make the
        // history look shorter than it was, so keep a marked placeholder row.
        // Our own replayed sends count: the local plaintext echo died with the
        // page, so dropping them too would replay the thread as one-sided. Only
        // a live self-echo is dropped, since that row was already injected.
        if (replayed) {
          undecryptableReplay = true;
        } else {
          // Our own carrier comes back named: the row was rendered from the
          // plaintext at send time and only now learns its msgid.
          if (isSelfEcho && target)
            confirmEncryptedEcho(
              response.serverId,
              target,
              mtags?.label,
              mtags?.msgid,
            );
          return;
        }
      }

      // Check if this PRIVMSG is from the server itself (sender contains a ".")
      // Server messages should go to Server Notices, not create PM tabs
      if (sender.includes(".")) {
        const targetChannelId = "server-notices";
        const newMessage: Message = {
          id: uuidv4(),
          type: "notice",
          content: message,
          timestamp: timestamp,
          userId: sender,
          channelId: targetChannelId,
          serverId: server.id,
          reactions: [],
          replyMessage: null,
          mentioned: [],
          tags: mtags,
        };

        store.getState().addMessage(newMessage);
        return; // Don't process as a regular PM
      }

      // Ignore check — must happen before whisper routing so ignored whispers are dropped too
      const globalSettingsForUsermsg = store.getState().globalSettings;
      if (
        isUserIgnored(
          sender,
          undefined,
          undefined,
          globalSettingsForUsermsg.ignoreList,
        )
      ) {
        return;
      }

      // Check if this is a whisper (has channel-context tag).
      // Prefer the ratified +channel-context; fall back to +draft/channel-context.
      const channelContext =
        mtags?.["+channel-context"] ?? mtags?.["+draft/channel-context"];

      unprotectedUnderLock =
        !channelContext &&
        !replayed &&
        sender.toLowerCase() !== ourNick &&
        expectsProtection(
          store.getState().e2eeSessions[e2eeSessionKey(server.id, sender)],
        );

      if (channelContext) {
        const channel = server.channels.find(
          (c) => c.name.toLowerCase() === channelContext.toLowerCase(),
        );

        if (channel) {
          const channelKey = `${server.id}-${channel.id}`;
          const replyMessage = resolveReplyMessage(
            mtags,
            server.id,
            channel.id,
            store.getState().messages[channelKey] || [],
          );

          const newMessage = {
            id: uuidv4(),
            msgid: mtags?.msgid,
            content: message,
            timestamp,
            userId: sender,
            channelId: channel.id,
            serverId: server.id,
            type: "message" as const,
            reactions: [],
            replyMessage: replyMessage,
            mentioned: [],
            tags: mtags, // This includes the draft/channel-context tag
            whisperTarget: target, // Store the recipient for display
          };

          // Mark this message ID as processed to prevent duplicates
          if (mtags?.msgid) {
            store.setState((state) => ({
              processedMessageIds: rememberMsgId(
                state.processedMessageIds,
                server.id,
                mtags.msgid,
              ),
            }));
          }

          store.getState().addMessage(newMessage);

          // Play notification sound if appropriate (only if it's not from ourselves and not historical)
          const currentUser = ircClient.getCurrentUser(response.serverId);
          const isHistoricalMessage = isHistoryEvent(
            store.getState(),
            response.serverId,
            mtags,
          );

          if (currentUser?.username !== sender && !isHistoricalMessage) {
            const state = store.getState();
            const serverCurrentUser = ircClient.getCurrentUser(
              response.serverId,
            );
            if (
              shouldPlayNotificationSound(
                newMessage,
                serverCurrentUser,
                state.globalSettings,
              )
            ) {
              playNotificationSound(state.globalSettings);
            }
          }

          return; // Early return - don't create a private chat
        }
      }
    }

    const currentUser = ircClient.getCurrentUser(response.serverId);
    if (currentUser?.username.toLowerCase() === sender.toLowerCase()) {
      // Own message echo — store under the DM keyed by `target`, not `sender`.
      if (server && target) {
        const privateChat = ownEchoChat(server, target, message, replayed);
        if (privateChat) {
          // labeled-response: replace the pending placeholder we
          // inserted on send instead of appending a new entry.
          const pendingLabel =
            mtags?.label ??
            (replayed
              ? undefined
              : waitingLabelFor(
                  store.getState(),
                  `${server.id}-${privateChat.id}`,
                  message,
                  timestamp,
                ));
          if (pendingLabel) {
            const matched = store
              .getState()
              .confirmPendingMessage(server.id, privateChat.id, pendingLabel, {
                msgid: mtags?.msgid,
                content: message,
                userId: sender,
                timestamp,
                tags: mtags,
              });
            if (matched) {
              const msgid = mtags?.msgid;
              if (msgid) {
                store.setState((state) => ({
                  processedMessageIds: rememberMsgId(
                    state.processedMessageIds,
                    server.id,
                    msgid,
                  ),
                }));
              }
              return;
            }
          }

          const privateChatKey = `${server.id}-${privateChat.id}`;
          const newMessage = {
            id: uuidv4(),
            msgid: mtags?.msgid,
            content: message,
            timestamp,
            userId: sender,
            channelId: privateChat.id,
            serverId: server.id,
            type: "message" as const,
            reactions: [],
            replyMessage: resolveReplyMessage(
              mtags,
              server.id,
              privateChat.id,
              store.getState().messages[privateChatKey] || [],
            ),
            mentioned: [],
            tags: mtags,
          };
          addOrBuffer(newMessage);
        }
      }
      return;
    }

    if (server) {
      // Find or create private chat (IRC nicks are case-insensitive)
      let privateChat = server.privateChats?.find(
        (pc) => pc.username.toLowerCase() === sender.toLowerCase(),
      );

      if (!privateChat) {
        // Auto-create private chat when receiving a message
        store.getState().openPrivateChat(server.id, sender);
        // Get the newly created private chat
        privateChat = store
          .getState()
          .servers.find((s) => s.id === server.id)
          ?.privateChats?.find(
            (pc) => pc.username.toLowerCase() === sender.toLowerCase(),
          );
      }

      if (privateChat && mtags?.batch === undefined) {
        markPrivateChatPeerOnline(store, server.id, sender);
      }

      if (privateChat) {
        const privateChatKey = `${server.id}-${privateChat.id}`;
        const newMessage = {
          id: uuidv4(),
          msgid: mtags?.msgid,
          content: message,
          timestamp,
          userId: sender,
          channelId: privateChat.id,
          serverId: server.id,
          type: "message" as const,
          reactions: [],
          replyMessage: resolveReplyMessage(
            mtags,
            server.id,
            privateChat.id,
            store.getState().messages[privateChatKey] || [],
          ),
          mentioned: [],
          tags: unprotectedUnderLock
            ? { ...(mtags ?? {}), [E2EE_UNPROTECTED_TAG]: "1" }
            : undecryptableReplay
              ? { ...(mtags ?? {}), [E2EE_UNDECRYPTABLE_TAG]: "1" }
              : mtags,
        };

        if (!replayed && mtags?.bot !== undefined) {
          store.setState((state) => {
            const updatedServers = state.servers.map((s) => {
              if (s.id === server.id) {
                const updatedChannels = s.channels.map((channel) => {
                  const updatedUsers = channel.users.map((user) => {
                    if (user.username === sender) {
                      return {
                        ...user,
                        isBot: true, // Set bot flag from message tags
                        metadata: {
                          ...user.metadata,
                          bot: { value: "true", visibility: "public" },
                        },
                      };
                    }
                    return user;
                  });
                  return { ...channel, users: updatedUsers };
                });
                return { ...s, channels: updatedChannels };
              }
              return s;
            });
            return { servers: updatedServers };
          });
        }

        // Mark this message ID as processed to prevent duplicates
        if (mtags?.msgid) {
          store.setState((state) => ({
            processedMessageIds: rememberMsgId(
              state.processedMessageIds,
              server.id,
              mtags.msgid,
            ),
          }));
        }

        // If the stored username casing differs from the server-sent nick, correct it now.
        if (privateChat.username !== sender) {
          store.setState((state) => ({
            servers: state.servers.map((s) => {
              if (s.id !== server.id) return s;
              return {
                ...s,
                privateChats: s.privateChats?.map((pc) =>
                  pc.id === privateChat.id ? { ...pc, username: sender } : pc,
                ),
              };
            }),
          }));
        }

        addOrBuffer(newMessage);
        if (!replayed)
          store.setState((state) => {
            const key = `${server.id}-${privateChat.id}`;
            const currentUsers = state.typingUsers[key] || [];
            return {
              typingUsers: {
                ...state.typingUsers,
                [key]: currentUsers.filter((u) => u.username !== sender),
              },
            };
          });

        notePrivateMessageArrived(store, {
          serverId: response.serverId,
          privateChatId: privateChat.id,
          sender,
          message: newMessage,
          body: message,
          isHistorical: replayed,
        });
      }
    }
  });

  ircClient.on("CHANNNOTICE", (response) => {
    const { mtags, channelName, message, timestamp } = response;
    const replayed = isHistoryEvent(store.getState(), response.serverId, mtags);

    // History is deduplicated at batch end so cached pages still count as nonempty.
    if (!replayed && mtags?.msgid) {
      const currentState = store.getState();
      if (isAlreadyProcessed(currentState, response.serverId, mtags)) {
        console.log(
          `Skipping duplicate CHANNNOTICE with msgid: ${mtags.msgid}`,
        );
        return;
      }
    }

    // Check if sender is ignored
    const globalSettings = store.getState().globalSettings;
    if (
      isUserIgnored(
        response.sender,
        undefined,
        undefined,
        globalSettings.ignoreList,
      )
    ) {
      // User is ignored, skip processing this notice
      return;
    }

    // Find the server
    const server = store
      .getState()
      .servers.find((s) => s.id === response.serverId);

    if (!server) return;

    // Check if this is a JSON log notice
    const isJsonLog = mtags?.["unrealircd.org/json-log"];
    // A member or bot speaks to everyone in the channel, while a server's own
    // notice and its log entries belong with the other server text.
    const channel =
      isJsonLog || response.sender.includes(".")
        ? undefined
        : server.channels.find(
            (c) => c.name.toLowerCase() === channelName.toLowerCase(),
          );
    if (channel) {
      const notice: Message = {
        id: uuidv4(),
        msgid: mtags?.msgid,
        type: "notice",
        content: message,
        timestamp,
        userId: response.sender,
        channelId: channel.id,
        serverId: server.id,
        reactions: [],
        replyMessage: null,
        mentioned: [],
        tags: mtags,
        ...(response.statusPrefix && { statusPrefix: response.statusPrefix }),
      };
      if (replayed && mtags?.batch) {
        bufferChathistoryMessage(server.id, mtags.batch, notice);
        return;
      }
      if (mtags?.msgid)
        store.setState((state) => ({
          processedMessageIds: rememberMsgId(
            state.processedMessageIds,
            server.id,
            mtags.msgid,
          ),
        }));
      store.getState().addMessage(notice);
      return;
    }
    // A history page names its own chat, and Server Notices is none.
    if (replayed) return;

    let jsonLogData = null;
    if (isJsonLog) {
      try {
        const jsonString = mtags["unrealircd.org/json-log"];
        // Log the raw JSON string for debugging (first 200 chars)
        console.log(
          "Raw JSON log data:",
          jsonString.substring(0, 200) + (jsonString.length > 200 ? "..." : ""),
        );
        jsonLogData = JSON.parse(jsonString);
      } catch (error) {
        console.error("Failed to parse JSON log:", error);
        console.error("Raw JSON string was:", mtags["unrealircd.org/json-log"]);
        // Try to clean up common issues
        try {
          const cleanedJson = mtags["unrealircd.org/json-log"]
            // Replace all \s with spaces (UnrealIRCd uses \s as non-standard space escape)
            .replace(/\\s/g, " ")
            // Handle other potential escape issues
            .replace(/\\'/g, "'")
            .replace(/\\&/g, "&");

          jsonLogData = JSON.parse(cleanedJson);
          console.log("Successfully parsed after cleanup");
        } catch (cleanupError) {
          console.error("Failed to parse even after cleanup:", cleanupError);
          // Try a more aggressive cleanup
          try {
            const aggressiveClean = mtags["unrealircd.org/json-log"]
              .replace(/\\s/g, " ") // Replace all \s with spaces
              .replace(/\\'/g, "'") // Replace \' with '
              .replace(/\\&/g, "&"); // Replace \& with &

            jsonLogData = JSON.parse(aggressiveClean);
            console.log("Successfully parsed with aggressive cleanup");
          } catch (aggressiveError) {
            console.error("Failed aggressive cleanup:", aggressiveError);
            // As a last resort, try to extract what we can
            try {
              // Look for JSON-like structure and extract key parts
              const jsonStr = mtags["unrealircd.org/json-log"];
              const extracted: Record<string, unknown> = {};
              // Try to extract common fields manually
              const timeMatch = jsonStr.match(/"timestamp":"([^"]+)"/);
              if (timeMatch) extracted.timestamp = timeMatch[1];
              const levelMatch = jsonStr.match(/"level":"([^"]+)"/);
              if (levelMatch) extracted.level = levelMatch[1];
              const msgMatch = jsonStr.match(/"msg":"([^"]+)"/);
              if (msgMatch) {
                // Clean the message
                extracted.msg = msgMatch[1].replace(/\\s/g, " ");
              }
              if (Object.keys(extracted).length > 0) {
                jsonLogData = extracted;
                console.log("Extracted partial data:", extracted);
              }
            } catch (extractError) {
              console.error("Failed to extract partial data:", extractError);
            }
          }
        }
      }
    }

    // Route all server notices to the server notices channel
    const targetChannelId = "server-notices";

    const newMessage: Message = {
      id: uuidv4(),
      type: isJsonLog ? "notice" : "notice", // Keep as notice type
      content: message,
      timestamp: timestamp,
      userId: response.sender,
      channelId: targetChannelId,
      serverId: server.id,
      reactions: [],
      replyMessage: null,
      mentioned: [],
      tags: mtags,
      jsonLogData, // Add parsed JSON log data
    };

    // Mark this message ID as processed to prevent duplicates
    if (mtags?.msgid) {
      store.setState((state) => ({
        processedMessageIds: rememberMsgId(
          state.processedMessageIds,
          server.id,
          mtags.msgid,
        ),
      }));
    }

    store.getState().addMessage(newMessage);
  });

  ircClient.on("USERNOTICE", (response) => {
    const { mtags, message, timestamp } = response;

    // Check for duplicate messages based on msgid
    if (mtags?.msgid) {
      const currentState = store.getState();
      if (isAlreadyProcessed(currentState, response.serverId, mtags)) {
        return;
      }
    }

    // Check if sender is ignored
    const globalSettings = store.getState().globalSettings;
    if (
      isUserIgnored(
        response.sender,
        undefined,
        undefined,
        globalSettings.ignoreList,
      )
    ) {
      // User is ignored, skip processing this notice
      return;
    }

    // Find the server
    const server = store
      .getState()
      .servers.find((s) => s.id === response.serverId);

    if (!server) return;

    // Check if this NOTICE is from the server itself (sender contains a ".")
    // Server notices should go to Server Notices, user notices should create PM tabs
    if (response.sender.includes(".")) {
      // Check if this is a JSON log notice
      const isJsonLog = mtags?.["unrealircd.org/json-log"];
      let jsonLogData = null;
      if (isJsonLog) {
        try {
          const jsonString = mtags["unrealircd.org/json-log"];
          // Log the raw JSON string for debugging (first 200 chars)
          console.log(
            "Raw JSON log data:",
            jsonString.substring(0, 200) +
              (jsonString.length > 200 ? "..." : ""),
          );
          jsonLogData = JSON.parse(jsonString);
        } catch (error) {
          console.error("Failed to parse JSON log:", error);
          console.error(
            "Raw JSON string was:",
            mtags["unrealircd.org/json-log"],
          );
          // Try to clean up common issues
          try {
            const cleanedJson = mtags["unrealircd.org/json-log"]
              // Replace all \s with spaces (UnrealIRCd uses \s as non-standard space escape)
              .replace(/\\s/g, " ")
              // Handle other potential escape issues
              .replace(/\\'/g, "'")
              .replace(/\\&/g, "&");

            jsonLogData = JSON.parse(cleanedJson);
            console.log("Successfully parsed after cleanup");
          } catch (cleanupError) {
            console.error("Failed to parse even after cleanup:", cleanupError);
            // Try a more aggressive cleanup
            try {
              const aggressiveClean = mtags["unrealircd.org/json-log"]
                .replace(/\\s/g, " ") // Replace all \s with spaces
                .replace(/\\'/g, "'") // Replace \' with '
                .replace(/\\&/g, "&"); // Replace \& with &

              jsonLogData = JSON.parse(aggressiveClean);
              console.log("Successfully parsed with aggressive cleanup");
            } catch (aggressiveError) {
              console.error("Failed aggressive cleanup:", aggressiveError);
              // As a last resort, try to extract what we can
              try {
                // Look for JSON-like structure and extract key parts
                const jsonStr = mtags["unrealircd.org/json-log"];
                const extracted: Record<string, unknown> = {};
                // Try to extract common fields manually
                const timeMatch = jsonStr.match(/"timestamp":"([^"]+)"/);
                if (timeMatch) extracted.timestamp = timeMatch[1];
                const levelMatch = jsonStr.match(/"level":"([^"]+)"/);
                if (levelMatch) extracted.level = levelMatch[1];
                const msgMatch = jsonStr.match(/"msg":"([^"]+)"/);
                if (msgMatch) {
                  // Clean the message
                  extracted.msg = msgMatch[1].replace(/\\s/g, " ");
                }
                if (Object.keys(extracted).length > 0) {
                  jsonLogData = extracted;
                  console.log("Extracted partial data:", extracted);
                }
              } catch (extractError) {
                console.error("Failed to extract partial data:", extractError);
              }
            }
          }
        }
      }

      // Route server notices to the server notices channel
      const targetChannelId = "server-notices";

      const newMessage: Message = {
        id: uuidv4(),
        type: isJsonLog ? "notice" : "notice", // Keep as notice type
        content: message,
        timestamp: timestamp,
        userId: response.sender,
        channelId: targetChannelId,
        serverId: server.id,
        reactions: [],
        replyMessage: null,
        mentioned: [],
        tags: mtags,
        jsonLogData, // Add parsed JSON log data
      };

      // Mark this message ID as processed to prevent duplicates
      if (mtags?.msgid) {
        store.setState((state) => ({
          processedMessageIds: rememberMsgId(
            state.processedMessageIds,
            server.id,
            mtags.msgid,
          ),
        }));
      }

      store.getState().addMessage(newMessage);
      return; // Don't process as a user notice
    }

    // This is a user notice - treat it like a PM

    // Don't create private chats with ourselves
    const currentUser = ircClient.getCurrentUser(response.serverId);
    if (currentUser?.username === response.sender) {
      return;
    }

    // Find or create private chat (IRC nicks are case-insensitive)
    let privateChat = server.privateChats?.find(
      (pc) => pc.username.toLowerCase() === response.sender.toLowerCase(),
    );

    if (!privateChat) {
      // Auto-create private chat when receiving a notice
      store.getState().openPrivateChat(server.id, response.sender);
      // Get the newly created private chat
      privateChat = store
        .getState()
        .servers.find((s) => s.id === server.id)
        ?.privateChats?.find(
          (pc) => pc.username.toLowerCase() === response.sender.toLowerCase(),
        );
    }

    if (privateChat && mtags?.batch === undefined) {
      markPrivateChatPeerOnline(store, server.id, response.sender);
    }

    if (privateChat) {
      const newMessage: Message = {
        id: uuidv4(),
        msgid: mtags?.msgid,
        content: message,
        timestamp,
        userId: response.sender,
        channelId: privateChat.id, // Use private chat ID as channel ID
        serverId: server.id,
        type: "notice" as const, // Mark as notice type
        reactions: [],
        replyMessage: null,
        mentioned: [], // PMs don't have mentions in the traditional sense
        tags: mtags,
      };

      store.getState().addMessage(newMessage);

      // Update private chat's last activity and unread count
      const isHistoricalMessage = isHistoryEvent(
        store.getState(),
        response.serverId,
        mtags,
      );

      // Play notification sound if appropriate (but not for historical messages)
      if (!isHistoricalMessage) {
        const state = store.getState();
        const serverCurrentUser = ircClient.getCurrentUser(response.serverId);
        if (
          shouldPlayNotificationSound(
            newMessage,
            serverCurrentUser,
            state.globalSettings,
          )
        ) {
          playNotificationSound(state.globalSettings);
        }
      }

      store.setState((state) => {
        const updatedServers = state.servers.map((s) => {
          if (s.id === response.serverId) {
            const updatedPrivateChats =
              s.privateChats?.map((pc) => {
                if (pc.id === privateChat.id) {
                  return {
                    ...pc,
                    lastActivity: laterActivity(pc, newMessage),
                  };
                }
                return pc;
              }) || [];
            return { ...s, privateChats: updatedPrivateChats };
          }
          return s;
        });
        return { servers: updatedServers };
      });
    }
  });

  // TAGMSG typing
  ircClient.on("TAGMSG", (response) => {
    const { sender, mtags, channelName } = response;

    const globalSettingsForTagmsg = store.getState().globalSettings;
    if (
      isUserIgnored(
        sender,
        undefined,
        undefined,
        globalSettingsForTagmsg.ignoreList,
      )
    ) {
      return;
    }

    // Check if the sender is not the current user for this specific server
    // we don't care about showing our own typing status
    const currentUser = ircClient.getCurrentUser(response.serverId);
    if (
      sender !== currentUser?.username &&
      mtags?.["+typing"] &&
      !isHistoryEvent(store.getState(), response.serverId, mtags)
    ) {
      const isActive = mtags["+typing"] === "active";
      const server = store
        .getState()
        .servers.find((s) => s.id === response.serverId);

      if (!server) return;

      let key: string;
      let user: User;

      const isChannel = ircClient.isChannel(response.serverId, channelName);
      if (isChannel) {
        const channel = server.channels.find(
          (c) => c.name.toLowerCase() === channelName.toLowerCase(),
        );
        if (!channel) return;

        const foundUser = channel.users.find(
          (u) => u.username === response.sender,
        );
        if (!foundUser) return;
        user = foundUser;

        key = `${server.id}-${channel.id}`;
      } else {
        // Private chat
        const privateChat = server.privateChats?.find(
          (pc) => pc.username.toLowerCase() === sender.toLowerCase(),
        );
        if (!privateChat) return;

        // For private chats, create a user object
        user = {
          id: `${server.id}-${sender}`,
          username: sender,
          isOnline: true,
        };

        key = `${server.id}-${privateChat.id}`;
      }

      store.setState((state) => {
        const currentUsers = state.typingUsers[key] || [];
        const currentTimers = state.typingTimers[key] || {};

        if (isActive) {
          // Clear existing timer for this user if it exists
          if (currentTimers[user.username]) {
            clearTimeout(currentTimers[user.username]);
          }

          // Create a new timer to auto-clear typing notification after 6 seconds
          const timer = setTimeout(() => {
            store.setState((state) => {
              const currentUsers = state.typingUsers[key] || [];
              const currentTimers = state.typingTimers[key] || {};

              // Remove the timer reference
              const { [user.username]: removedTimer, ...remainingTimers } =
                currentTimers;

              return {
                typingUsers: {
                  ...state.typingUsers,
                  [key]: currentUsers.filter(
                    (u) => u.username !== user.username,
                  ),
                },
                typingTimers: {
                  ...state.typingTimers,
                  [key]: remainingTimers,
                },
              };
            });
          }, 6000);

          // Don't add if already in the list
          if (currentUsers.some((u) => u.username === user.username)) {
            // Update timer even if user is already in list
            return {
              typingTimers: {
                ...state.typingTimers,
                [key]: { ...currentTimers, [user.username]: timer },
              },
            };
          }

          return {
            typingUsers: {
              ...state.typingUsers,
              [key]: [...currentUsers, user],
            },
            typingTimers: {
              ...state.typingTimers,
              [key]: { ...currentTimers, [user.username]: timer },
            },
          };
        }
        // Remove the user from the list when they send "paused" or "done"
        // Clear their timer if it exists
        if (currentTimers[user.username]) {
          clearTimeout(currentTimers[user.username]);
        }

        const { [user.username]: removedTimer, ...remainingTimers } =
          currentTimers;

        return {
          typingUsers: {
            ...state.typingUsers,
            [key]: currentUsers.filter((u) => u.username !== user.username),
          },
          typingTimers: {
            ...state.typingTimers,
            [key]: remainingTimers,
          },
        };
      });
    }

    // Handle reactions
    const reactTargetId = mtags?.["+reply"] ?? mtags?.["+draft/reply"];
    if (mtags?.["+draft/react"] && reactTargetId) {
      // Chathistory batch: target message is in chathistoryBuffers, not the store yet.
      if (isHistoryEvent(store.getState(), response.serverId, mtags)) {
        bufferHistoryEdit(response.serverId, mtags.batch as string, {
          kind: "react",
          emoji: mtags["+draft/react"],
          userId: sender,
          targetMsgId: reactTargetId,
        });
        return;
      }

      const emoji = mtags["+draft/react"];
      const replyMessageId = reactTargetId;

      const server = store
        .getState()
        .servers.find((s) => s.id === response.serverId);
      if (!server) return;

      let channel: Channel | PrivateChat | undefined;
      const isChannel = ircClient.isChannel(response.serverId, channelName);
      if (isChannel) {
        channel = server.channels.find(
          (c) => c.name.toLowerCase() === channelName.toLowerCase(),
        );
      } else {
        // channelName may be our own nick (incoming reaction echo), so also try sender
        channel = server.privateChats?.find(
          (pc) =>
            pc.username.toLowerCase() === channelName.toLowerCase() ||
            pc.username.toLowerCase() === sender.toLowerCase(),
        );
      }

      if (!channel) return;

      // An existing reaction is the echo of our optimistic update or a repeat from history.
      const channelKey = `${server.id}-${channel.id}`;
      store.setState((state) =>
        updateMessageByMsgid(state, channelKey, replyMessageId, (message) =>
          withReaction(message, emoji, sender),
        ),
      );
    }

    // Handle unreacts
    const unreactTargetId = mtags?.["+reply"] ?? mtags?.["+draft/reply"];
    if (mtags?.["+draft/unreact"] && unreactTargetId) {
      if (isHistoryEvent(store.getState(), response.serverId, mtags)) {
        bufferHistoryEdit(response.serverId, mtags.batch as string, {
          kind: "unreact",
          emoji: mtags["+draft/unreact"],
          userId: sender,
          targetMsgId: unreactTargetId,
        });
        return;
      }

      const emoji = mtags["+draft/unreact"];
      const replyMessageId = unreactTargetId;

      const server = store
        .getState()
        .servers.find((s) => s.id === response.serverId);
      if (!server) return;

      let channel: Channel | PrivateChat | undefined;
      const isChannel = ircClient.isChannel(response.serverId, channelName);
      if (isChannel) {
        channel = server.channels.find(
          (c) => c.name.toLowerCase() === channelName.toLowerCase(),
        );
      } else {
        // channelName may be our own nick (incoming unreact echo), so also try sender
        channel = server.privateChats?.find(
          (pc) =>
            pc.username.toLowerCase() === channelName.toLowerCase() ||
            pc.username.toLowerCase() === sender.toLowerCase(),
        );
      }

      if (!channel) return;

      const channelKey = `${server.id}-${channel.id}`;
      store.setState((state) =>
        updateMessageByMsgid(state, channelKey, replyMessageId, (message) =>
          withoutReaction(message, emoji, sender),
        ),
      );
    }

    // Handle link previews
    const previewTargetId = mtags?.["+reply"] ?? mtags?.["+draft/reply"];
    if (
      mtags &&
      (mtags["obsidianirc/link-preview-title"] ||
        mtags["obsidianirc/link-preview-snippet"] ||
        mtags["obsidianirc/link-preview-meta"]) &&
      previewTargetId
    ) {
      const replyMessageId = previewTargetId;

      const server = store
        .getState()
        .servers.find((s) => s.id === response.serverId);
      if (!server) return;

      let channel: Channel | PrivateChat | undefined;
      const isChannel = ircClient.isChannel(response.serverId, channelName);
      if (isChannel) {
        channel = server.channels.find(
          (c) => c.name.toLowerCase() === channelName.toLowerCase(),
        );
      } else {
        // Private chat
        channel = server.privateChats?.find(
          (pc) => pc.username.toLowerCase() === channelName.toLowerCase(),
        );
      }

      if (!channel) return;

      const channelKey = `${server.id}-${channel.id}`;

      store.setState((state) =>
        updateMessageByMsgid(state, channelKey, replyMessageId, (message) => ({
          ...message,
          linkPreviewTitle:
            mtags["obsidianirc/link-preview-title"] || undefined,
          linkPreviewSnippet:
            mtags["obsidianirc/link-preview-snippet"] || undefined,
          linkPreviewMeta: mtags["obsidianirc/link-preview-meta"] || undefined,
        })),
      );
    }
  });

  ircClient.on("REDACT", ({ serverId, mtags, target, msgid, sender }) => {
    if (isHistoryEvent(store.getState(), serverId, mtags) && mtags?.batch) {
      bufferHistoryEdit(serverId, mtags.batch, {
        kind: "redact",
        sender,
        targetMsgId: msgid,
      });
      return;
    }
    store.setState((state) => {
      const server = state.servers.find((s) => s.id === serverId);
      if (!server) return {};
      // A peer deleting their private message aims it at our nick.
      const ownNick = ircClient.getCurrentUser(serverId)?.username;
      const peer =
        target.toLowerCase() === ownNick?.toLowerCase() ? sender : target;
      const lowered = peer.toLowerCase();
      // A private chat the user closed keeps its lines under its own id, so
      // a deletion reaches them there and a reopened chat never shows them.
      const channelId = ircClient.isChannel(serverId, target)
        ? server.channels.find((c) => c.name.toLowerCase() === lowered)?.id
        : (server.privateChats?.find(
            (pc) => pc.username.toLowerCase() === lowered,
          )?.id ?? generateDeterministicId(server.id, peer));
      if (!channelId) return {};
      return updateMessageByMsgid(
        state,
        `${server.id}-${channelId}`,
        msgid,
        (original) => redactedMessage(original, sender),
      );
    });
  });

  // Handle chathistory loading state
  ircClient.on(
    "CHATHISTORY_LOADING",
    ({ serverId, channelName, isLoading }) => {
      store.setState((state) => {
        const updatedServers = state.servers.map((server) => {
          if (server.id === serverId) {
            const updatedChannels = server.channels.map((channel) => {
              if (channel.name.toLowerCase() === channelName.toLowerCase()) {
                const updatedChannel = {
                  ...channel,
                  isLoadingHistory: isLoading,
                };

                // We send the member request owed when a load ends, and leave it for the next connection when the load ended because this one dropped.
                if (
                  !isLoading &&
                  channel.needsWhoRequest &&
                  server.isConnected
                ) {
                  // Send WHO request now that CHATHISTORY is done
                  ircClient.requestMembers(serverId, channelName);

                  // Request channel metadata if server supports it
                  if (serverSupportsMetadata(state, serverId)) {
                    ircClient.metadataGet(serverId, channelName, [
                      "avatar",
                      "display-name",
                    ]);
                  }

                  // Clear the flag
                  updatedChannel.needsWhoRequest = false;
                }

                return updatedChannel;
              }
              return channel;
            });
            const updatedPrivateChats = server.privateChats?.map((pc) =>
              pc.username.toLowerCase() === channelName.toLowerCase()
                ? { ...pc, isLoadingHistory: isLoading }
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
        return { servers: updatedServers };
      });
    },
  );
}
