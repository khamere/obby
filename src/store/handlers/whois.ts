import type { StoreApi } from "zustand";
import ircClient from "../../lib/ircClient";
import { prefixSymbols } from "../../lib/ircUtils";
import type { User } from "../../types";
import { findWhois, whoisWithoutServer } from "../helpers";
import type { AppState } from "../index";
import * as storage from "../localStorage";
import {
  beginMemberRefresh,
  bufferWhoReply,
  finishWhoReplies,
  forgetWhoReplies,
  noteOtherWhoSent,
} from "../whoReplyBatcher";

export function registerWhoisHandlers(store: StoreApi<AppState>): void {
  // WHOIS event handlers
  ircClient.on("WHOIS_USER", ({ serverId, nick, username, host, realname }) => {
    store.setState((state) => {
      // An entry for the nick in another spelling, such as an earlier No such nick, would hide this answer.
      const serverWhois = Object.fromEntries(
        Object.entries(state.whoisData[serverId] || {}).filter(
          ([k]) => k === nick || k.toLowerCase() !== nick.toLowerCase(),
        ),
      );
      const existingData = serverWhois[nick] || {
        nick,
        specialMessages: [],
        timestamp: Date.now(),
      };

      return {
        whoisData: {
          ...state.whoisData,
          [serverId]: {
            ...serverWhois,
            [nick]: {
              ...existingData,
              username,
              host,
              realname,
              timestamp: Date.now(),
            },
          },
        },
      };
    });
  });

  ircClient.on("WHOIS_SERVER", ({ serverId, nick, server, serverInfo }) => {
    store.setState((state) => {
      const serverWhois = state.whoisData[serverId] || {};
      const existingData = serverWhois[nick] || {
        nick,
        specialMessages: [],
        timestamp: Date.now(),
      };

      return {
        whoisData: {
          ...state.whoisData,
          [serverId]: {
            ...serverWhois,
            [nick]: {
              ...existingData,
              server,
              serverInfo,
            },
          },
        },
      };
    });
  });

  ircClient.on("WHOIS_IDLE", ({ serverId, nick, idle, signon }) => {
    store.setState((state) => {
      const serverWhois = state.whoisData[serverId] || {};
      const existingData = serverWhois[nick] || {
        nick,
        specialMessages: [],
        timestamp: Date.now(),
      };

      return {
        whoisData: {
          ...state.whoisData,
          [serverId]: {
            ...serverWhois,
            [nick]: {
              ...existingData,
              idle,
              signon,
            },
          },
        },
      };
    });
  });

  ircClient.on("WHOIS_CHANNELS", ({ serverId, nick, channels }) => {
    store.setState((state) => {
      const serverWhois = state.whoisData[serverId] || {};
      const existingData = serverWhois[nick] || {
        nick,
        specialMessages: [],
        timestamp: Date.now(),
      };

      return {
        whoisData: {
          ...state.whoisData,
          [serverId]: {
            ...serverWhois,
            [nick]: {
              ...existingData,
              channels,
            },
          },
        },
      };
    });
  });

  ircClient.on("WHOIS_ACCOUNT", ({ serverId, nick, account }) => {
    store.setState((state) => {
      const serverWhois = state.whoisData[serverId] || {};
      const existingData = serverWhois[nick] || {
        nick,
        specialMessages: [],
        timestamp: Date.now(),
      };

      return {
        whoisData: {
          ...state.whoisData,
          [serverId]: {
            ...serverWhois,
            [nick]: {
              ...existingData,
              account,
            },
          },
        },
      };
    });
  });

  ircClient.on("WHOIS_MODES", ({ serverId, nick, umodes, snomask }) => {
    store.setState((state) => {
      const serverWhois = state.whoisData[serverId] || {};
      const existing = serverWhois[nick] || {
        nick,
        specialMessages: [],
        timestamp: Date.now(),
      };
      return {
        whoisData: {
          ...state.whoisData,
          [serverId]: {
            ...serverWhois,
            [nick]: {
              ...existing,
              umodes,
              snomask: snomask || undefined,
            },
          },
        },
      };
    });
  });

  ircClient.on("WHOIS_SECURE", ({ serverId, nick, message }) => {
    store.setState((state) => {
      const serverWhois = state.whoisData[serverId] || {};
      const existingData = serverWhois[nick] || {
        nick,
        specialMessages: [],
        timestamp: Date.now(),
      };

      return {
        whoisData: {
          ...state.whoisData,
          [serverId]: {
            ...serverWhois,
            [nick]: {
              ...existingData,
              secureConnection: message,
            },
          },
        },
      };
    });
  });

  ircClient.on("WHOIS_SPECIAL", ({ serverId, nick, message }) => {
    store.setState((state) => {
      const serverWhois = state.whoisData[serverId] || {};
      const existingData = serverWhois[nick] || {
        nick,
        specialMessages: [],
        timestamp: Date.now(),
      };

      // Deduplicate special messages
      const updatedMessages = existingData.specialMessages.includes(message)
        ? existingData.specialMessages
        : [...existingData.specialMessages, message];

      return {
        whoisData: {
          ...state.whoisData,
          [serverId]: {
            ...serverWhois,
            [nick]: {
              ...existingData,
              specialMessages: updatedMessages,
            },
          },
        },
      };
    });
  });

  // Fires when an obby.world/whois parent batch closes. Merges the
  // assembled per-session detail + session-count summary into the
  // existing WhoisData entry. The legacy per-numeric handlers above
  // have already filled the account-level fields; this only adds the
  // multi-session-specific bits.
  ircClient.on(
    "OBBY_WHOIS_COMPLETE",
    ({ serverId, nick, sessions, sessionCount, securityGroups }) => {
      store.setState((state) => {
        const serverWhois = state.whoisData[serverId] || {};
        const existingData = serverWhois[nick] || {
          nick,
          specialMessages: [],
          timestamp: Date.now(),
        };
        return {
          whoisData: {
            ...state.whoisData,
            [serverId]: {
              ...serverWhois,
              [nick]: {
                ...existingData,
                sessions: sessions.length > 0 ? sessions : undefined,
                sessionCount:
                  sessionCount !== undefined
                    ? sessionCount
                    : sessions.length > 0
                      ? sessions.length
                      : undefined,
                securityGroups,
              },
            },
          },
        };
      });
    },
  );

  ircClient.on("WHOIS_END", ({ serverId, nick }) => {
    // Mark the whois data as complete
    console.log(`WHOIS completed for ${nick} on server ${serverId}`);

    store.setState((state) => {
      const serverWhois = state.whoisData[serverId] || {};
      // Some servers end the reply with the nick as we asked for it, while the lines before carry their own spelling.
      const existingData = findWhois(serverWhois, nick);

      if (existingData) {
        return {
          whoisData: {
            ...state.whoisData,
            [serverId]: {
              ...serverWhois,
              [existingData.nick]: {
                ...existingData,
                isComplete: true,
              },
            },
          },
        };
      }

      return state;
    });
  });

  // A missing nick gets no WHOIS lines and, from some servers, no end line, so its answer is an empty finished entry.
  ircClient.on("NO_SUCH_NICK", ({ serverId, nick }) => {
    store.setState((state) => {
      const serverWhois = state.whoisData[serverId] || {};
      const key = findWhois(serverWhois, nick)?.nick ?? nick;
      return {
        whoisData: {
          ...state.whoisData,
          [serverId]: {
            ...serverWhois,
            [key]: {
              nick: key,
              specialMessages: [],
              timestamp: Date.now(),
              isComplete: true,
            },
          },
        },
      };
    });
  });

  ircClient.on("WHOIS_BOT", ({ serverId, target }) => {
    // Update user objects in channels
    store.setState((state) => {
      let hasChanges = false;
      const updatedServers = state.servers.map((s) => {
        if (s.id === serverId) {
          const updatedChannels = s.channels.map((channel) => {
            const updatedUsers = channel.users.map((user) => {
              if (user.username === target && !user.isBot) {
                hasChanges = true;
                return {
                  ...user,
                  isBot: true,
                  metadata: {
                    ...user.metadata,
                    bot: user.metadata?.bot || {
                      value: "true",
                      visibility: "public",
                    },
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

      if (!hasChanges || updatedServers === state.servers) {
        return {};
      }

      return { servers: updatedServers };
    });
  });

  ircClient.on(
    "WHO_REPLY",
    ({
      serverId,
      channel,
      username,
      host,
      server,
      nick,
      flags,
      hopcount,
      realname,
    }) => {
      const state = store.getState();
      const serverData = state.servers.find((s) => s.id === serverId);
      if (!serverData) return;

      // Parse away status from flags (e.g., "H@" means here and operator, "G" means gone/away)
      let isAway = false;
      if (flags) {
        // First character indicates here (H) or gone/away (G)
        if (flags[0] === "G") {
          isAway = true;
        } else if (flags[0] === "H") {
          isAway = false;
        }
      }

      // If channel is "*", this is a user-specific WHO query (e.g., "WHO username")
      // Update private chats only in this case
      if (channel === "*") {
        store.setState((state) => {
          const updatedServers = state.servers.map((s) => {
            if (s.id === serverId) {
              const updatedPrivateChats = s.privateChats?.map((pm) => {
                if (pm.username.toLowerCase() === nick.toLowerCase()) {
                  // If user is away and this is a pinned PM, send WHOIS to get away message
                  if (isAway && pm.isPinned) {
                    setTimeout(() => {
                      ircClient.sendRaw(serverId, `WHOIS ${nick}`);
                    }, 100);
                  }

                  return {
                    ...pm,
                    isOnline: true,
                    isAway: isAway,
                    // Correct stored username to server-authoritative casing
                    username: nick,
                  };
                }
                return pm;
              });

              return {
                ...s,
                privateChats: updatedPrivateChats,
              };
            }
            return s;
          });

          return { servers: updatedServers };
        });
        return; // Don't process channel user list for user-specific queries
      }

      // Find the channel this WHO reply belongs to
      const channelData = serverData.channels.find(
        (c) => c.name.toLowerCase() === channel.toLowerCase(),
      );
      if (!channelData) {
        return;
      }

      // Parse channel status from flags (e.g., "@" means operator)
      let channelStatus = "";

      if (flags) {
        // Extract channel status prefixes from flags
        const ranks = prefixSymbols(serverData.prefix);
        channelStatus = [...flags].filter((c) => ranks.includes(c)).join("");
      }

      const botFlag = serverData.botMode;
      const isBotFromFlags = !!(botFlag && flags?.includes(botFlag));

      // Buffer this per-user update so we render the member list once
      // for the whole WHO burst instead of N times.
      bufferWhoReply(store, serverId, channel, {
        nick,
        host,
        realname,
        flags,
        isAway,
        isBot: isBotFromFlags,
        isIrcOp: flags ? flags.includes("*") : false,
        status: channelStatus,
      });
    },
  );

  let ownRequestLine: string | undefined;
  ircClient.on(
    "MEMBERS_REQUESTED",
    ({ serverId, channelName, token, line }) => {
      ownRequestLine = line;
      beginMemberRefresh(serverId, channelName, token);
    },
  );

  // A bouncer can answer one WHO from its own records while the answer to another is still arriving, so any other WHO about a channel that goes out leaves our open answers unfit to replace a list.
  ircClient.on("rawLine", ({ serverId, direction, line }) => {
    if (direction !== "tx") return;
    const [command, ...params] = line.trim().split(/\s+/);
    if (command.toUpperCase() !== "WHO") return;
    if (line === ownRequestLine) {
      ownRequestLine = undefined;
      return;
    }
    if (params.some((param) => ircClient.isChannel(serverId, param)))
      noteOtherWhoSent(serverId);
  });

  // A reply belongs to the connection that asked, so a connection change ends every reply still open, and the finished WHOIS answers go with it.
  ircClient.on("connectionStateChange", ({ serverId }) => {
    forgetWhoReplies(serverId);
    if (store.getState().whoisData[serverId])
      store.setState((state) => ({
        whoisData: whoisWithoutServer(state.whoisData, serverId),
      }));
  });

  ircClient.on("WHO_END", ({ serverId, mask, isAborted }) => {
    // Flush any pending batched WHO replies for this channel so the
    // member list updates at the END_OF_WHO boundary instead of waiting
    // out the idle timer.
    if (mask && ircClient.isChannel(serverId, mask)) {
      finishWhoReplies(store, serverId, mask, isAborted);
    }
    // When WHO list is complete for a channel, request metadata for all users
    // This ensures we get current metadata for users who were already in the channel
    const state = store.getState();
    const serverData = state.servers.find((s) => s.id === serverId);
    if (!serverData) return;

    // Find the channel (mask should be the channel name)
    const channelData = serverData.channels.find((c) => c.name === mask);

    if (channelData) {
      // This was a WHO for a channel.
      // We used to fan out METADATA LIST to every user here, which is
      // the same firehose pattern that NAMES dropped. Lazy fetching
      // (MemberList visibility + speak triggers) covers it now.
    } else {
      // This might be a WHO for an individual user (private chat)
      // If we got no WHO_REPLY before this WHO_END, the user is offline
      const privateChat = serverData.privateChats?.find(
        (pm) => pm.username.toLowerCase() === mask.toLowerCase(),
      );

      if (privateChat) {
        // Check if we got a WHO_REPLY for this user by checking their online status
        // If they're still marked as offline after WHO_END, they're truly offline
        store.setState((state) => {
          const updatedServers = state.servers.map((s) => {
            if (s.id === serverId) {
              const updatedPrivateChats = s.privateChats?.map((pm) => {
                if (pm.username.toLowerCase() === mask.toLowerCase()) {
                  // If no WHO_REPLY was received, isOnline would still be false
                  // Keep it that way and mark as not away
                  if (!pm.isOnline) {
                    return { ...pm, isOnline: false, isAway: false };
                  }
                }
                return pm;
              });
              return { ...s, privateChats: updatedPrivateChats };
            }
            return s;
          });
          return { servers: updatedServers };
        });
      }
    }
  });

  // WHOX reply handler - for WHO responses with account information
  ircClient.on(
    "WHOX_REPLY",
    ({
      serverId,
      channel,
      username,
      host,
      nick,
      account,
      flags,
      realname,
      isAway,
      opLevel,
      token,
    }) => {
      const state = store.getState();
      const serverData = state.servers.find((s) => s.id === serverId);
      if (!serverData) return;

      // Determine flags once
      const isBotFromFlags = flags.includes("B");
      const isIrcOpFromFlags = flags.includes("*");
      const accountValue = account === "0" ? undefined : account;

      // Channel WHOX: buffer the per-user update so the member list
      // renders once for the whole WHO burst, not N times. PM-only
      // refresh (no channel) falls through to the immediate setState
      // path below since it's a single line, not part of a burst.
      if (channel && channel !== "*") {
        const row = {
          nick,
          host,
          realname,
          flags,
          // Only an explicit 0 says logged out; a reply that does not ask for the account leaves it alone.
          account: account === "0" ? null : account,
          isAway,
          isBot: isBotFromFlags,
          isIrcOp: isIrcOpFromFlags,
          status: opLevel,
        };
        bufferWhoReply(store, serverId, channel, row, token);
        return;
      }

      store.setState((state) => {
        const updatedServers = state.servers.map((s) => {
          if (s.id === serverId) {
            let updatedPrivateChats = s.privateChats || [];
            let updatedChannels = s.channels;

            // Update private chat with account and realname information
            const privateChatIndex = updatedPrivateChats.findIndex(
              (pm) => pm.username.toLowerCase() === nick.toLowerCase(),
            );
            if (privateChatIndex !== -1) {
              const existingPm = updatedPrivateChats[privateChatIndex];
              const isBot = existingPm.isBot || isBotFromFlags;

              // Only update if something actually changed
              if (
                existingPm.realname !== realname ||
                existingPm.account !== accountValue ||
                existingPm.isOnline !== true ||
                existingPm.isAway !== isAway ||
                existingPm.isBot !== isBot ||
                existingPm.isIrcOp !== isIrcOpFromFlags
              ) {
                updatedPrivateChats = [...updatedPrivateChats];
                updatedPrivateChats[privateChatIndex] = {
                  ...existingPm,
                  username: nick, // Correct to server-authoritative casing
                  realname: realname,
                  account: accountValue,
                  isOnline: true,
                  isAway: isAway,
                  isBot: isBot,
                  isIrcOp: isIrcOpFromFlags,
                };
              }
            }

            // Update/add channel users from WHOX response
            updatedChannels = updatedChannels.map((ch) => {
              // Only update the specific channel from the WHOX response
              if (ch.name === channel) {
                // Check if user already exists in this channel
                const existingUserIndex = ch.users.findIndex(
                  (user) => user.username.toLowerCase() === nick.toLowerCase(),
                );

                if (existingUserIndex !== -1) {
                  // Update existing user
                  const existingUser = ch.users[existingUserIndex];
                  const isBot = existingUser.isBot || isBotFromFlags;

                  // Only update if something actually changed
                  if (
                    existingUser.hostname !== host ||
                    existingUser.realname !== realname ||
                    existingUser.account !== accountValue ||
                    existingUser.isAway !== isAway ||
                    existingUser.isBot !== isBot ||
                    existingUser.isIrcOp !== isIrcOpFromFlags ||
                    existingUser.status !== (opLevel || existingUser.status)
                  ) {
                    const updatedUsers = [...ch.users];
                    updatedUsers[existingUserIndex] = {
                      ...existingUser,
                      hostname: host,
                      realname: realname,
                      account: accountValue,
                      isAway: isAway,
                      isBot: isBot,
                      isIrcOp: isIrcOpFromFlags,
                      status: opLevel || existingUser.status,
                    };
                    return { ...ch, users: updatedUsers };
                  }
                } else {
                  // Add new user to channel
                  const savedMeta = storage.metadata.load();
                  const newUser: User = {
                    id: `${nick}-${serverId}`,
                    username: nick,
                    hostname: host,
                    realname: realname,
                    account: accountValue,
                    isOnline: true,
                    isAway: isAway,
                    isBot: isBotFromFlags,
                    isIrcOp: isIrcOpFromFlags,
                    status: opLevel,
                    metadata: { ...(savedMeta[serverId]?.[nick] ?? {}) },
                  };
                  return { ...ch, users: [...ch.users, newUser] };
                }
              }
              return ch;
            });

            // Only return new server object if something actually changed
            if (
              updatedPrivateChats === s.privateChats &&
              updatedChannels === s.channels
            ) {
              return s;
            }

            return {
              ...s,
              privateChats: updatedPrivateChats,
              channels: updatedChannels,
            };
          }
          return s;
        });
        // No-op if every server reference is unchanged — servers.map() always produces
        // a new array, so without this guard every WHOX reply causes a re-render even
        // when all user data was already current, triggering maximum-update-depth warnings.
        if (updatedServers.every((s, i) => s === state.servers[i]))
          return state;
        return { servers: updatedServers };
      });

      // Update currentUser if this WHOX reply is for the current user
      // NOTE: We parse IRC op flags from WHO responses about ourselves for logging,
      // but don't update our own state from WHO replies - that should come from MODE events
      const currentUser = state.currentUser;
      if (
        currentUser &&
        currentUser.username.toLowerCase() === nick.toLowerCase()
      ) {
        // Don't update currentUser from WHO replies - only from authoritative MODE events
        return;
      }

      // If user is away and we have a pinned PM with them, send WHOIS to get away message
      const privateChat = serverData.privateChats?.find(
        (pm) => pm.username.toLowerCase() === nick.toLowerCase() && pm.isPinned,
      );

      if (isAway && privateChat) {
        // Send WHOIS to get the away message
        setTimeout(() => {
          ircClient.sendRaw(serverId, `WHOIS ${nick}`);
        }, 50);
      }
    },
  );
}
