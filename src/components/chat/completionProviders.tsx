import { t } from "@lingui/core/macro";
import { Trans } from "@lingui/react/macro";
import { useCallback, useMemo, useRef, useState } from "react";
import type {
  CompletionProvider,
  CompletionRange,
} from "../../hooks/useCompletion";
import { botPriority } from "../../lib/botPriority";
import {
  formatOptions,
  getClientCommands,
  getOperCommands,
} from "../../lib/clientCommands";
import type { ResolvedShortcode } from "../../lib/customEmoji";
import { rankEmojis } from "../../lib/emojiSearch";
import type {
  BotCommandOption,
  Channel,
  Message,
  Server,
  User,
} from "../../types";

const MAX_EMOJIS = 10;
const MAX_SLASH_COMMANDS = 10;
const CYCLE_KEYS = ["Tab"];
const LIST_ACCEPT_KEYS = ["Tab", "Enter"];
const EMOJI_CLOSE_KEYS = ["Escape", " "];

// Someone who writes through a bridge bot and so has no nick in the channel.
export interface BridgedSender {
  name: string;
  via: string;
}

export type NickCandidate = User & { bridgedVia?: string };

export const NO_BRIDGED_SENDERS: readonly BridgedSender[] = [];
const MAX_BRIDGED_SENDERS = 50;

// We read the names off the chat's loaded lines, newest first, so the people
// talking now are the ones we offer.
export function bridgedSenders(
  messages: readonly Message[],
  limit = MAX_BRIDGED_SENDERS,
): readonly BridgedSender[] {
  const found: BridgedSender[] = [];
  const seen = new Set<string>();
  for (let i = messages.length - 1; i >= 0 && found.length < limit; i--) {
    const { userId, bridgedVia, displayNick } = messages[i];
    // A name that starts with "/" would be sent as a command at the start of a line.
    if (!bridgedVia || displayNick || userId.startsWith("/")) continue;
    const key = userId.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    found.push({ name: userId, via: bridgedVia });
  }
  return found.length > 0 ? found : NO_BRIDGED_SENDERS;
}

export function ViaLabel({ via }: { via: string }) {
  return (
    <span className="row-meta shrink-0 max-w-[50%] truncate">
      <Trans>via {via}</Trans>
    </span>
  );
}

// IRC convention: "nick: " addresses someone at the start of a line. We add
// no space before text that already starts with one.
export function addressNick(
  username: string,
  before: string,
  after: string,
): string {
  const named = before.trim() ? username : `${username}:`;
  return /^\s/.test(after) ? named : `${named} `;
}

export interface MentionSlot {
  start: number;
  end: number;
  // A space that keeps the nick apart from the word before the caret.
  lead: string;
  // Whether an @ typed before the caret already marks the mention.
  afterAt: boolean;
}

// A nick picked from the @ list completes an @word typed before the caret, or
// goes in at the caret as a word of its own.
export function mentionSlot(
  text: string,
  start: number,
  end = start,
): MentionSlot {
  const before = text.slice(0, start);
  const typed = /(?:^|\s)@([^\s@]*)$/.exec(before);
  if (typed)
    return { start: start - typed[1].length, end, lead: "", afterAt: true };
  const lead = before === "" || /\s$/.test(before) ? "" : " ";
  return { start, end, lead, afterAt: false };
}

// We complete past an @ or an opening mark that no nick or channel name can start with.
function typedName(text: string, caret: number): string {
  const word = text.slice(0, caret).split(/\s+/).pop() ?? "";
  return word.replace(/^[@("'<]+/, "");
}

function byUsername(a: User, b: User): number {
  return a.username.toLowerCase().localeCompare(b.username.toLowerCase());
}

export function nickProvider(
  users: readonly User[],
  bridged: readonly BridgedSender[] = NO_BRIDGED_SENDERS,
): CompletionProvider<NickCandidate> {
  let webNames: NickCandidate[] = [];
  if (bridged.length > 0) {
    // A member's own row stands for a bridged name spelled the same.
    const memberNicks = new Set(users.map((u) => u.username.toLowerCase()));
    webNames = bridged
      .filter(({ name }) => !memberNicks.has(name.toLowerCase()))
      .map(({ name, via }) => ({
        id: `bridged:${name.toLowerCase()}`,
        username: name,
        isOnline: false,
        bridgedVia: via,
      }))
      .sort(byUsername);
  }
  return {
    title: <Trans>Members</Trans>,
    manual: true,
    quietFirstStep: true,
    cycleKeys: CYCLE_KEYS,
    match: (text, caret) => {
      const query = typedName(text, caret);
      return query ? { query, start: caret - query.length, end: caret } : null;
    },
    getItems: (query) => {
      const needle = query.toLowerCase();
      const isOffered = (user: User) => {
        const name = user.username.toLowerCase();
        return name.startsWith(needle) && name !== needle;
      };
      const members: NickCandidate[] = users.filter(isOffered).sort(byUsername);
      return members.concat(webNames.filter(isOffered));
    },
    getKey: (user) => user.id,
    renderItem: (user) => (
      <>
        <span className="w-6 h-6 rounded-full bg-discord-dark-400 flex items-center justify-center text-xs text-discord-text-strong shrink-0">
          {user.username.charAt(0).toUpperCase()}
        </span>
        <span className="flex-1 min-w-0 truncate">{user.username}</span>
        {user.bridgedVia && <ViaLabel via={user.bridgedVia} />}
        {user.isOnline && (
          <span className="w-2 h-2 rounded-full bg-discord-green shrink-0" />
        )}
      </>
    ),
    accept: (user, range, text) =>
      addressNick(
        user.username,
        text.slice(0, range.start),
        text.slice(range.end),
      ),
  };
}

// Touch keyboards have no Tab, so we open the nick list as soon as a name follows an @.
export function typedMentionProvider(
  nicks: CompletionProvider<NickCandidate>,
): CompletionProvider<NickCandidate> {
  return {
    ...nicks,
    manual: false,
    quietFirstStep: false,
    cycleKeys: undefined,
    acceptKeys: LIST_ACCEPT_KEYS,
    match: (text, caret) => {
      const typed = /(?:^|\s)@([^\s@]+)$/.exec(text.slice(0, caret));
      if (!typed) return null;
      const query = typed[1];
      return { query, start: caret - query.length, end: caret };
    },
  };
}

export function channelProvider(
  names: readonly string[],
  isChannel: (name: string) => boolean,
): CompletionProvider<string> {
  const candidates = (query: string) => {
    const needle = query.toLowerCase();
    return names
      .filter((name) => {
        const lower = name.toLowerCase();
        return lower.startsWith(needle) && lower !== needle;
      })
      .sort((a, b) => a.toLowerCase().localeCompare(b.toLowerCase()));
  };
  return {
    title: <Trans>Channels</Trans>,
    manual: true,
    quietFirstStep: true,
    cycleKeys: CYCLE_KEYS,
    // A nick may start with a channel prefix such as ^, so we pass on a word no channel name continues.
    match: (text, caret) => {
      const query = typedName(text, caret);
      return isChannel(query) && candidates(query).length > 0
        ? { query, start: caret - query.length, end: caret }
        : null;
    },
    getItems: candidates,
    getKey: (name) => name,
    renderItem: (name) => (
      <span className="flex-1 min-w-0 truncate">{name}</span>
    ),
    accept: (name, range, text) =>
      /^\s/.test(text.slice(range.end)) ? name : `${name} `,
  };
}

export interface EmojiItem {
  unified: string;
  short_names: string[];
  keywords?: string[];
  category: string;
  // A custom pack entry holds `:shortcode:` so the message renderer resolves
  // it through the pack's trusted image URL.
  emoji: string;
  imageUrl?: string;
}

interface RawEmojiData {
  unified: string;
  short_names: string[];
  category: string;
  keywords: string[];
}

function toEmojiItem(raw: RawEmojiData): EmojiItem {
  return {
    unified: raw.unified,
    short_names: raw.short_names,
    keywords: raw.keywords,
    category: raw.category,
    emoji: String.fromCodePoint(
      ...raw.unified.split("-").map((hex) => Number.parseInt(hex, 16)),
    ),
  };
}

// Custom pack shortcodes shadow Unicode emoji of the same name, since a
// network pack usually means to override them. We fetch the Unicode list only
// when `load` is called, so a reader who never types a shortcode never downloads it.
export function useEmojiItems(customShortcodes: readonly ResolvedShortcode[]): {
  items: EmojiItem[];
  load: () => void;
} {
  const [unicodeEmoji, setUnicodeEmoji] = useState<EmojiItem[]>([]);
  const isRequestedRef = useRef(false);
  const load = useCallback(() => {
    if (isRequestedRef.current) return;
    isRequestedRef.current = true;
    import("virtual:emoji-slim").then(
      (m) => setUnicodeEmoji((m.default as RawEmojiData[]).map(toEmojiItem)),
      () => {
        isRequestedRef.current = false;
      },
    );
  }, []);

  const items = useMemo(() => {
    const custom = customShortcodes.map((sc) => ({
      unified: `custom-${sc.packId}-${sc.shortcode}`,
      short_names: [sc.shortcode],
      category: "Custom",
      emoji: `:${sc.shortcode}:`,
      imageUrl: sc.url,
    }));
    const customNames = new Set(
      custom.map((e) => e.short_names[0].toLowerCase()),
    );
    return [
      ...custom,
      ...unicodeEmoji.filter(
        (u) => !u.short_names.some((n) => customNames.has(n.toLowerCase())),
      ),
    ];
  }, [customShortcodes, unicodeEmoji]);
  return { items, load };
}

// We start a shortcode only after a non-word character, so times like 12:30 stay text.
export function matchEmojiShortcode(
  text: string,
  caret: number,
): CompletionRange | null {
  const found = /(?:^|[^\w:]):([\w+-]*)$/.exec(text.slice(0, caret));
  if (!found) return null;
  const start = caret - found[1].length - 1;
  return { query: found[1], start, end: caret };
}

export function emojiProvider(
  emojis: readonly EmojiItem[],
): CompletionProvider<EmojiItem> {
  return {
    title: <Trans>Emojis</Trans>,
    manual: true,
    cycleKeys: CYCLE_KEYS,
    closeKeys: EMOJI_CLOSE_KEYS,
    match: matchEmojiShortcode,
    getItems: (query) => rankEmojis(emojis, query, MAX_EMOJIS),
    getKey: (item) => item.unified,
    renderItem: (item) => (
      <>
        <span className="w-6 h-6 shrink-0 flex items-center justify-center text-xl">
          {item.imageUrl ? (
            <img
              src={item.imageUrl}
              alt={`:${item.short_names[0]}:`}
              className="max-w-full max-h-full object-contain"
              loading="lazy"
              decoding="async"
            />
          ) : (
            item.emoji
          )}
        </span>
        <span className="flex-1 min-w-0 flex flex-col">
          <span className="truncate">:{item.short_names[0]}:</span>
          {item.short_names.length > 1 && (
            <span className="row-meta truncate">
              :{item.short_names.slice(1, 3).join(": :")}:
            </span>
          )}
        </span>
        <span className="row-meta shrink-0 capitalize">{item.category}</span>
      </>
    ),
    accept: (item) => item.emoji,
  };
}

export type SlashSuggestionSource =
  | { kind: "client" }
  | { kind: "server" }
  | { kind: "bot"; botNick: string; scope?: "channel" | "server" };

export interface SlashSuggestion {
  name: string;
  description?: string;
  options?: BotCommandOption[];
  source: SlashSuggestionSource;
}

// A leading "//" sends a literal slash, and a space ends the command name.
export function getActiveSlashQuery(
  inputValue: string,
  cursorPosition: number,
): string | null {
  if (!inputValue.startsWith("/") || inputValue.startsWith("//")) return null;
  const beforeCursor = inputValue.slice(0, cursorPosition);
  if (beforeCursor.includes(" ")) return null;
  return beforeCursor.slice(1).toLowerCase();
}

// `/name ` or `/name@bot ` with the caret after the space names the bot
// command the user wants to fill in. A bare name goes to the first bot listed,
// since slashSuggestions lists bots in the order they answer.
export function typedBotCommand(
  inputValue: string,
  cursorPosition: number,
  suggestions: readonly SlashSuggestion[],
): (SlashSuggestion & { source: { kind: "bot" } }) | null {
  const match = /^\/([^\s/@]+)(?:@(\S+))? $/.exec(inputValue);
  if (!match || cursorPosition !== inputValue.length) return null;
  const name = match[1].toLowerCase();
  const bot = match[2]?.toLowerCase();
  const named = suggestions.filter((s) => s.name.toLowerCase() === name);
  if (named.some((s) => s.source.kind === "client")) return null;
  if (!bot && named.some((s) => s.source.kind === "server")) return null;
  const bots = named.filter(
    (s): s is SlashSuggestion & { source: { kind: "bot" } } =>
      s.source.kind === "bot" &&
      (!bot || s.source.botNick.toLowerCase() === bot),
  );
  return bots[0] ?? null;
}

function sourceLabel(source: SlashSuggestionSource): {
  label: string;
  title: string;
} {
  switch (source.kind) {
    case "client":
      return { label: t`client`, title: t`Command run by Obby` };
    case "server":
      return {
        label: t`server`,
        title: t`Command provided by the IRC server`,
      };
    case "bot":
      return {
        label: `@${source.botNick}`,
        title:
          source.scope === "server"
            ? t`Server-wide bot, reachable from any channel`
            : t`Bot in this channel`,
      };
  }
}

// Client commands come first because they own their names, then the server's
// cmdslist, then bot schemas by botPriority. A bare `/cmd` runs the first of
// these, so a bot behind it is picked as `/cmd@bot`.
export function slashSuggestions(
  server: Server | undefined,
  channel: Channel | undefined,
  isIrcOp = false,
): SlashSuggestion[] {
  const suggestions: SlashSuggestion[] = [];
  const seen = new Set<string>();

  for (const c of getClientCommands(!!channel)) {
    if (c.scope === "channel-only" && !channel) continue;
    suggestions.push({
      name: c.name,
      description: c.description,
      options: c.options,
      source: { kind: "client" },
    });
    seen.add(c.name.toLowerCase());
  }

  if (isIrcOp) {
    for (const c of getOperCommands()) {
      if (seen.has(c.name)) continue;
      suggestions.push({
        name: c.name,
        description: c.description,
        options: c.options,
        source: { kind: "server" },
      });
      seen.add(c.name);
    }
  }

  for (const name of server?.cmdsAvailable ?? []) {
    if (seen.has(name.toLowerCase())) continue;
    suggestions.push({ name, source: { kind: "server" } });
  }

  if (server?.botCommands) {
    const channelNicks = new Set(
      channel?.users.map((u) => u.username.toLowerCase()) ?? [],
    );
    const byPriority = Object.entries(server.botCommands).sort(
      ([a], [b]) =>
        botPriority(server.bots?.[a]) - botPriority(server.bots?.[b]),
    );
    for (const [botNick, list] of byPriority) {
      const scope = server.bots?.[botNick]?.scope ?? "channel";
      if (scope === "channel" && !channelNicks.has(botNick.toLowerCase()))
        continue;
      for (const c of list) {
        suggestions.push({
          name: c.name,
          description: c.description,
          options: c.options,
          source: { kind: "bot", botNick, scope },
        });
      }
    }
  }
  return suggestions;
}

export function slashProvider(
  commands: readonly SlashSuggestion[],
  onPickWithOptions: (suggestion: SlashSuggestion) => void,
): CompletionProvider<SlashSuggestion> {
  return {
    title: <Trans>Slash commands</Trans>,
    acceptKeys: LIST_ACCEPT_KEYS,
    match: (text, caret) => {
      const query = getActiveSlashQuery(text, caret);
      return query === null ? null : { query, start: 0, end: text.length };
    },
    getItems: (query) =>
      commands
        .filter((c) => c.name.toLowerCase().startsWith(query))
        .slice(0, MAX_SLASH_COMMANDS),
    // A name typed in full runs on Enter when it needs nothing more, so
    // argument-less server commands like REHASH reach the server.
    isComplete: (query, items) => {
      const named = items.find((c) => c.name.toLowerCase() === query);
      if (!named) return false;
      if (named.source.kind === "bot") return !named.options?.length;
      return !named.options?.some((o) => o.required);
    },
    getKey: (cmd) =>
      `${cmd.source.kind}:${cmd.source.kind === "bot" ? cmd.source.botNick : ""}:${cmd.name}`,
    renderItem: (cmd) => {
      const signature = formatOptions(cmd.options);
      const source = sourceLabel(cmd.source);
      return (
        <span className="flex-1 min-w-0 flex flex-col gap-0.5 [[data-compact]_&]:flex-row [[data-compact]_&]:items-baseline [[data-compact]_&]:gap-2">
          <span className="flex items-baseline gap-2 min-w-0 [[data-compact]_&]:contents">
            <span className="truncate [[data-compact]_&]:shrink-0 [[data-compact]_&]:font-semibold">
              /{cmd.name}
            </span>
            {signature && (
              <span className="row-meta truncate [[data-compact]_&]:shrink-0">
                {signature}
              </span>
            )}
            <span
              className={`ml-auto shrink-0 [[data-compact]_&]:order-last ${
                cmd.source.kind === "server"
                  ? "rounded px-1.5 text-[11px] font-semibold uppercase bg-discord-primary text-white"
                  : "row-meta"
              }`}
              title={source.title}
            >
              {source.label}
            </span>
          </span>
          {cmd.description && (
            <span className="row-meta truncate [[data-compact]_&]:flex-1 [[data-compact]_&]:min-w-0">
              {cmd.description}
            </span>
          )}
        </span>
      );
    },
    accept: (cmd) => {
      if (cmd.source.kind !== "bot") return `/${cmd.name} `;
      if (cmd.options?.length) {
        onPickWithOptions(cmd);
        return;
      }
      return `/${cmd.name}@${cmd.source.botNick} `;
    },
  };
}
