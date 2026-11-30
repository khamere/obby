import { t } from "@lingui/core/macro";
import type { StoreApi } from "zustand";
import { LOCAL_BATCH_PREFIX } from "../../lib/history/historyLines";
import ircClient from "../../lib/ircClient";
import { isSilenced } from "../../lib/mutes";
import { checkForMention } from "../../lib/notifications";
import type { Channel, Message } from "../../types";
import {
  type BatchInfo,
  capMergedMessages,
  hasMsgid,
  mergeHistoryPage,
  messageTime,
  redactedMessage,
  whoisWithNickGone,
  withOwnCopiesSettled,
  withoutReaction,
  withReaction,
} from "../helpers";
import { type AppState, rememberMsgIds } from "../index";
import type { MentionEntry } from "../mentionLog";
import { noteMemberLeft } from "../whoReplyBatcher";
import {
  askBehindUnshownPage,
  endEdgeMillisecondBatch,
  historyPagePlace,
  isServerPageComing,
} from "./history";

// Chathistory messages are buffered here (outside the store) to avoid one
// store.setState per incoming PRIVMSG.  Only flushed at BATCH_END.
export const chathistoryBuffers = new Map<string, Message[]>();

// A page of history carries the mentions we were not connected for, so those
// past the read marker join the inbox like live ones. Without a marker from
// the server we cannot tell old from unread, and record none.
function unreadMentionsIn(
  state: AppState,
  serverId: string,
  channel: Channel,
  messages: Message[],
): MentionEntry[] {
  if (!channel.readMarker) return [];
  const me = ircClient.getCurrentUser(serverId);
  if (!me) return [];
  const readAt = new Date(channel.readMarker).getTime();
  return messages
    .filter(
      (m) =>
        m.type === "message" &&
        new Date(m.timestamp).getTime() > readAt &&
        m.userId.toLowerCase() !== me.username.toLowerCase() &&
        checkForMention(m.content, me, state.globalSettings),
    )
    .map((m) => ({
      messageId: m.id,
      msgid: m.msgid,
      serverId,
      channelId: channel.id,
      channelName: channel.name,
      sender: m.userId,
      content: m.content,
      timestamp: new Date(m.timestamp).toISOString(),
      seen: isSilenced(serverId, channel.id, true),
    }));
}

// Batch ids are only unique per connection: soju numbers them per downstream,
// so two bouncer networks reconnecting together both run "+1, +2, ..." and
// their replays would land in one buffer. The maps are keyed by server too.
export function historyBufferKey(serverId: string, batchId: string): string {
  return `${serverId}\u0000${batchId}`;
}

export function bufferChathistoryMessage(
  serverId: string,
  batchId: string,
  msg: Message,
): void {
  const key = historyBufferKey(serverId, batchId);
  let buf = chathistoryBuffers.get(key);
  if (!buf) {
    buf = [];
    chathistoryBuffers.set(key, buf);
  }
  buf.push(msg);
}

type HistoryEdit =
  | {
      kind: "react" | "unreact";
      emoji: string;
      userId: string;
      targetMsgId: string;
    }
  | { kind: "redact"; sender: string; targetMsgId: string };

// Reactions and redactions inside a chathistory batch point at messages that
// are still in chathistoryBuffers, so we hold them until BATCH_END too.
export const historyEditBuffers = new Map<string, HistoryEdit[]>();

export function bufferHistoryEdit(
  serverId: string,
  batchId: string,
  edit: HistoryEdit,
): void {
  const key = historyBufferKey(serverId, batchId);
  let buf = historyEditBuffers.get(key);
  if (!buf) {
    buf = [];
    historyEditBuffers.set(key, buf);
  }
  buf.push(edit);
}

function applyHistoryEdit(message: Message, edit: HistoryEdit): Message {
  switch (edit.kind) {
    case "react":
      return withReaction(message, edit.emoji, edit.userId) ?? message;
    case "unreact":
      return withoutReaction(message, edit.emoji, edit.userId) ?? message;
    case "redact":
      return redactedMessage(message, edit.sender);
  }
}

// Every message of the page is in `merged` now, so replies and edits can find
// targets that arrived later in the same batch.
function resolveHistoryPage(merged: Message[], edits: HistoryEdit[]) {
  return merged.map((message) => {
    let updated = message;
    const replyId = (updated.tags?.["+reply"] ??
      updated.tags?.["+draft/reply"]) as string | undefined;
    if (!updated.replyMessage && replyId) {
      const found = merged.find((r) => hasMsgid(r, replyId));
      if (found) updated = { ...updated, replyMessage: found };
    }
    for (const edit of edits)
      if (hasMsgid(message, edit.targetMsgId))
        updated = applyHistoryEdit(updated, edit);
    return updated;
  });
}

function processBatchedNetsplit(
  store: StoreApi<AppState>,
  serverId: string,
  batchId: string,
  batch: BatchInfo,
) {
  const storeState = store.getState();
  const batch_info = storeState.activeBatches[serverId]?.[batchId];
  if (!batch_info) return;

  const quitEvents = batch_info.events;
  const [server1, server2] = batch_info.parameters || ["*.net", "*.split"];

  // Create a single netsplit message
  const netsplitMessage = {
    id: `netsplit-${batchId}`,
    content: t`Oops! The net split! ⚠️`,
    timestamp: new Date(),
    userId: "system",
    channelId: "", // Will be set per channel
    serverId,
    type: "netsplit" as const,
    batchId,
    quitUsers: quitEvents.map((e) => e.data.username),
    server1,
    server2,
    reactions: [],
    replyMessage: null,
    mentioned: [],
  };

  // Group affected channels and add the netsplit message to each
  const affectedChannels = new Set<string>();

  // Process each quit event to remove users and track affected channels
  quitEvents.forEach((event) => {
    const { username } = event.data;
    noteMemberLeft(serverId, undefined, username);

    // Find which channels this user was in and remove them
    store.setState((state) => {
      const updatedServers = state.servers.map((server) => {
        if (server.id === serverId) {
          const updatedChannels = server.channels.map((channel) => {
            const userIndex = channel.users.findIndex(
              (u) => u.username === username,
            );
            if (userIndex !== -1) {
              affectedChannels.add(channel.id);
              // Remove the user from the channel
              const updatedUsers = channel.users.filter(
                (u) => u.username !== username,
              );
              return { ...channel, users: updatedUsers };
            }
            return channel;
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
  });

  // Add netsplit message to each affected channel
  affectedChannels.forEach((channelId) => {
    const channelMessage = { ...netsplitMessage, channelId };
    store.getState().addMessage(channelMessage);
  });
}

function processBatchedNetjoin(
  store: StoreApi<AppState>,
  serverId: string,
  batchId: string,
  batch: BatchInfo,
) {
  const storeState = store.getState();
  const batch_info = storeState.activeBatches[serverId]?.[batchId];
  if (!batch_info) return;

  const joinEvents = batch_info.events;
  const [server1, server2] = batch_info.parameters || ["*.net", "*.join"];

  // Process each join event normally first
  joinEvents.forEach((event) => {
    // Re-trigger the JOIN event to add users back
    if (event.type === "JOIN") {
      ircClient.triggerEvent("JOIN", event.data);
    }
  });

  // Find and update any existing netsplit messages to show rejoin
  store.setState((state) => {
    const updatedMessages = { ...state.messages };

    Object.keys(updatedMessages).forEach((channelKey) => {
      const messages = updatedMessages[channelKey];
      const updatedChannelMessages = messages.map((message) => {
        if (
          message.type === "netsplit" &&
          message.serverId === serverId &&
          message.server1 === server1 &&
          message.server2 === server2
        ) {
          // Update the netsplit message to show rejoin
          return {
            ...message,
            content: t`The network split and rejoined. ✅`,
            type: "netjoin" as const,
          };
        }
        return message;
      });
      updatedMessages[channelKey] = updatedChannelMessages;
    });

    return { messages: updatedMessages };
  });
}

type PageEdge = { time: number; msgid?: string };
type WaitedPage = { target: string; unshownFrom?: PageEdge };

// With local history off the chat waits on each older page the server sends,
// and `unshownFrom` names the page's oldest line when the page put nothing
// above the oldest message the chat shows.
function pageWaitedOnWithoutHistory(
  state: AppState,
  batchId: string,
  target: string,
  chat: Pick<Channel, "isLoadingHistory">,
  added: Message[],
  shown: Message[],
  pageOldest: PageEdge | undefined,
): WaitedPage | undefined {
  if (
    state.globalSettings.keepHistory !== false ||
    batchId.startsWith(LOCAL_BATCH_PREFIX) ||
    !chat.isLoadingHistory
  )
    return undefined;
  const isUnshown =
    added.length === 0 &&
    pageOldest !== undefined &&
    (shown.length === 0 || messageTime(shown[0]) > pageOldest.time);
  return { target, unshownFrom: isUnshown ? pageOldest : undefined };
}

export function registerBatchHandlers(store: StoreApi<AppState>): void {
  ircClient.on("BATCH_START", ({ serverId, batchId, type }) => {
    const state = store.getState();

    if (!state.metadataBatches[batchId]) {
      store.setState((state) => ({
        metadataBatches: {
          ...state.metadataBatches,
          [batchId]: { type, messages: [] },
        },
      }));
    }
  });

  ircClient.on("BATCH_END", ({ serverId, batchId }) => {
    // End a batch - process all messages in the batch
    store.setState((state) => {
      const batch = state.metadataBatches[batchId];
      if (batch) {
        // Process batch messages (they should have been collected during the batch)
        // For metadata batches, the individual METADATA_KEYVALUE events should have updated the state
      }
      const { [batchId]: _, ...remainingBatches } = state.metadataBatches;
      return {
        metadataBatches: remainingBatches,
      };
    });
  });

  ircClient.on("BATCH_START", ({ serverId, batchId, type, parameters }) => {
    // A server numbers batches afresh on each connection, so lines left by a batch a drop cut off belong to no batch with this id.
    chathistoryBuffers.delete(historyBufferKey(serverId, batchId));
    historyEditBuffers.delete(historyBufferKey(serverId, batchId));
    store.setState((state) => {
      const serverBatches = state.activeBatches[serverId] || {};
      return {
        activeBatches: {
          ...state.activeBatches,
          [serverId]: {
            ...serverBatches,
            [batchId]: {
              type,
              parameters: parameters || [],
              events: [],
              startTime: new Date(),
            },
          },
        },
      };
    });
  });

  ircClient.on("BATCH_END", ({ serverId, batchId, ...page }) => {
    // Capture chathistory channel name so we can fire the loading event AFTER setState.
    // Calling triggerEvent inside store.setState causes a nested setState race: the inner
    // call sets isLoadingHistory=false, but the outer callback then returns stale servers
    // state (isLoadingHistory still true), overwriting the inner change.
    let chathistoryChannelName: string | null = null;
    let isServerPageStillComing = false;
    let historyMentions: MentionEntry[] = [];
    let waitedPage: WaitedPage | undefined;
    const lineCount = page.historyMessageCount ?? 0;
    const pageOldest =
      page.historyOldestTime === undefined
        ? undefined
        : {
            time: Date.parse(page.historyOldestTime),
            ...(page.historyOldestMsgid
              ? { msgid: page.historyOldestMsgid }
              : {}),
          };

    store.setState((state) => {
      const serverBatches = state.activeBatches[serverId];
      if (!serverBatches?.[batchId]) {
        return state;
      }

      const batch = serverBatches[batchId];

      // Process the batch based on its type
      if (batch.type === "netsplit") {
        processBatchedNetsplit(store, serverId, batchId, batch);
      } else if (batch.type === "netjoin") {
        processBatchedNetjoin(store, serverId, batchId, batch);
      } else if (
        batch.type === "draft/multiline" ||
        batch.type === "multiline"
      ) {
        // Multiline batches are handled by the IRC client directly via MULTILINE_MESSAGE events
        // Don't process individual events here, the IRC client already combined them
      } else if (batch.type === "metadata") {
        // Metadata batches are handled by the IRC client directly via individual METADATA events
        // Don't process individual events here, metadata updates are already processed
      } else if (batch.type === "chathistory") {
        const channelName =
          batch.parameters && batch.parameters.length > 0
            ? batch.parameters[0]
            : null;
        if (channelName) {
          chathistoryChannelName = channelName;
        }
      } else {
        // For unknown batch types, process events individually
        batch.events.forEach((event) => {
          // Re-trigger the event without batch context based on its type
          switch (event.type) {
            case "JOIN":
              ircClient.triggerEvent("JOIN", event.data);
              break;
            case "QUIT":
              ircClient.triggerEvent("QUIT", event.data);
              break;
            case "PART":
              ircClient.triggerEvent("PART", event.data);
              break;
          }
        });
      }

      // Remove the completed batch
      const { [batchId]: removed, ...remainingBatches } = serverBatches;
      const isEdgePage = endEdgeMillisecondBatch(serverId, batchId);

      // We fetched this page for disk only, so we leave the chat and its
      // load-more state as they are.
      if (ircClient.endDiskOnlyBatch(serverId, batchId)) {
        chathistoryChannelName = null;
        chathistoryBuffers.delete(historyBufferKey(serverId, batchId));
        historyEditBuffers.delete(historyBufferKey(serverId, batchId));
        return {
          activeBatches: {
            ...state.activeBatches,
            [serverId]: remainingBatches,
          },
        };
      }

      if (batch.type === "chathistory" && batch.parameters?.[0]) {
        const channelName = batch.parameters[0];
        // A server page we asked for may still come, so saved rows leave the chat loading.
        isServerPageStillComing =
          batchId.startsWith(LOCAL_BATCH_PREFIX) &&
          isServerPageComing(serverId, channelName);
        if (isServerPageStillComing || isEdgePage)
          chathistoryChannelName = null;
        const server = state.servers.find((s) => s.id === serverId);
        const channel = server?.channels.find(
          (c) => c.name.toLowerCase() === channelName.toLowerCase(),
        );
        if (channel) {
          const key = `${serverId}-${channel.id}`;
          const pending =
            chathistoryBuffers.get(historyBufferKey(serverId, batchId)) ?? [];
          chathistoryBuffers.delete(historyBufferKey(serverId, batchId));
          const { rows: existing, settled } = withOwnCopiesSettled(
            state.messages[key] || [],
            pending,
            ircClient.getNick(serverId),
          );

          // Dedup buffered messages against what's already in the store (event messages
          // like JOIN/PART arrive immediately and will already be in existing).
          const place = historyPagePlace(serverId, channelName, batchId);
          const { merged: withPage, added: newMessages } = mergeHistoryPage(
            existing,
            pending,
            place,
          );

          const capped = capMergedMessages(
            existing,
            withPage,
            state.historyWindows[key],
            place,
          );
          const merged = capped.messages;
          const historyWindows = capped.window
            ? { ...state.historyWindows, [key]: capped.window }
            : state.historyWindows;

          const edits =
            historyEditBuffers.get(historyBufferKey(serverId, batchId)) ?? [];
          historyEditBuffers.delete(historyBufferKey(serverId, batchId));
          const finalMessages = resolveHistoryPage(merged, edits);

          const newMsgIds = [...newMessages, ...settled]
            .filter((m) => m.msgid)
            .map((m) => m.msgid as string);
          historyMentions = unreadMentionsIn(
            state,
            serverId,
            channel,
            newMessages,
          );
          waitedPage = pageWaitedOnWithoutHistory(
            state,
            batchId,
            channelName,
            channel,
            newMessages,
            finalMessages,
            pageOldest,
          );

          return {
            activeBatches: {
              ...state.activeBatches,
              [serverId]: remainingBatches,
            },
            messages: { ...state.messages, [key]: finalMessages },
            historyWindows,
            processedMessageIds: rememberMsgIds(
              state.processedMessageIds,
              serverId,
              newMsgIds,
            ),
            servers: state.servers.map((s) => {
              if (s.id !== serverId) return s;
              return {
                ...s,
                channels: s.channels.map((ch) => {
                  if (ch.id !== channel.id || isEdgePage) return ch;
                  return {
                    ...ch,
                    hasMoreHistory: pending.length > 0 || lineCount > 0,
                    isLoadingHistory:
                      isServerPageStillComing || !!waitedPage?.unshownFrom,
                  };
                }),
              };
            }),
          };
        }

        // Chathistory target is a username (private chat / DM)
        const privateChat = server?.privateChats?.find(
          (pc) => pc.username.toLowerCase() === channelName.toLowerCase(),
        );
        if (privateChat) {
          const key = `${serverId}-${privateChat.id}`;
          const pending =
            chathistoryBuffers.get(historyBufferKey(serverId, batchId)) ?? [];
          chathistoryBuffers.delete(historyBufferKey(serverId, batchId));
          const edits =
            historyEditBuffers.get(historyBufferKey(serverId, batchId)) ?? [];
          historyEditBuffers.delete(historyBufferKey(serverId, batchId));
          const { rows: existing, settled } = withOwnCopiesSettled(
            state.messages[key] || [],
            pending,
            ircClient.getNick(serverId),
          );

          const place = historyPagePlace(serverId, channelName, batchId);
          const { merged: withPage, added: newMessages } = mergeHistoryPage(
            existing,
            pending,
            place,
          );

          const capped = capMergedMessages(
            existing,
            withPage,
            state.historyWindows[key],
            place,
          );
          const merged = capped.messages;
          const historyWindows = capped.window
            ? { ...state.historyWindows, [key]: capped.window }
            : state.historyWindows;

          const finalMessages = resolveHistoryPage(merged, edits);

          const newMsgIds = [...newMessages, ...settled]
            .filter((m) => m.msgid)
            .map((m) => m.msgid as string);
          waitedPage = pageWaitedOnWithoutHistory(
            state,
            batchId,
            channelName,
            privateChat,
            newMessages,
            finalMessages,
            pageOldest,
          );

          return {
            activeBatches: {
              ...state.activeBatches,
              [serverId]: remainingBatches,
            },
            messages: { ...state.messages, [key]: finalMessages },
            historyWindows,
            processedMessageIds: rememberMsgIds(
              state.processedMessageIds,
              serverId,
              newMsgIds,
            ),
            servers: state.servers.map((s) =>
              s.id !== serverId
                ? s
                : {
                    ...s,
                    privateChats: s.privateChats?.map((pc) =>
                      pc.id === privateChat.id && !isEdgePage
                        ? {
                            ...pc,
                            hasMoreHistory: pending.length > 0 || lineCount > 0,
                          }
                        : pc,
                    ),
                  },
            ),
          };
        }

        // Unknown target — still clean up buffers to prevent dangling data
        chathistoryBuffers.delete(historyBufferKey(serverId, batchId));
        historyEditBuffers.delete(historyBufferKey(serverId, batchId));
      }

      return {
        activeBatches: {
          ...state.activeBatches,
          [serverId]: remainingBatches,
        },
      };
    });

    for (const entry of historyMentions) store.getState().recordMention(entry);

    const isAskingBehind =
      waitedPage !== undefined &&
      askBehindUnshownPage(serverId, waitedPage.target, waitedPage.unshownFrom);
    // Fire after setState so the WHO/metadata side effects run on correct state.
    // isLoadingHistory is already false from the setState above.
    if (chathistoryChannelName && !isAskingBehind) {
      ircClient.triggerEvent("CHATHISTORY_LOADING", {
        serverId,
        channelName: chathistoryChannelName,
        isLoading: false,
      });
    }
  });
}
