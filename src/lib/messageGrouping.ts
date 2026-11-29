import type { Message } from "../types";
import { isUnprotectedMessage } from "./e2ee/messageFlags";
import { actionText } from "./messageProtocol";

// Consecutive messages from the same author within this window collapse under a
// single header/avatar.
export const GROUP_WINDOW_MS = 5 * 60 * 1000;

/** A private message shown inside a channel (the channel-context tag). */
export function isWhisper(message: Message): boolean {
  const tags = message.tags;
  return !!(
    tags?.["+channel-context"] ||
    tags?.["channel-context"] ||
    tags?.["+draft/channel-context"] ||
    tags?.["draft/channel-context"]
  );
}

// Whether a message starts a new visual group (avatar + name shown). Beyond the
// usual author and time-gap breaks, a change of kind (a notice after a message),
// a change in encryption protection and a change of the rank a line was sent to
// (`@#chan`) also break the group, so an unencrypted or rank-only run is always
// its own distinct block.
// Every whisper sits in its own bubble, so each one shows its sender, and an
// action always draws its own avatar, so the line after it needs a header. A line
// relayed by a shoutbox bridge never shares a header with a line from the IRC
// user of the same name, so the "via" marker heads every relayed run.
export function shouldShowMessageHeader(
  previous: Message | undefined,
  message: Message,
): boolean {
  return (
    isWhisper(message) ||
    previous?.type !== message.type ||
    (message.type !== "message" && message.type !== "notice") ||
    previous.userId !== message.userId ||
    actionText(previous.content) !== undefined ||
    actionText(message.content) !== undefined ||
    previous.bridgedVia !== message.bridgedVia ||
    previous.statusPrefix !== message.statusPrefix ||
    isUnprotectedMessage(previous) !== isUnprotectedMessage(message) ||
    new Date(message.timestamp).getTime() -
      new Date(previous.timestamp).getTime() >
      GROUP_WINDOW_MS
  );
}
