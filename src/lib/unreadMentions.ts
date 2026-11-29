// One rule for what counts as unread, shared by every place that marks it:
// the chat row, the server list, the window title and the tray. A mark drawn
// from its own rule ends up lit with nothing beside it to say where it came from.

import { plural } from "@lingui/core/macro";
import type { Server } from "../types";
import { isSilenced } from "./mutes";

export type UnreadLevel = "none" | "unread" | "mention";

interface MentionState {
  isMentioned: boolean;
  mentionCount?: number;
}

export function hasUnreadMention(buffer: MentionState): boolean {
  return buffer.isMentioned && (buffer.mentionCount ?? 0) > 0;
}

export function mentionCountLabel(count: number): string {
  return plural(count, { one: "# mention", other: "# mentions" });
}

export interface ShownUnread {
  unread: number;
  mentions: number;
}

type CountedChat = MentionState & { id: string; unreadCount: number } & (
    | { name: string }
    | { username: string }
  );

const NOTHING: ShownUnread = { unread: 0, mentions: 0 };

/** What a chat shows as unread. A muted chat, or a chat on a muted server,
 *  shows nothing and keeps its counts for when the mute ends. */
export function chatUnread(serverId: string, chat: CountedChat): ShownUnread {
  const mentions = hasUnreadMention(chat) ? (chat.mentionCount ?? 0) : 0;
  if (chat.unreadCount === 0 && mentions === 0) return NOTHING;
  const ref =
    "username" in chat
      ? { id: chat.id, kind: "dm" as const, name: chat.username }
      : { id: chat.id, kind: "channel" as const, name: chat.name };
  if (isSilenced(serverId, ref, true)) return NOTHING;
  return { unread: chat.unreadCount, mentions };
}

/** What a server shows as unread across its chats. */
export function serverUnread(server: Server): ShownUnread {
  let unread = 0;
  let mentions = 0;
  for (const chat of [...server.channels, ...(server.privateChats ?? [])]) {
    const shown = chatUnread(server.id, chat);
    unread += shown.unread;
    mentions += shown.mentions;
  }
  return { unread, mentions };
}

export function unreadTotals(servers: Server[]): ShownUnread {
  let unread = 0;
  let mentions = 0;
  for (const server of servers) {
    const shown = serverUnread(server);
    unread += shown.unread;
    mentions += shown.mentions;
  }
  return { unread, mentions };
}

export function unreadLevel(unread: number, mentions: number): UnreadLevel {
  if (mentions > 0) return "mention";
  return unread > 0 ? "unread" : "none";
}
