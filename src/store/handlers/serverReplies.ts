import { v4 as uuidv4 } from "uuid";
import type { StoreApi } from "zustand";
import ircClient from "../../lib/ircClient";
import { makeLabel, withLabel } from "../../lib/labeledResponse";
import type { Message } from "../../types";
import { messageTime } from "../helpers";
import type { AppState } from "../index";

export const SERVER_NOTICES_ID = "server-notices";

export interface ServerReply {
  serverId: string;
  type: "fail" | "warn" | "note";
  command: string;
  code: string;
  message: string;
  target?: string;
  context?: string[];
}

const REPLY_TYPES = { fail: "FAIL", warn: "WARN", note: "NOTE" } as const;

function replyMessage(
  reply: ServerReply,
  channelId: string,
  timestamp: Date,
): Message {
  const { serverId, type, command, code, message, target, context } = reply;
  return {
    id: uuidv4(),
    type: "standard-reply",
    content: message,
    timestamp,
    userId: "system",
    channelId,
    serverId,
    reactions: [],
    replyMessage: null,
    mentioned: [],
    standardReplyType: REPLY_TYPES[type],
    standardReplyCommand: command,
    standardReplyCode: code,
    standardReplyTarget: target,
    standardReplyContext: context,
    standardReplyMessage: message,
  };
}

/** Files a server reply under the server's notices and counts problems the
 *  user has not looked at yet. */
export function reportServerReply(
  store: StoreApi<AppState>,
  reply: ServerReply,
): void {
  const { serverId, type } = reply;
  if (type !== "note")
    store.setState((s) => ({
      serverAlerts: {
        ...s.serverAlerts,
        [serverId]: (s.serverAlerts[serverId] ?? 0) + 1,
      },
    }));
  store
    .getState()
    .addMessage(replyMessage(reply, SERVER_NOTICES_ID, new Date()));
}

/** Answers a command the user typed, in the chat where they typed it. The row
 *  goes below the chat's newest line even when the device clock runs behind
 *  the server's. */
export function showCommandReply(
  store: StoreApi<AppState>,
  reply: ServerReply,
  chatId: string,
): void {
  const key = `${reply.serverId}-${chatId}`;
  const newest = Math.max(
    0,
    ...(store.getState().messages[key] ?? []).map(messageTime),
  );
  store
    .getState()
    .addMessage(
      replyMessage(reply, chatId, new Date(Math.max(Date.now(), newest + 1))),
    );
}

interface TypedCommand {
  serverId: string;
  chatId: string;
  command: string;
}

// A command answers within moments, so we remember only the last few we sent.
const TYPED_COMMANDS_KEPT = 20;
const typedCommands = new Map<string, TypedCommand>();

/** The tags that label a command the user typed in a chat, so an error the
 *  server answers it with shows in that chat. Empty in Server Notices, which
 *  files every reply anyway, and when the server cannot label its answers. */
export function typedCommandTags(
  serverId: string,
  chatId: string,
  command: string,
): string {
  if (
    chatId === SERVER_NOTICES_ID ||
    !ircClient.hasCapability(serverId, "labeled-response") ||
    !ircClient.hasCapability(serverId, "batch")
  )
    return "";
  const label = makeLabel();
  typedCommands.set(label, {
    serverId,
    chatId,
    command: command.toUpperCase(),
  });
  for (const oldest of typedCommands.keys()) {
    if (typedCommands.size <= TYPED_COMMANDS_KEPT) break;
    typedCommands.delete(oldest);
  }
  return withLabel("", label);
}

// Server Notices keeps every reply, so the chat gets a copy of the error.
function showTypedCommandError(
  store: StoreApi<AppState>,
  serverId: string,
  label: string | undefined,
  code: string,
  message: string,
): void {
  const typed = label ? typedCommands.get(label) : undefined;
  if (typed?.serverId !== serverId) return;
  showCommandReply(
    store,
    { serverId, type: "fail", command: typed.command, code, message },
    typed.chatId,
  );
}

/** Shows an error in the chat where the user typed the command it answers,
 *  and clears a server's problem count whenever its notices are on screen,
 *  however the user got there. */
export function registerServerReplyHandlers(store: StoreApi<AppState>): void {
  ircClient.on("SERVER_REPLY", ({ serverId, numeric, text, label }) => {
    if (/^[45]\d\d$/.test(numeric))
      showTypedCommandError(store, serverId, label, numeric, text);
  });
  ircClient.on("FAIL", ({ serverId, code, message, label }) =>
    showTypedCommandError(store, serverId, label, code, message),
  );

  store.subscribe((state) => {
    const serverId = state.ui.selectedServerId;
    if (!serverId || !state.serverAlerts[serverId]) return;
    const isViewingNotices =
      state.ui.perServerSelections[serverId]?.selectedChannelId ===
        SERVER_NOTICES_ID &&
      (!state.ui.isNarrowView ||
        state.ui.mobileViewActiveColumn === "chatView");
    if (!isViewingNotices) return;
    store.setState({
      serverAlerts: { ...state.serverAlerts, [serverId]: 0 },
    });
  });
}
