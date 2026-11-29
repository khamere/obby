import type { StoreApi } from "zustand";
import ircClient from "../../lib/ircClient";
import { isCurrentUserOf } from "../helpers";
import type { AppState } from "../index";
import * as storage from "../localStorage";
import type { SavedMetadata } from "../types";

// The server names a channel or nick in its own letter case, which can differ from the one we joined or opened it with.
const isSameName = (a: string, b: string) =>
  a.toLowerCase() === b.toLowerCase();

// We can hold a nick's saved metadata under more than one spelling, so a removed key has to leave all of them.
function forgetSavedKey(
  saved: SavedMetadata,
  serverId: string,
  target: string,
  key: string,
): boolean {
  let removed = false;
  for (const [name, entry] of Object.entries(saved[serverId] ?? {})) {
    if (name.toLowerCase() === target.toLowerCase() && key in entry) {
      delete entry[key];
      removed = true;
    }
  }
  return removed;
}

// We keep a nick's saved metadata under the spelling the server used last, so readers that look the nick up exactly and readers that take the first match find the same values.
function adoptSavedName(
  saved: SavedMetadata,
  serverId: string,
  target: string,
): boolean {
  const names = saved[serverId];
  let entry = names[target] ?? {};
  let moved = false;
  for (const [name, other] of Object.entries(names)) {
    if (name === target || !isSameName(name, target)) continue;
    entry = { ...other, ...entry };
    delete names[name];
    moved = true;
  }
  names[target] = entry;
  return moved;
}

export function registerMetadataHandlers(store: StoreApi<AppState>): void {
  ircClient.on("METADATA", ({ serverId, target, key, visibility, value }) => {
    store.setState((state) => {
      // Resolve the target - if it's "*", it refers to the current user
      const serverCurrentUser = ircClient.getCurrentUser(serverId);
      const resolvedTarget =
        target === "*"
          ? ircClient.getNick(serverId) || serverCurrentUser?.username || target
          : target.split("!")[0]; // Extract nickname from mask

      const updatedServers = state.servers.map((server) => {
        if (server.id === serverId) {
          // Update metadata for users in channels
          const updatedChannels = server.channels.map((channel) => {
            const updatedUsers = channel.users.map((user) => {
              if (isSameName(user.username, resolvedTarget)) {
                const metadata = { ...(user.metadata || {}) };
                if (value) {
                  metadata[key] = { value, visibility };
                } else {
                  delete metadata[key];
                }
                return { ...user, metadata };
              }
              return user;
            });

            // Update metadata for the channel itself if target matches channel name
            const channelMetadata = { ...(channel.metadata || {}) };
            if (isSameName(resolvedTarget, channel.name)) {
              if (value) {
                channelMetadata[key] = { value, visibility };
              } else {
                delete channelMetadata[key];
              }
            }

            return {
              ...channel,
              users: updatedUsers,
              metadata: channelMetadata,
            };
          });

          // Update metadata for the server itself if target is server
          const updatedMetadata = { ...(server.metadata || {}) };
          if (resolvedTarget === server.name) {
            if (value) {
              updatedMetadata[key] = { value, visibility };
            } else {
              delete updatedMetadata[key];
            }
          }

          // Update metadata for private chat users
          const updatedPrivateChats = server.privateChats?.map((pm) => {
            if (pm.username.toLowerCase() === resolvedTarget.toLowerCase()) {
              const pmMetadata = { ...(pm.metadata || {}) };
              if (value) {
                pmMetadata[key] = { value, visibility };
              } else {
                delete pmMetadata[key];
              }
              return { ...pm, metadata: pmMetadata };
            }
            return pm;
          });

          return {
            ...server,
            channels: updatedChannels,
            metadata: updatedMetadata,
            privateChats: updatedPrivateChats,
          };
        }
        return server;
      });

      const savedMetadata = storage.metadata.load();
      if (!savedMetadata[serverId]) {
        savedMetadata[serverId] = {};
      }
      adoptSavedName(savedMetadata, serverId, resolvedTarget);
      if (value) {
        savedMetadata[serverId][resolvedTarget][key] = { value, visibility };
      } else {
        forgetSavedKey(savedMetadata, serverId, resolvedTarget, key);
      }
      storage.metadata.save(savedMetadata);

      // We copy our whole profile from the server's metadata cache, since one METADATA line carries one key.
      let updatedCurrentUser = state.currentUser;
      const currentUserForServer = ircClient.getCurrentUser(serverId);
      const isSameUser = isCurrentUserOf(
        state.currentUser,
        currentUserForServer,
      );
      if (
        currentUserForServer?.username === resolvedTarget &&
        (isSameUser ||
          !state.currentUser ||
          state.ui.selectedServerId === serverId)
      ) {
        updatedCurrentUser = {
          ...((isSameUser && state.currentUser) || currentUserForServer),
          metadata: { ...savedMetadata[serverId][resolvedTarget] },
        };
      }

      // Update channel metadata cache if this is for a channel
      if (ircClient.isChannel(serverId, resolvedTarget)) {
        const cache = state.channelMetadataCache[serverId] || {};
        const channelCache = cache[resolvedTarget] || { fetchedAt: Date.now() };

        if (key === "avatar") {
          channelCache.avatar = value || undefined;
        } else if (key === "display-name") {
          channelCache.displayName = value || undefined;
        }

        channelCache.fetchedAt = Date.now();

        const updatedCache = {
          ...state.channelMetadataCache,
          [serverId]: {
            ...cache,
            [resolvedTarget]: channelCache,
          },
        };

        // Remove from fetch queue
        const queue = state.channelMetadataFetchQueue[serverId];
        if (queue) {
          const newQueue = new Set(queue);
          newQueue.delete(resolvedTarget);

          return {
            servers: updatedServers,
            currentUser: updatedCurrentUser,
            channelMetadataCache: updatedCache,
            channelMetadataFetchQueue: {
              ...state.channelMetadataFetchQueue,
              [serverId]: newQueue,
            },
          };
        }

        return {
          servers: updatedServers,
          currentUser: updatedCurrentUser,
          channelMetadataCache: updatedCache,
        };
      }

      return {
        servers: updatedServers,
        currentUser: updatedCurrentUser,
        metadataChangeCounter: state.metadataChangeCounter + 1,
      };
    });
  });

  ircClient.on(
    "METADATA_KEYVALUE",
    ({ serverId, target, key, visibility, value }) => {
      // Handle individual key-value responses (similar to METADATA)
      store.setState((state) => {
        // Resolve the target - if it's "*", it refers to the current user
        const resolvedTarget =
          target === "*"
            ? ircClient.getNick(serverId) ||
              state.currentUser?.username ||
              target
            : target.split("!")[0]; // Extract nickname from mask

        let hasChanges = false;

        const updatedServers = state.servers.map((server) => {
          if (server.id === serverId) {
            // Update metadata for users in channels
            const updatedChannels = server.channels.map((channel) => {
              const updatedUsers = channel.users.map((user) => {
                if (isSameName(user.username, resolvedTarget)) {
                  const existingValue = user.metadata?.[key]?.value;
                  const existingVisibility = user.metadata?.[key]?.visibility;

                  // Check if value actually changed
                  if (value !== null && value !== undefined && value !== "") {
                    if (
                      existingValue !== value ||
                      existingVisibility !== visibility
                    ) {
                      hasChanges = true;
                      const metadata = { ...(user.metadata || {}) };
                      metadata[key] = { value, visibility };
                      return { ...user, metadata };
                    }
                  } else {
                    // Deleting key
                    if (existingValue !== undefined) {
                      hasChanges = true;
                      const metadata = { ...(user.metadata || {}) };
                      delete metadata[key];
                      return { ...user, metadata };
                    }
                  }
                }
                return user;
              });

              // Update metadata for the channel itself if target matches channel name
              let updatedChannelMetadata = channel.metadata || {};
              if (isSameName(resolvedTarget, channel.name)) {
                const existingValue = updatedChannelMetadata[key]?.value;
                const existingVisibility =
                  updatedChannelMetadata[key]?.visibility;

                if (value !== null && value !== undefined && value !== "") {
                  if (
                    existingValue !== value ||
                    existingVisibility !== visibility
                  ) {
                    hasChanges = true;
                    updatedChannelMetadata = { ...updatedChannelMetadata };
                    updatedChannelMetadata[key] = { value, visibility };
                  }
                } else {
                  if (existingValue !== undefined) {
                    hasChanges = true;
                    updatedChannelMetadata = { ...updatedChannelMetadata };
                    delete updatedChannelMetadata[key];
                  }
                }
              }

              if (
                updatedUsers === channel.users &&
                updatedChannelMetadata === channel.metadata
              ) {
                return channel;
              }

              return {
                ...channel,
                users: updatedUsers,
                metadata: updatedChannelMetadata,
              };
            });

            if (updatedChannels === server.channels) {
              return server;
            }

            return {
              ...server,
              channels: updatedChannels,
            };
          }
          return server;
        });

        // Update current user metadata
        let updatedCurrentUser = state.currentUser;
        if (
          isCurrentUserOf(
            state.currentUser,
            ircClient.getCurrentUser(serverId),
          ) &&
          state.currentUser?.username === resolvedTarget
        ) {
          const existingValue = state.currentUser.metadata?.[key]?.value;
          const existingVisibility =
            state.currentUser.metadata?.[key]?.visibility;

          if (value !== null && value !== undefined && value !== "") {
            if (existingValue !== value || existingVisibility !== visibility) {
              hasChanges = true;
              const metadata = { ...(state.currentUser.metadata || {}) };
              metadata[key] = { value, visibility };
              updatedCurrentUser = { ...state.currentUser, metadata };
            }
          } else {
            if (existingValue !== undefined) {
              hasChanges = true;
              const metadata = { ...(state.currentUser.metadata || {}) };
              delete metadata[key];
              updatedCurrentUser = { ...state.currentUser, metadata };
            }
          }
        }

        // Save valid metadata for any user, not just channel members.
        // Also marks hasChanges so metadataChangeCounter increments for DM re-renders.
        const savedMetadata = storage.metadata.load();
        if (value !== null && value !== undefined && value !== "") {
          if (!savedMetadata[serverId]) {
            savedMetadata[serverId] = {};
          }
          const moved = adoptSavedName(savedMetadata, serverId, resolvedTarget);
          if (
            moved ||
            savedMetadata[serverId][resolvedTarget][key]?.value !== value
          ) {
            savedMetadata[serverId][resolvedTarget][key] = {
              value,
              visibility,
            };
            storage.metadata.save(savedMetadata);
            hasChanges = true;
          }
        } else if (
          forgetSavedKey(savedMetadata, serverId, resolvedTarget, key)
        ) {
          storage.metadata.save(savedMetadata);
        }

        // Update channel metadata cache if this is for a channel
        if (ircClient.isChannel(serverId, resolvedTarget)) {
          const cache = state.channelMetadataCache[serverId] || {};
          const channelCache = cache[resolvedTarget] || {
            fetchedAt: Date.now(),
          };

          if (key === "avatar" && value) {
            channelCache.avatar = value;
          } else if (key === "display-name" && value) {
            channelCache.displayName = value;
          }

          channelCache.fetchedAt = Date.now();

          const updatedCache = {
            ...state.channelMetadataCache,
            [serverId]: {
              ...cache,
              [resolvedTarget]: channelCache,
            },
          };

          // Remove from fetch queue
          const queue = state.channelMetadataFetchQueue[serverId];
          if (queue) {
            const newQueue = new Set(queue);
            newQueue.delete(resolvedTarget);

            return {
              servers: updatedServers,
              currentUser: updatedCurrentUser,
              channelMetadataCache: updatedCache,
              channelMetadataFetchQueue: {
                ...state.channelMetadataFetchQueue,
                [serverId]: newQueue,
              },
              ...(hasChanges && {
                metadataChangeCounter: state.metadataChangeCounter + 1,
              }),
            };
          }

          return {
            servers: updatedServers,
            currentUser: updatedCurrentUser,
            channelMetadataCache: updatedCache,
            ...(hasChanges && {
              metadataChangeCounter: state.metadataChangeCounter + 1,
            }),
          };
        }

        // Only return new state if something actually changed
        if (
          !hasChanges &&
          updatedServers === state.servers &&
          updatedCurrentUser === state.currentUser
        ) {
          return {};
        }

        return {
          servers: updatedServers,
          currentUser: updatedCurrentUser,
          ...(hasChanges && {
            metadataChangeCounter: state.metadataChangeCounter + 1,
          }),
        };
      });
    },
  );

  ircClient.on("METADATA_KEYNOTSET", ({ serverId, target, key }) => {
    const state = store.getState();

    // Resolve the target - if it's "*", it refers to the current user
    const resolvedTarget =
      target === "*"
        ? ircClient.getNick(serverId) || state.currentUser?.username || target
        : target.split("!")[0]; // Extract nickname from mask

    const savedMetadata = storage.metadata.load();
    if (forgetSavedKey(savedMetadata, serverId, resolvedTarget, key)) {
      storage.metadata.save(savedMetadata);
    }

    // Handle key not set responses — only update state if the key actually exists
    store.setState((state) => {
      let anyChange = false;
      const updatedServers = state.servers.map((server) => {
        if (server.id !== serverId) return server;

        const updatedChannels = server.channels.map((channel) => {
          let usersChanged = false;
          const updatedUsers = channel.users.map((user) => {
            if (!isSameName(user.username, resolvedTarget)) return user;
            if (!user.metadata || !(key in user.metadata)) return user;
            const { [key]: _, ...rest } = user.metadata;
            usersChanged = true;
            return { ...user, metadata: rest };
          });

          const isChannelTarget = isSameName(resolvedTarget, channel.name);
          const channelHasKey =
            isChannelTarget && channel.metadata && key in channel.metadata;

          if (!usersChanged && !channelHasKey) return channel;
          anyChange = true;

          const result = { ...channel };
          if (usersChanged) result.users = updatedUsers;
          if (channelHasKey && channel.metadata) {
            const { [key]: _, ...rest } = channel.metadata;
            result.metadata = rest;
          }
          return result;
        });

        if (!anyChange) return server;
        return { ...server, channels: updatedChannels };
      });

      // currentUser is a denormalized copy — update it separately from the servers loop
      let updatedCurrentUser = state.currentUser;
      if (
        isCurrentUserOf(
          state.currentUser,
          ircClient.getCurrentUser(serverId),
        ) &&
        state.currentUser?.metadata &&
        key in state.currentUser.metadata &&
        state.currentUser.username?.toLowerCase() ===
          resolvedTarget.toLowerCase()
      ) {
        const { [key]: _, ...rest } = state.currentUser.metadata;
        updatedCurrentUser = { ...state.currentUser, metadata: rest };
        anyChange = true;
      }

      let updatedChannelMetadataCache = state.channelMetadataCache;
      if (ircClient.isChannel(serverId, resolvedTarget)) {
        const serverCache = state.channelMetadataCache[serverId];
        if (serverCache?.[resolvedTarget]) {
          const channelCache = { ...serverCache[resolvedTarget] };
          if (key === "avatar") channelCache.avatar = undefined;
          else if (key === "display-name") channelCache.displayName = undefined;
          updatedChannelMetadataCache = {
            ...state.channelMetadataCache,
            [serverId]: { ...serverCache, [resolvedTarget]: channelCache },
          };
          anyChange = true;
        }
      }

      if (!anyChange) return {};
      return {
        servers: updatedServers,
        currentUser: updatedCurrentUser,
        channelMetadataCache: updatedChannelMetadataCache,
        metadataChangeCounter: state.metadataChangeCounter + 1,
      };
    });
  });

  ircClient.on("METADATA_SUBOK", ({ serverId, keys }) => {
    // Update subscriptions
    store.setState((state) => {
      const currentSubs = state.metadataSubscriptions[serverId] || [];
      const newSubs = [...new Set([...currentSubs, ...keys])];
      return {
        metadataSubscriptions: {
          ...state.metadataSubscriptions,
          [serverId]: newSubs,
        },
      };
    });
  });

  ircClient.on("METADATA_UNSUBOK", ({ serverId, keys }) => {
    // Update subscriptions
    store.setState((state) => {
      const currentSubs = state.metadataSubscriptions[serverId] || [];
      const newSubs = currentSubs.filter((k) => !keys.includes(k));
      return {
        metadataSubscriptions: {
          ...state.metadataSubscriptions,
          [serverId]: newSubs,
        },
      };
    });
  });

  ircClient.on("METADATA_SUBS", ({ serverId, keys }) => {
    // Set all subscriptions
    store.setState((state) => ({
      metadataSubscriptions: {
        ...state.metadataSubscriptions,
        [serverId]: keys,
      },
    }));
  });

  // A request that ends without a value leaves the queue too, so the channel
  // browser can ask again later.
  const dropFromFetchQueue = (serverId: string, target: string | undefined) => {
    if (
      !target ||
      !store.getState().channelMetadataFetchQueue[serverId]?.has(target)
    )
      return;
    store.setState((state) => {
      const queue = new Set(state.channelMetadataFetchQueue[serverId]);
      queue.delete(target);
      return {
        channelMetadataFetchQueue: {
          ...state.channelMetadataFetchQueue,
          [serverId]: queue,
        },
      };
    });
  };

  // A channel without the key is an answer too, so it counts as fetched and
  // waits out the same cache time as one with a value.
  ircClient.on("METADATA_KEYNOTSET", ({ serverId, target }) => {
    if (!store.getState().channelMetadataFetchQueue[serverId]?.has(target))
      return;
    dropFromFetchQueue(serverId, target);
    store.setState((state) => {
      const cache = state.channelMetadataCache[serverId] ?? {};
      return {
        channelMetadataCache: {
          ...state.channelMetadataCache,
          [serverId]: {
            ...cache,
            [target]: { ...cache[target], fetchedAt: Date.now() },
          },
        },
      };
    });
  });

  ircClient.on(
    "METADATA_FAIL",
    ({ serverId, code, target, key, retryAfter }) => {
      dropFromFetchQueue(serverId, target);
      console.error(`METADATA failed: ${code}`, { target, key, retryAfter });
    },
  );
}
