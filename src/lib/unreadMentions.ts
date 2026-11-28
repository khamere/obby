// One rule for what counts as unread, shared by every place that marks it:
// the chat row, the server list, the window title and the tray. A mark drawn
// from its own rule ends up lit with nothing beside it to say where it came from.

import type { Server } from "../types";
import { isServerMuted } from "./mutes";

export type UnreadLevel = "none" | "unread" | "mention";

interface MentionState {
  isMentioned: boolean;
  mentionCount?: number;
}

export function hasUnreadMention(buffer: MentionState): boolean {
  return buffer.isMentioned && (buffer.mentionCount ?? 0) > 0;
}

/** What a server shows as unread across its chats. A muted server shows nothing. */
export function serverUnread(server: Server): {
  unread: number;
  mentions: number;
} {
  let unread = 0;
  let mentions = 0;
  if (isServerMuted(server.id)) return { unread, mentions };
  for (const chat of [...server.channels, ...(server.privateChats ?? [])]) {
    unread += chat.unreadCount;
    if (hasUnreadMention(chat)) mentions += chat.mentionCount ?? 0;
  }
  return { unread, mentions };
}

export function unreadTotals(servers: Server[]): {
  unread: number;
  mentions: number;
} {
  let unread = 0;
  let mentions = 0;
  for (const server of servers)
    for (const chat of [...server.channels, ...(server.privateChats ?? [])]) {
      unread += chat.unreadCount;
      mentions += chat.mentionCount ?? 0;
    }
  return { unread, mentions };
}

export function unreadLevel(unread: number, mentions: number): UnreadLevel {
  if (mentions > 0) return "mention";
  return unread > 0 ? "unread" : "none";
}
