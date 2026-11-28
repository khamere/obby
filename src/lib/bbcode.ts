import { ircColors, makeUrlRegex } from "./ircUtils";
import { IRC_FORMATTING_CODES, stripIrcFormatting } from "./messageFormatter";

// Some shoutbox bridges relay a post exactly as it was typed on the site,
// BBCode included. We turn the common tags into the IRC formatting codes chat
// already draws, and an [url] or [img] into its address as plain text, so the
// link detector, the external-link dialog and the media trust check stay the
// only things that turn an address into a link or a preview.
//
// A tag converts only as part of a balanced pair; everything else stays as
// typed. Output is never longer than the input, and the whole line is kept as
// it came when the result would show nothing or would contain markdown link
// syntax, so tags can never hide an address behind other words.

export const MAX_BBCODE_CHARS = 2048;

type TagName = "b" | "i" | "u" | "s" | "color" | "url" | "img";
type StyleName = "b" | "i" | "u" | "s";

interface Token {
  start: number;
  end: number;
  close: boolean;
  name: TagName;
  value?: string;
  partner: number;
  literal: boolean;
}

interface Part {
  kind: "text" | "code" | "addr";
  s: string;
}

const TAG_RE = /\[(\/?)(b|i|u|s|color|url|img)(?:=([^\][]*))?\]/gi;

const STYLE_CODES: Record<StyleName, string> = {
  b: IRC_FORMATTING_CODES.bold,
  i: IRC_FORMATTING_CODES.italic,
  u: IRC_FORMATTING_CODES.underline,
  s: IRC_FORMATTING_CODES.strikethrough,
};

// The empty bold pair ends a colour code, so a following ",5" or digit is
// text, and a name right after the colour is still read as a name.
const COLOUR_END = `${IRC_FORMATTING_CODES.bold}${IRC_FORMATTING_CODES.bold}`;

const COLOUR_NAMES: Record<string, string> = {
  black: "000000",
  white: "ffffff",
  red: "ff0000",
  green: "008000",
  blue: "0000ff",
  yellow: "ffff00",
  orange: "ffa500",
  purple: "800080",
  pink: "ffc0cb",
  brown: "a52a2a",
  gray: "808080",
  grey: "808080",
  silver: "c0c0c0",
  cyan: "00ffff",
  aqua: "00ffff",
  magenta: "ff00ff",
  fuchsia: "ff00ff",
  lime: "00ff00",
  teal: "008080",
  navy: "000080",
  maroon: "800000",
  olive: "808000",
  gold: "ffd700",
};

const PALETTE_SIZE = 99;

function rgbOf(hex: string): [number, number, number] {
  const n = Number.parseInt(hex, 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function nearestIrcColour(hex: string): number {
  const [r, g, b] = rgbOf(hex);
  let best = 0;
  let bestDistance = Number.POSITIVE_INFINITY;
  for (let i = 0; i < PALETTE_SIZE && i < ircColors.length; i++) {
    const [pr, pg, pb] = rgbOf(ircColors[i].slice(1));
    const distance = (r - pr) ** 2 + (g - pg) ** 2 + (b - pb) ** 2;
    if (distance < bestDistance) {
      best = i;
      bestDistance = distance;
    }
  }
  return best;
}

function parseColour(value: string): number | null {
  const v = value.toLowerCase();
  if (Object.hasOwn(COLOUR_NAMES, v)) return nearestIrcColour(COLOUR_NAMES[v]);
  const hex = /^#([0-9a-f]{3}|[0-9a-f]{6})$/.exec(v)?.[1];
  if (!hex) return null;
  const full = hex.length === 3 ? [...hex].map((c) => c + c).join("") : hex;
  return nearestIrcColour(full);
}

const colourCode = (colour: number | null): string =>
  colour === null
    ? `${IRC_FORMATTING_CODES.color}${COLOUR_END}`
    : `${IRC_FORMATTING_CODES.color}${String(colour).padStart(2, "0")}${COLOUR_END}`;

function unquote(value: string): string {
  const v = value.trim();
  if (v.length >= 2 && (v[0] === '"' || v[0] === "'") && v.at(-1) === v[0]) {
    return v.slice(1, -1).trim();
  }
  return v;
}

/** An address the link detector would take whole, with a lowercase http(s) scheme. */
function isWholeHttpAddress(address: string): boolean {
  if (!/^https?:\/\//.test(address)) return false;
  const match = makeUrlRegex().exec(address);
  return match !== null && match.index === 0 && match[0] === address;
}

function tokenize(text: string): Token[] {
  const tokens: Token[] = [];
  for (const m of text.matchAll(TAG_RE)) {
    const close = m[1] === "/";
    const name = m[2].toLowerCase() as TagName;
    const value = m[3];
    const shapeOk = close
      ? value === undefined
      : name === "color"
        ? value !== undefined
        : name === "url" || value === undefined;
    if (!shapeOk) continue;
    tokens.push({
      start: m.index,
      end: m.index + m[0].length,
      close,
      name,
      value: value === undefined ? undefined : unquote(value),
      partner: -1,
      literal: false,
    });
  }
  return tokens;
}

// A close pairs with the nearest open of its name; the per-name count of opens
// on the stack lets a close with no partner be refused without scanning.
function pairTokens(tokens: Token[]): void {
  const stack: number[] = [];
  const open = new Map<TagName, number>();
  tokens.forEach((token, index) => {
    if (!token.close) {
      stack.push(index);
      open.set(token.name, (open.get(token.name) ?? 0) + 1);
      return;
    }
    if (!open.get(token.name)) return;
    for (;;) {
      const top = stack.pop() as number;
      const name = tokens[top].name;
      open.set(name, (open.get(name) ?? 1) - 1);
      if (name === token.name) {
        tokens[top].partner = index;
        token.partner = top;
        return;
      }
    }
  });
}

const visibleOf = (parts: Part[]): string =>
  parts
    .filter((p) => p.kind !== "code")
    .map((p) => p.s)
    .join("");

function renderParts(text: string, tokens: Token[]): Part[] {
  const root: Part[] = [];
  const frames: { parts: Part[]; address: string }[] = [];
  const depth: Record<StyleName, number> = { b: 0, i: 0, u: 0, s: 0 };
  const colours: (number | null)[] = [];
  const current = () => frames.at(-1)?.parts ?? root;
  const push = (kind: Part["kind"], s: string) => {
    if (s) current().push({ kind, s });
  };
  const colour = () => colours.at(-1) ?? null;

  let pos = 0;
  for (let i = 0; i < tokens.length; i++) {
    const token = tokens[i];
    push("text", text.slice(pos, token.start));
    pos = token.end;
    const raw = text.slice(token.start, token.end);
    if (token.partner < 0 || token.literal) {
      push("text", raw);
      continue;
    }
    const partner = tokens[token.partner];
    switch (token.name) {
      case "b":
      case "i":
      case "u":
      case "s":
        if (token.close ? --depth[token.name] === 0 : depth[token.name]++ === 0)
          push("code", STYLE_CODES[token.name]);
        break;
      case "color": {
        if (token.close) {
          const was = colours.pop() ?? null;
          if (colour() !== was) push("code", colourCode(colour()));
        } else {
          const was = colour();
          const next = parseColour(token.value ?? "") ?? was;
          colours.push(next);
          if (next !== was) push("code", colourCode(next));
        }
        break;
      }
      case "url":
      case "img": {
        const opener = token.close ? partner : token;
        if (opener.value === undefined) {
          // Reached only on the open tag: a valid pair is skipped whole.
          const inner = text.slice(token.end, partner.start).trim();
          if (isWholeHttpAddress(inner)) {
            push("addr", inner);
            i = token.partner;
            pos = partner.end;
          } else {
            push("text", raw);
            partner.literal = true;
          }
        } else if (!token.close) {
          if (isWholeHttpAddress(token.value as string)) {
            frames.push({ parts: [], address: token.value as string });
          } else {
            push("text", raw);
            partner.literal = true;
          }
        } else {
          const frame = frames.pop() as { parts: Part[]; address: string };
          const label = visibleOf(frame.parts).trim();
          if (!label || label === frame.address) {
            push("addr", frame.address);
          } else {
            current().push(...frame.parts);
            push("addr", `(${frame.address})`);
          }
        }
        break;
      }
    }
  }
  push("text", text.slice(pos));
  return root;
}

const SENTENCE_END = ".,;:!?)";

// Whether the text after an address would run on into it as link detection
// reads it; trailing sentence punctuation before a space or the end does not.
function needsSpaceAfter(parts: Part[], from: number): boolean {
  for (let k = from; k < parts.length; k++) {
    if (parts[k].kind === "code") continue;
    for (const ch of parts[k].s) {
      if (/\s/.test(ch)) return false;
      if (!SENTENCE_END.includes(ch)) return true;
    }
  }
  return false;
}

function assemble(parts: Part[]): string {
  let out = "";
  let last = "";
  parts.forEach((part, k) => {
    if (part.kind === "code") {
      out += part.s;
      return;
    }
    if (part.kind === "addr") {
      if (last && !/\s/.test(last)) out += " ";
      out += part.s;
      last = part.s.at(-1) as string;
      if (needsSpaceAfter(parts, k + 1)) {
        out += " ";
        last = " ";
      }
      return;
    }
    out += part.s;
    last = part.s.at(-1) as string;
  });
  return out;
}

/**
 * Converts a relayed line's BBCode into IRC formatting codes, with [url] and
 * [img] targets as visible http(s) addresses. Returns the input unchanged
 * when nothing converts or the result could mislead.
 */
export function bbcodeToIrc(text: string): string {
  if (text.length > MAX_BBCODE_CHARS || !text.includes("[")) return text;
  const tokens = tokenize(text);
  if (tokens.length === 0) return text;
  pairTokens(tokens);
  const out = assemble(renderParts(text, tokens));
  const visible = stripIrcFormatting(out);
  if (!visible.trim() || visible.includes("](")) return text;
  return out;
}
