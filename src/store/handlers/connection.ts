import { v4 as uuidv4 } from "uuid";
import type { StoreApi } from "zustand";
import { forgetAutoAway, forgetExpectedBack } from "../../lib/autoAway";
import { isLiveChannel } from "../../lib/channelFolders";
import { maskCredentials } from "../../lib/irc/maskCredentials";
import ircClient from "../../lib/ircClient";
import { cannotBeChannelName } from "../../lib/ircUtils";
import { decodeStoredPassword } from "../../lib/sasl/storedPassword";
import type { PrivateChat, Server } from "../../types";
import {
  generateDeterministicId,
  getServerSelection,
  isCurrentUserOf,
  newestMessageTime,
  newPrivateChatId,
  serverSupportsMetadata,
  setServerSelection,
} from "../helpers";
import type { AppState } from "../index";
import { withLeftChannels } from "../leftChannelRows";
import * as storage from "../localStorage";
import { clearPacedRequests, sendOpenChatFirst } from "../pacedRequests";
import { forgetJoins } from "../pendingJoins";
import { findConversation } from "./history";
import { reportServerReply } from "./serverReplies";

// A page load starts with no channels and a new connection can bring rows that look joined, so we show every channel we are out of as left.
function restoreLeftChannels(
  store: StoreApi<AppState>,
  serverId: string,
): void {
  store.setState((state) => ({
    servers: state.servers.map((s) =>
      s.id === serverId
        ? { ...s, channels: withLeftChannels(serverId, s.channels) }
        : s,
    ),
  }));
}

// Track which servers have had their ready handler run to prevent duplicate processing
export const readyProcessedServers = new Set<string>();

// We fall back to the bouncer's account until the network names its own.
function accountBetweenConnections(
  servers: Server[],
  server: Server,
): string | undefined {
  if (!server.bouncerServerId) return undefined;
  const control = servers.find((s) => s.id === server.bouncerServerId);
  return control?.account ?? server.account;
}

export function registerConnectionHandlers(store: StoreApi<AppState>): void {
  ircClient.on("MOTD", ({ serverId, lines }) => {
    store.setState((state) => ({
      servers: state.servers.map((server) =>
        server.id === serverId ? { ...server, motd: lines } : server,
      ),
    }));
    const { globalSettings, servers, addMessage } = store.getState();
    if (!globalSettings.showMotd) return;
    addMessage({
      id: uuidv4(),
      type: "notice",
      content: lines.join("\n"),
      timestamp: new Date(),
      userId: servers.find((s) => s.id === serverId)?.name ?? "MOTD",
      channelId: "server-notices",
      serverId,
      reactions: [],
      replyMessage: null,
      mentioned: [],
      preformatted: true,
    });
  });

  // Numerics without a handler go to Server Notices, the way a classic
  // client's status window shows them. A few that follow routine requests
  // would only repeat themselves.
  const QUIET_NUMERICS = new Set(["004", "221", "329", "366", "369"]);

  // A bouncer answers registration with "use /motd" instead of the
  // network's MOTD, so that line is our cue to ask for the real one, once
  // per connection.
  const motdAsked = new Set<string>();
  ircClient.on("MOTD_UNSOLICITED", ({ serverId }) => {
    const { globalSettings, servers } = store.getState();
    if (!globalSettings.showMotd || motdAsked.has(serverId)) return;
    if (!servers.find((s) => s.id === serverId)?.bouncerNetid) return;
    motdAsked.add(serverId);
    ircClient.requestMotd(serverId);
  });
  ircClient.on("connectionStateChange", ({ serverId, connectionState }) => {
    if (connectionState !== "connected") motdAsked.delete(serverId);
  });
  ircClient.on("SERVER_REPLY", ({ serverId, source, numeric, text }) => {
    const { globalSettings, addMessage } = store.getState();
    if (!globalSettings.showServerReplies || QUIET_NUMERICS.has(numeric))
      return;
    if (!text.trim()) return;
    addMessage({
      id: uuidv4(),
      type: "notice",
      content: text,
      timestamp: new Date(),
      userId: source || "server",
      channelId: "server-notices",
      serverId,
      reactions: [],
      replyMessage: null,
      mentioned: [],
      preformatted: true,
    });
  });

  ircClient.on("rateLimited", ({ serverId, message }) =>
    reportServerReply(store, {
      serverId,
      type: "warn",
      command: "ERROR",
      code: "RATE_LIMITED",
      message,
    }),
  );

  // A dropped link reconnects on its own and the connection strip shows it, so we file it as a note.
  ircClient.on("serverError", ({ serverId, message }) =>
    reportServerReply(store, {
      serverId,
      type: "note",
      command: "ERROR",
      code: "SERVER_ERROR",
      message,
    }),
  );

  ircClient.on("rawLine", ({ serverId, direction, line }) => {
    store
      .getState()
      .appendRawLogLine({ serverId, direction, line: maskCredentials(line) });
  });

  ircClient.on("ISUPPORT", ({ serverId, key, value }) => {
    // A left channel shows only under a prefix the server names, so we look at the saved marks again once CHANTYPES arrives.
    if (key === "CHANTYPES") restoreLeftChannels(store, serverId);
    if (key !== "NETWORK" || !value) return;
    store.setState((state) => ({
      servers: state.servers.map((s) =>
        s.id === serverId ? { ...s, networkName: value } : s,
      ),
    }));
  });

  ircClient.on("saslFailed", ({ serverId }) => {
    store.setState((state) => ({
      servers: state.servers.map((s) =>
        s.id === serverId ? { ...s, saslFailed: true } : s,
      ),
    }));
  });

  ircClient.on("loginRefused", ({ serverId }) => {
    store.setState((state) => ({
      servers: state.servers.map((s) =>
        s.id === serverId ? { ...s, loginRefused: true } : s,
      ),
    }));
  });

  ircClient.on("connectionStateChange", ({ serverId, connectionState }) => {
    // An automatic away belongs to the connection it was sent on.
    forgetAutoAway(serverId);
    forgetExpectedBack(serverId);
    clearPacedRequests(serverId);
    // Allow the ready handler to re-run metadata restoration after reconnect
    if (connectionState === "disconnected") {
      readyProcessedServers.delete(serverId);
      forgetJoins(serverId);
      // A new connection asks its own question; an old answer would measure
      // against a snapshot this connection never took.
      forgetQuestions(serverId);
      // e2ee ratchet keys live only in memory and can't survive a dropped
      // connection, so tear the sessions down rather than keep showing a lock
      // that no longer protects anything. Encryption resumes after reconnecting,
      // which is why this is not the same call the user's End encryption makes.
      store.getState().dropE2EESessionsForServer(serverId);
      // A LIST, REGISTER or VERIFY cut off by the drop never gets its reply,
      // so we stop waiting: a half list is dropped so the browser lists again,
      // and a code we sent can be entered again.
      store.setState((state) => {
        const { [serverId]: _partialList, ...channelList } = state.channelList;
        return {
          listingInProgress: { ...state.listingInProgress, [serverId]: false },
          ...(state.listingInProgress[serverId] ? { channelList } : {}),
          servers: state.servers.map((server) => {
            if (server.id !== serverId || !server.nickClaim) return server;
            if (server.nickClaim.stage === "sending")
              return { ...server, nickClaim: undefined };
            if (server.nickClaim.stage === "verifying")
              return {
                ...server,
                nickClaim: { ...server.nickClaim, stage: "verify" as const },
              };
            return server;
          }),
        };
      });
    }

    store.setState((state) => {
      const controlAccount =
        connectionState === "connected"
          ? undefined
          : state.servers.find((s) => s.id === serverId)?.account;
      const updatedServers = state.servers.map((server) => {
        // We reset the networks while we still know the bouncer's account.
        if (server.bouncerServerId === serverId && controlAccount)
          return { ...server, account: controlAccount };
        if (server.id !== serverId) return server;

        // On disconnect, reset chathistoryRequested so history is re-fetched after rejoin
        const channels =
          connectionState === "disconnected"
            ? server.channels.map((c) => ({
                ...c,
                chathistoryRequested: false,
                needsWhoRequest: true,
              }))
            : server.channels;

        return {
          ...server,
          channels,
          connectionState,
          isConnected: connectionState === "connected",
          isRegistered: false,
          // A new connection starts present, whatever the last one was.
          ...(connectionState === "connected"
            ? { isAway: false, awayMessage: undefined }
            : {}),
          // Each connection negotiates its own capabilities, so we start it with none enabled.
          ...(connectionState === "connected" ? { capabilities: [] } : {}),
          webPushFailure: undefined,
          account:
            connectionState === "connected"
              ? server.account
              : accountBetweenConnections(state.servers, server),
          saslFailed:
            connectionState === "connected" ? server.saslFailed : false,
          loginRefused:
            connectionState === "disconnected" ? server.loginRefused : false,
        };
      });

      // If a server just connected and we have no selected server (showing welcome screen),
      // switch back to this server to maintain continuity during reconnection
      let newUi = { ...state.ui };
      if (
        connectionState === "connected" &&
        state.ui.selectedServerId === null
      ) {
        const reconnectedServer = updatedServers.find((s) => s.id === serverId);
        if (reconnectedServer) {
          const serverSelection = getServerSelection(state, serverId);
          newUi = {
            ...newUi,
            selectedServerId: serverId,
            perServerSelections: setServerSelection(
              state,
              serverId,
              serverSelection,
            ),
          };
        }
      }

      const isOwnPanelAway =
        connectionState === "connected" &&
        state.ui.selectedServerId === serverId &&
        state.currentUser?.isAway;
      return {
        servers: updatedServers,
        ui: newUi,
        ...(isOwnPanelAway && state.currentUser
          ? {
              currentUser: {
                ...state.currentUser,
                isAway: false,
                awayMessage: undefined,
              },
            }
          : {}),
      };
    });
  });

  ircClient.on("ready", ({ serverId, serverName, nickname }) => {
    store.setState((state) => ({
      servers: state.servers.map((server) =>
        server.id === serverId ? { ...server, isRegistered: true } : server,
      ),
    }));
    // Prevent processing the same server's ready event multiple times
    if (readyProcessedServers.has(serverId)) {
      return;
    }
    readyProcessedServers.add(serverId);

    // Restore metadata for this server (inlined from restoreServerMetadata)
    const savedMetadata = storage.metadata.load();
    const serverMetadata = savedMetadata[serverId];
    if (serverMetadata) {
      store.setState((state) => {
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
              const updatedChannelMetadata = {
                ...(channel.metadata ?? {}),
                ...(channelMetadata ?? {}),
              };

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
        if (
          isCurrentUserOf(
            state.currentUser,
            ircClient.getCurrentUser(serverId),
          ) &&
          state.currentUser &&
          serverMetadata[state.currentUser.username]
        ) {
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

    // We read our metadata from the server, which keeps it.
    //
    // We deliberately do NOT send METADATA SUB any more. The server's
    // join-time push of every subscribed key for every existing channel
    // member is the "metadata firehose": on a 500-user channel that's
    // hundreds of pushes in a burst, in the server's internal iteration
    // order (which on rejoin appears reverse-of-set, so users see
    // avatars/display-names trickling in from the bottom of the
    // nicklist). Since the client already lazy-GETs metadata as nicks
    // come into view (MemberList.flushVisible), SUB is pure overhead --
    // we'd be paying the firehose cost twice (once for SUB push, once
    // for our own GETs). Live updates after the initial GET are not
    // visible to us, but display-name / avatar don't change often and
    // the profile modal re-GETs anyway.
    if (serverSupportsMetadata(store.getState(), serverId)) {
      ircClient.metadataGet(serverId, "*", OWN_METADATA_KEYS);
    }

    store.setState((state) => {
      const updatedServers = state.servers.map((server) => {
        if (server.id === serverId && !server.bouncerNetid) {
          return { ...server, name: serverName }; // Update the server name for display purposes
        }
        return server;
      });

      const ircCurrentUser = ircClient.getCurrentUser(serverId);
      let updatedCurrentUser = state.currentUser;

      // The store holds one currentUser, copied from one connection, so only
      // the selected server or the connection it came from rebuilds it.
      if (
        ircCurrentUser &&
        (state.ui.selectedServerId === serverId ||
          !state.currentUser ||
          isCurrentUserOf(state.currentUser, ircCurrentUser))
      ) {
        // Get saved metadata for this user on this server
        const savedMeta = storage.metadata.load();
        const serverMeta = savedMeta[serverId];
        const userMetadata = serverMeta?.[ircCurrentUser.username] || {};

        // Create current user with IRC data and any saved metadata
        updatedCurrentUser = {
          ...ircCurrentUser,
          metadata: { ...userMetadata },
        };
      }

      return {
        servers: updatedServers,
        currentUser: updatedCurrentUser,
      };
    });

    const savedServers = storage.servers.load();
    const savedServer = savedServers.find((s) => s.id === serverId);

    if (savedServer) {
      // Send OPER command if oper on connect is enabled
      if (
        savedServer.operOnConnect &&
        savedServer.operUsername &&
        savedServer.operPassword
      ) {
        try {
          const decodedPassword = decodeStoredPassword(
            savedServer.operPassword,
          );
          store
            .getState()
            .sendRaw(
              serverId,
              `OPER ${savedServer.operUsername} ${decodedPassword}`,
            );
        } catch (error) {
          console.error("Failed to decode operator password:", error);
          // Fall back to using the password as-is if decoding fails
          store
            .getState()
            .sendRaw(
              serverId,
              `OPER ${savedServer.operUsername} ${savedServer.operPassword}`,
            );
        }
      }

      // Skip client-side rejoin for bouncer sessions; soju replays after BIND.
      const reconnectingServer = store
        .getState()
        .servers.find((s) => s.id === serverId);
      const isBouncerSession =
        !!reconnectingServer?.isBouncerControl ||
        !!reconnectingServer?.bouncerNetid;

      // Get the saved channel order for this server
      const savedChannelOrder = store.getState().channelOrder[serverId];

      // If we have a saved order, use it to determine join sequence
      let channelsToJoin: string[] = savedServer.channels;

      if (savedChannelOrder && savedChannelOrder.length > 0) {
        // Map channel IDs to channel names using the saved order
        // Note: savedChannelOrder has IDs, but we need names for joining
        // We'll join in the order from savedServer.channels which should already be ordered
        channelsToJoin = savedServer.channels;
      }

      // We drop only the saved entries that no server holds as a channel, and leave every other name for the server to answer.
      const sendableChannels = channelsToJoin.filter(
        (channelName: unknown) =>
          typeof channelName === "string" && !cannotBeChannelName(channelName),
      );
      if (sendableChannels.length < channelsToJoin.length) {
        savedServer.channels = sendableChannels;
        storage.servers.save(savedServers);
        channelsToJoin = sendableChannels;
      }

      restoreLeftChannels(store, serverId);

      if (!isBouncerSession) {
        for (const channelName of channelsToJoin) {
          if (channelName) {
            store.getState().joinChannel(serverId, channelName, undefined, {
              isAutomatic: true,
            });
          }
        }
      }

      // Only auto-select welcome page for NEW servers (no saved channels)
      // Existing servers with channels should not auto-select (preserves user's view)
      const isNewServer = savedServer.channels.length === 0;

      const currentState = store.getState();

      // If this is the saved selected server, validate its saved channel selection
      if (currentState.ui.selectedServerId === serverId) {
        const serverSelection = currentState.ui.perServerSelections[serverId];
        const savedChannelId = serverSelection?.selectedChannelId;
        const savedPrivateChatId = serverSelection?.selectedPrivateChatId;
        const server = currentState.servers.find((s) => s.id === serverId);

        const savedChannel = server?.channels.find(
          (c) => c.id === savedChannelId,
        );
        if (savedChannel && isLiveChannel(savedChannel.name)) {
          store.getState().selectChannel(null);
        } else if (server && savedChannelId) {
          const channelExists = !!savedChannel;
          if (!channelExists) {
            // ID mismatch - try to restore by name
            const savedName = serverSelection?.selectedChannelName;
            const matchedByName =
              savedName && !isLiveChannel(savedName)
                ? server.channels.find(
                    (c) => c.name.toLowerCase() === savedName.toLowerCase(),
                  )
                : null;

            if (matchedByName) {
              console.log(
                "[Channel Restore] ID stale, restored by name:",
                savedName,
              );
              store.getState().selectChannel(matchedByName.id);
            } else {
              console.warn(
                "[Channel Restore] Saved channel ID is stale and name not found:",
                savedChannelId,
                savedName,
              );
            }
          }
        } else if (server && savedPrivateChatId) {
          const pcExists = server.privateChats?.some(
            (pc) => pc.id === savedPrivateChatId,
          );
          if (!pcExists) {
            const savedUsername = serverSelection?.selectedPrivateChatUsername;
            if (savedUsername) {
              console.log(
                "[Channel Restore] Private chat ID stale, restoring by username:",
                savedUsername,
              );
              store.getState().openPrivateChat(serverId, savedUsername);
              // A chat keeps the id it got under its peer's first nick, so we select the reopened chat by the nick we saved.
              const reopened = store
                .getState()
                .servers.find((s) => s.id === serverId)
                ?.privateChats?.find(
                  (pc) =>
                    pc.username.toLowerCase() === savedUsername.toLowerCase(),
                );
              if (reopened && reopened.id !== savedPrivateChatId)
                store.getState().selectPrivateChat(reopened.id);
            }
          }
        } else if (server && !savedChannelId && server.channels.length > 0) {
          // No saved channel - try lastSelection fallback
          const uiSelections = storage.uiSelections.load();
          const lastSel = uiSelections.lastSelection;
          if (
            lastSel &&
            server.host.toLowerCase() === lastSel.serverHost.toLowerCase()
          ) {
            if (lastSel.channelName) {
              const channel = server.channels.find(
                (c) =>
                  c.name.toLowerCase() === lastSel.channelName?.toLowerCase(),
              );
              if (channel) {
                console.log(
                  "[Channel Restore] Restored from lastSelection by host+name:",
                  lastSel.channelName,
                );
                store.getState().selectChannel(channel.id);
              }
            } else if (lastSel.privateChatUsername) {
              console.log(
                "[Channel Restore] Restored private chat from lastSelection:",
                lastSel.privateChatUsername,
              );
              store
                .getState()
                .openPrivateChat(serverId, lastSel.privateChatUsername);
            }
          }
        }
      } else if (!currentState.ui.selectedServerId) {
        // No server selected - try to match by lastSelection host
        const uiSelections = storage.uiSelections.load();
        const lastSel = uiSelections.lastSelection;
        const server = currentState.servers.find((s) => s.id === serverId);

        if (
          lastSel &&
          server &&
          server.host.toLowerCase() === lastSel.serverHost.toLowerCase()
        ) {
          // This server matches the last selection by host - select it
          store.setState((state) => ({
            ui: {
              ...state.ui,
              selectedServerId: serverId,
            },
          }));

          if (lastSel.channelName) {
            const channel = server.channels.find(
              (c) =>
                c.name.toLowerCase() === lastSel.channelName?.toLowerCase(),
            );
            if (channel) {
              console.log(
                "[Channel Restore] Cross-ID restore by host+name:",
                lastSel.channelName,
              );
              store.getState().selectChannel(channel.id);
            }
          } else if (lastSel.privateChatUsername) {
            store
              .getState()
              .openPrivateChat(serverId, lastSel.privateChatUsername);
          }
        } else {
          // No lastSelection match - select this server
          store.setState((state) => ({
            ui: {
              ...state.ui,
              selectedServerId: serverId,
              perServerSelections: isNewServer
                ? {
                    ...state.ui.perServerSelections,
                    [serverId]: {
                      selectedChannelId: null,
                      selectedPrivateChatId: null,
                    },
                  }
                : state.ui.perServerSelections,
            },
          }));
        }
      }
    } else {
    }

    // Automatic joins and rejoined channels leave their history to us, so we fetch the open chat first and pace the rest.
    setTimeout(() => {
      const state = store.getState();
      const reconnectedServer = state.servers.find((s) => s.id === serverId);
      if (!reconnectedServer) return;
      if (reconnectedServer.isBouncerControl) return;
      for (const ch of reconnectedServer.channels) {
        if (!ch.chathistoryRequested && !ch.needsKey && !ch.leftReason)
          sendOpenChatFirst(state, serverId, ch.name, () =>
            ircClient.loadLatestHistory(serverId, ch.name),
          );
      }
    }, 50);

    // Restore pinned private chats for this server
    const pinnedChats = storage.pinnedChats.load();
    const serverPinnedChats = pinnedChats[serverId] || [];

    if (serverPinnedChats.length > 0) {
      // Sort by order
      const sortedPinnedChats = [...serverPinnedChats].sort(
        (a, b) => a.order - b.order,
      );

      store.setState((state) => {
        const server = state.servers.find((s) => s.id === serverId);
        if (!server) return {};

        // Create private chat objects for pinned users
        const restoredPrivateChats: PrivateChat[] = sortedPinnedChats.map(
          ({ username, order }) => ({
            id: generateDeterministicId(serverId, username),
            username,
            serverId,
            unreadCount: 0,
            isMentioned: false,
            lastActivity: new Date(),
            isPinned: true,
            order,
            // Unknown until MONITOR/WHO answers; must not block sending.
            isOnline: undefined,
            isAway: false,
          }),
        );

        const updatedServers = state.servers.map((s) => {
          if (s.id === serverId) {
            // Merge existing private chats with restored pinned chats, deduplicating by username
            const existingChats = s.privateChats || [];
            const mergedPrivateChats = [...existingChats];

            for (const restoredChat of restoredPrivateChats) {
              const existingIndex = mergedPrivateChats.findIndex(
                (pc) =>
                  pc.username.toLowerCase() ===
                  restoredChat.username.toLowerCase(),
              );
              if (existingIndex === -1) {
                // Chat doesn't exist, add it
                mergedPrivateChats.push({
                  ...restoredChat,
                  id: newPrivateChatId(
                    serverId,
                    restoredChat.username,
                    mergedPrivateChats,
                  ),
                });
              } else {
                // Chat exists, ensure it's marked as pinned with correct order
                mergedPrivateChats[existingIndex] = {
                  ...mergedPrivateChats[existingIndex],
                  isPinned: true,
                  order: restoredChat.order,
                };
              }
            }

            return {
              ...s,
              privateChats: mergedPrivateChats,
            };
          }
          return s;
        });

        return { servers: updatedServers };
      });

      // Request chathistory for each pinned PM
      setTimeout(() => {
        const state = store.getState();
        for (const { username } of sortedPinnedChats) {
          sendOpenChatFirst(state, serverId, username, () =>
            ircClient.requestChathistoryLatest(serverId, username),
          );
        }
      }, 50);

      // For each pinned user, check if we have their info from channels first
      setTimeout(() => {
        const state = store.getState();
        const server = state.servers.find((s) => s.id === serverId);
        if (!server) return;

        for (const { username } of sortedPinnedChats) {
          // Check if we already have user info from channels
          let hasUserInfo = false;
          for (const channel of server.channels) {
            const user = channel.users.find(
              (u) => u.username.toLowerCase() === username.toLowerCase(),
            );
            if (user?.realname && user.account !== undefined) {
              // We have complete user info, copy it to the PM
              hasUserInfo = true;
              store.setState((state) => ({
                servers: state.servers.map((s) => {
                  if (s.id === serverId) {
                    return {
                      ...s,
                      privateChats: s.privateChats?.map((pm) => {
                        if (
                          pm.username.toLowerCase() === username.toLowerCase()
                        ) {
                          return {
                            ...pm,
                            realname: user.realname,
                            account: user.account,
                            isBot: user.isBot,
                          };
                        }
                        return pm;
                      }),
                    };
                  }
                  return s;
                }),
              }));
              break;
            }
          }

          // Only request WHO if we don't have complete user info
          if (!hasUserInfo) {
            // Request WHO to get current status using WHOX to also get account
            // Fields: u=username, h=hostname, n=nickname, f=flags, a=account, r=realname
            ircClient.sendRaw(serverId, `WHO ${username} %cuhnfrao`);
          }
        }
      }, 100);

      // Note: We don't request METADATA GET for individual users as some servers reject this.
      // Instead, we rely on metadata from shared channels (if user is in a channel with us)
      // or from localStorage if we previously got their metadata.
    }

    // Presence from an earlier connection may be stale, so every open private chat starts unknown until the server answers.
    const openChats =
      store.getState().servers.find((s) => s.id === serverId)?.privateChats ??
      [];
    if (openChats.length > 0) {
      store.setState((state) => ({
        servers: state.servers.map((s) =>
          s.id === serverId
            ? {
                ...s,
                privateChats: s.privateChats?.map((pc) =>
                  pc.isOnline === undefined && !pc.isAway && !pc.awayMessage
                    ? pc
                    : {
                        ...pc,
                        isOnline: undefined,
                        isAway: false,
                        awayMessage: undefined,
                      },
                ),
              }
            : s,
        ),
      }));
      ircClient.monitorAdd(
        serverId,
        openChats.map((pc) => pc.username),
      );
    }

    // Unpinned private chats only live in memory, so a reload forgets
    // them. Bouncers (soju) replay nothing to chathistory-aware clients
    // and expect us to ask which conversations had activity; the
    // CHATHISTORY_TARGET handler below reopens the direct-message ones.
    const readyServer = store.getState().servers.find((s) => s.id === serverId);
    if (
      readyServer?.capabilities?.includes("draft/chathistory") &&
      !readyServer.isBouncerControl
    ) {
      setTimeout(
        () =>
          requestTargets(store, serverId, CHATHISTORY_TARGETS_WINDOW_MS, false),
        50,
      );
    }
  });

  // Batch tags are only unique per connection, so the key carries the server.
  const targetBatches = new Set<string>();
  ircClient.on("BATCH_START", ({ serverId, batchId, type, parameters }) => {
    if (type === "draft/chathistory-targets")
      targetBatches.add(`${serverId}:${batchId}`);
    if (type === "chathistory" && parameters?.[0])
      pageBatches.set(`${serverId}:${batchId}`, parameters[0]);
  });
  ircClient.on("BATCH_END", ({ serverId, batchId }) => {
    const pageTarget = pageBatches.get(`${serverId}:${batchId}`);
    if (pageTarget !== undefined) {
      pageBatches.delete(`${serverId}:${batchId}`);
      pagesInFlight.delete(pageKey(serverId, pageTarget));
    }
    if (!targetBatches.delete(`${serverId}:${batchId}`)) return;
    const question = questions.get(serverId);
    if (!question) return;
    question.unanswered -= 1;
    if (question.unanswered <= 0) questions.delete(serverId);
  });

  // A refused page opens no batch, so the refusal is what releases it. The
  // context names the subcommand and the target, and only a LATEST is ours.
  ircClient.on("FAIL", ({ serverId, command, context }) => {
    if (command !== "CHATHISTORY") return;
    const [subcommand, target] = context;
    if (subcommand?.toUpperCase() !== "LATEST" || !target) return;
    pagesInFlight.delete(pageKey(serverId, target));
  });

  ircClient.on("CHATHISTORY_TARGET", ({ serverId, target, timestamp }) => {
    const self = ircClient.getNick(serverId);
    if (self && self.toLowerCase() === target.toLowerCase()) return;
    const server = store.getState().servers.find((s) => s.id === serverId);
    if (!server) return;
    // A conversation we already show gets the page it is missing. Channels
    // fetch their page when they are rejoined, so only a wake asks for
    // theirs; a bouncer replays nothing to a client that can ask.
    const conversation = findConversation(store, serverId, target);
    const isChannel = ircClient.isChannel(serverId, target);
    if (conversation) {
      const question = outstandingQuestion(serverId);
      if (isChannel && !question?.isWake) return;
      // A line that came in live while the answer was on its way says
      // nothing about earlier ones, so the newest message from before the
      // question is what the answer is measured against.
      const newest = question?.baseline.has(conversation.key)
        ? question.baseline.get(conversation.key)
        : newestMessageTime(store.getState(), conversation.key);
      if (newest === undefined || Date.parse(timestamp) > newest)
        requestPage(serverId, target);
      return;
    }
    if (isChannel) return;
    // The user closed this chat; only bring it back for newer activity.
    const closedAt = storage.closedChats.closedAt(serverId, target);
    if (closedAt && Date.parse(timestamp) <= Date.parse(closedAt)) return;
    // openPrivateChat creates the (unpinned) chat, MONITORs the nick and
    // requests CHATHISTORY LATEST for it.
    store.getState().openPrivateChat(serverId, target);
  });
}

// The targets a wake asks for cover a day. A question stays open until its
// answer batch ends, or for this long on a server that answers unbatched.
const CATCH_UP_WINDOW_MS = 24 * 60 * 60 * 1000;
const QUESTION_FALLBACK_MS = 5 * 60 * 1000;

interface TargetsQuestion {
  // The newest message of every conversation when the question went out.
  baseline: Map<string, number | undefined>;
  // A wake's question refreshes channels too; a connect's leaves them to
  // their rejoin.
  isWake: boolean;
  askedAt: number;
  // Questions asked before any answer ended share one record, which lives
  // until the last of their answers has ended.
  unanswered: number;
}

const questions = new Map<string, TargetsQuestion>();

// Overlapping answers name the same conversation more than once; one page
// covers them all, so a conversation whose page is still coming asks for no
// second one. The page's batch end releases it, or time on a server that
// sends its pages unbatched.
const pagesInFlight = new Map<string, number>();
const pageBatches = new Map<string, string>();

function pageKey(serverId: string, target: string): string {
  return `${serverId}:${target.toLowerCase()}`;
}

function requestPage(serverId: string, target: string): void {
  const key = pageKey(serverId, target);
  const sentAt = pagesInFlight.get(key);
  if (sentAt !== undefined && Date.now() - sentAt <= QUESTION_FALLBACK_MS)
    return;
  if (ircClient.loadLatestHistory(serverId, target))
    pagesInFlight.set(key, Date.now());
}

function forgetQuestions(serverId: string): void {
  questions.delete(serverId);
  for (const key of pagesInFlight.keys())
    if (key.startsWith(`${serverId}:`)) pagesInFlight.delete(key);
  for (const key of pageBatches.keys())
    if (key.startsWith(`${serverId}:`)) pageBatches.delete(key);
}

export function outstandingQuestion(
  serverId: string,
): TargetsQuestion | undefined {
  const question = questions.get(serverId);
  if (!question) return undefined;
  if (Date.now() - question.askedAt > QUESTION_FALLBACK_MS) {
    questions.delete(serverId);
    return undefined;
  }
  return question;
}

function requestTargets(
  store: StoreApi<AppState>,
  serverId: string,
  windowMs: number,
  isWake: boolean,
): void {
  const state = store.getState();
  const server = state.servers.find((s) => s.id === serverId);
  // A question asked while another is unanswered keeps the older snapshot,
  // since lines that arrived in between are exactly what may hide a gap.
  const earlier = outstandingQuestion(serverId);
  const baseline = new Map(earlier?.baseline ?? []);
  for (const chat of [
    ...(server?.channels ?? []),
    ...(server?.privateChats ?? []),
  ]) {
    const key = `${serverId}-${chat.id}`;
    if (!baseline.has(key)) baseline.set(key, newestMessageTime(state, key));
  }
  questions.set(serverId, {
    baseline,
    isWake: isWake || !!earlier?.isWake,
    askedAt: Date.now(),
    unanswered: (earlier?.unanswered ?? 0) + 1,
  });
  const to = new Date();
  const from = new Date(to.getTime() - windowMs);
  // A connect skips the channels it is told about, so it asks for as many
  // conversations as the server lists, and a busy account's direct messages
  // still fit. A wake fetches a page for each channel it names, so it keeps
  // to the shorter list.
  const advertised = Number(
    ircClient.isupportValues.get(serverId)?.get("CHATHISTORY"),
  );
  const limit =
    !isWake && advertised > 0 ? advertised : CHATHISTORY_TARGETS_LIMIT;
  // Servers apply the limit from the first bound, so we name the newer one
  // first and a cut list drops the least recently active conversations.
  ircClient.sendRaw(
    serverId,
    `CHATHISTORY TARGETS timestamp=${to.toISOString()} timestamp=${from.toISOString()} ${limit}`,
  );
}

// A connection that survived the app's sleep may still have missed lines:
// a phone cuts the network under a live socket. Asking the server what
// moved since then fills every open conversation that fell behind.
export function catchUpHistory(
  store: StoreApi<AppState>,
  serverId: string,
): void {
  const server = store.getState().servers.find((s) => s.id === serverId);
  if (
    !server?.isConnected ||
    server.isBouncerControl ||
    !server.capabilities?.includes("draft/chathistory")
  )
    return;
  requestTargets(store, serverId, CATCH_UP_WINDOW_MS, true);
}

// How far back to look for conversations on connect, and how many targets
// to ask for. Channels come back too and are ignored, so the limit must
// leave room for them.
const CHATHISTORY_TARGETS_WINDOW_MS = 30 * 24 * 60 * 60 * 1000;
const CHATHISTORY_TARGETS_LIMIT = 100;

// The profile fields the settings page edits.
const OWN_METADATA_KEYS = [
  "display-name",
  "avatar",
  "homepage",
  "status",
  "color",
  "bot",
  "pronouns",
];
