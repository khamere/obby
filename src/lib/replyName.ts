import type { Message } from "../types";
import { opensCodeFence } from "./irc/multiline";
import { stripIrcFormatting } from "./messageFormatter";
import { isWhisper } from "./messageGrouping";
import { findAddressedName } from "./notifications";

// We drop control characters from the name, since a line holding a NUL never leaves the client and the rest act as formatting.
// biome-ignore lint/suspicious/noControlCharactersInRegex: matching them is the point
const CONTROL_CHARACTERS = /[\u0000-\u001f\u007f]/g;

// We read a letter of any script beside the name as part of a longer word, since a site name is not limited to IRC nick characters.
const WORD_CHARACTER = /[\p{L}\p{N}]/u;

/**
 * The name a plain channel reply to `replyTo` starts with, or null for none.
 * A reader on a bridged website sees no reply link, and a line without a msgid
 * has none to carry, so there we name the person we answer.
 */
export function replyNameFor(
  replyTo: Message | null,
  ownNick?: string,
): string | null {
  if (!replyTo) return null;
  if (replyTo.msgid && !replyTo.bridgedVia) return null;
  if (isWhisper(replyTo)) return null;
  const name = (replyTo.userId ?? "").replace(CONTROL_CHARACTERS, "");
  if (!name || name.toLowerCase() === ownNick?.toLowerCase()) return null;
  return name;
}

/** `text` as sent in reply to `replyTo`: with the name in front, unless the text already opens with it. */
export function withReplyName(
  text: string,
  replyTo: Message | null,
  ownNick?: string,
): string {
  const name = replyNameFor(replyTo, ownNick);
  if (!name) return text;
  const body = text.trimStart();
  const plain = stripIrcFormatting(body);
  const typed = [name, replyTo?.displayNick].some((known) => {
    if (!known) return false;
    const at = findAddressedName(plain, known);
    if (at !== 0 && at !== 1) return false;
    const around = `${plain[at - 1] ?? ""}${plain[at + known.trim().length] ?? ""}`;
    return !WORD_CHARACTER.test(around);
  });
  if (typed) return text;
  const firstLine = body.split(/[\r\n]/, 1)[0];
  // We give the name a line of its own, since a fence opens a code block only at the start of a line.
  if (firstLine.length < body.length && opensCodeFence(firstLine))
    return `${name}:\n${body}`;
  return `${name}: ${body}`;
}
