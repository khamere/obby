import { parseServerTime } from "../irc/utils";
import { parseMessageTags } from "../ircUtils";
import { stripIrcFormatting } from "../messageFormatter";

export const OWN_LINE_TAG = "obby-own";
const MIN_TERM = 2;
const MAX_TERM = 32;
const WORD = /[\p{L}\p{N}]+/gu;
const NO_SPACE_SCRIPTS = "\\p{scx=Han}\\p{scx=Hiragana}\\p{scx=Katakana}";
const NO_SPACE_CHAR = new RegExp(`[${NO_SPACE_SCRIPTS}]`, "u");
const NO_SPACE_PART = new RegExp(
  `[${NO_SPACE_SCRIPTS}]+|[^${NO_SPACE_SCRIPTS}]+`,
  "gu",
);
const LINK = /https?:\/\/\S/i;
const NICK_CHAR = "[\\p{L}\\p{N}_\\-\\[\\]\\\\^{}|`]";
const CTCP_ACTION = "\x01ACTION";

export interface SearchFields {
  nick: string;
  text: string;
  hasLink: boolean;
  isOwn: boolean;
  replyTo?: string;
}

export function stripTags(line: string): string {
  return line.startsWith("@") ? line.slice(line.indexOf(" ") + 1) : line;
}

export function trailingOf(line: string): string {
  let rest = stripTags(line);
  if (rest.startsWith(":")) rest = rest.slice(rest.indexOf(" ") + 1);
  const start = rest.indexOf(" :");
  if (start !== -1) return rest.slice(start + 2);
  // Servers drop the colon before a last parameter without spaces, so a
  // single word after the command and target is the text.
  const params = rest.split(" ").filter(Boolean);
  return params.length > 2 ? params[params.length - 1] : "";
}

export const containsLink = (text: string) => LINK.test(text);

function tagsOf(line: string): Record<string, string> {
  return line.startsWith("@")
    ? parseMessageTags(line.slice(0, line.indexOf(" ")))
    : {};
}

export function senderOf(line: string): string {
  const rest = stripTags(line);
  return rest.startsWith(":") ? rest.slice(1).split(/[! ]/)[0] : "";
}

function unwrapAction(body: string): string {
  if (!body.startsWith(CTCP_ACTION)) return body;
  const end =
    body.length > CTCP_ACTION.length && body.endsWith("\x01") ? -1 : undefined;
  return body.slice(CTCP_ACTION.length, end).replace(/^ /, "");
}

export const plainText = (body: string) =>
  stripIrcFormatting(unwrapAction(body));

// A multiline row is its BATCH start line, the inner lines and the BATCH end.
function bodyOf(lines: string[]): string {
  if (lines.length === 1) return trailingOf(lines[0]);
  return lines.slice(1, -1).reduce((body, line, index) => {
    const isConcat = tagsOf(line)["draft/multiline-concat"] !== undefined;
    const separator = index === 0 || isConcat ? "" : "\n";
    return `${body}${separator}${trailingOf(line)}`;
  }, "");
}

export function searchFieldsOf(raw: string): SearchFields {
  const lines = raw.split("\r\n");
  const tags = tagsOf(lines[0]);
  const text = plainText(bodyOf(lines));
  const replyTo = tags["+draft/reply"] ?? tags["+reply"];
  return {
    nick: senderOf(lines[0]),
    text,
    hasLink: containsLink(text),
    isOwn: tags[OWN_LINE_TAG] === "1",
    ...(replyTo ? { replyTo } : {}),
  };
}

export const hasNoSpaceScript = (text: string) => NO_SPACE_CHAR.test(text);

let segmenter: Intl.Segmenter | null | undefined;

function wordSegmenter(): Intl.Segmenter | null {
  if (segmenter === undefined)
    segmenter =
      typeof Intl.Segmenter === "function"
        ? new Intl.Segmenter(undefined, { granularity: "word" })
        : null;
  return segmenter;
}

// Each character pair, plus the last character so a search for it alone
// still finds the run.
function charPairsOf(part: string): string[] {
  const chars = [...part];
  if (chars.length < 2) return chars;
  const pairs = chars.slice(1).map((char, index) => chars[index] + char);
  return [...pairs, chars[chars.length - 1]];
}

// Chinese and Japanese write words without spaces between them, so we split
// such runs into dictionary words, or into character pairs where the browser
// has no word segmenter.
function splitRun(run: string): string[] {
  if (!hasNoSpaceScript(run)) return [run];
  const words = wordSegmenter();
  if (words)
    return [...words.segment(run)]
      .filter((part) => part.isWordLike)
      .map((part) => part.segment);
  return (run.match(NO_SPACE_PART) ?? []).flatMap((part) =>
    hasNoSpaceScript(part) ? charPairsOf(part) : [part],
  );
}

const wordsOf = (text: string): string[] =>
  (text.toLowerCase().match(WORD) ?? []).flatMap(splitRun);

const longEnough = (words: string[]) => [
  ...new Set(words.filter((word) => word.length >= MIN_TERM)),
];

// We index only the start of a long word (a hash, an id), so a lookup finds
// every word sharing that start and matchesTerms checks the whole word.
export const indexTermOf = (word: string) => word.slice(0, MAX_TERM);

export function termsOf(text: string): string[] {
  return [...new Set(longEnough(wordsOf(text)).map(indexTermOf))];
}

export interface QueryTerms {
  exact: string[];
  prefix?: string;
  runs?: string[];
}

// Every word must match and the last one may still be half typed. A Chinese
// or Japanese run must also appear in the text as typed.
export function queryTermsOf(text: string): QueryTerms {
  const runs = (text.toLowerCase().match(WORD) ?? []).filter(hasNoSpaceScript);
  const words = wordsOf(text);
  const prefix = words.pop();
  const exact = longEnough(words);
  return {
    exact,
    ...(prefix ? { prefix } : {}),
    ...(runs.length ? { runs } : {}),
  };
}

// The index holds no word shorter than MIN_TERM, so a shorter half-typed word
// is only checked on the rows other filters find. A Chinese or Japanese word
// still being typed splits differently from the whole word, so it drives the
// lookup only when the query has no other word.
export function isIndexedPrefix({ exact, prefix }: QueryTerms): boolean {
  if (!prefix || prefix.length < MIN_TERM) return false;
  return exact.length === 0 || !hasNoSpaceScript(prefix);
}

export function matchesTerms(text: string, query: QueryTerms): boolean {
  if (!query.prefix) return true;
  const words = wordsOf(text);
  const prefix = query.prefix;
  const lower = text.toLowerCase();
  const isRunChecked = hasNoSpaceScript(prefix) && !isIndexedPrefix(query);
  return (
    query.exact.every((term) => words.includes(term)) &&
    (isRunChecked || words.some((word) => word.startsWith(prefix))) &&
    (query.runs ?? []).every((run) => lower.includes(run))
  );
}

export function mentionsNick(text: string, nick: string): boolean {
  const escaped = nick.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`(?<!${NICK_CHAR})@?${escaped}(?!${NICK_CHAR})`, "iu").test(
    text,
  );
}

const TIME_TAG = "time=";

export const isTimeTag = (tag: string) => tag.split("=")[0] === "time";

export function splitTags(line: string): { tags: string[]; rest: string } {
  if (!line.startsWith("@")) return { tags: [], rest: line };
  const space = line.indexOf(" ");
  return {
    tags: line.slice(1, space).split(";").filter(Boolean),
    rest: line.slice(space + 1),
  };
}

// The server's time for a line, or NaN when the line carries none, more than one, or one that is no server time.
export function serverTimeOf(tags: string[]): number {
  const timeTags = tags.filter(isTimeTag);
  return timeTags.length === 1 && timeTags[0].startsWith(TIME_TAG)
    ? parseServerTime(timeTags[0].slice(TIME_TAG.length))
    : Number.NaN;
}
