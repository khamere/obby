import { invoke } from "@tauri-apps/api/core";
import type { Message } from "../types/index";
import {
  isRejectedLocationShareUrl,
  parseLocationShareUrl,
} from "./geolocation";
import { revealHiddenChars } from "./hiddenChars";
import {
  isAbsoluteHttpUrl,
  isUrlFromFilehost,
  isUrlFromTrustedSource,
} from "./ircUtils";
import { matchAllowedMediaHost } from "./mediaAllowedHosts";
import { stripIrcFormatting } from "./messageFormatter";
import { isTauri } from "./platformUtils";
import { userFilehostOrigins } from "./userFilehost";

export type MediaType = "image" | "video" | "audio" | "pdf" | "embed" | "map";

export interface MediaEntry {
  url: string;
  type: MediaType | null; // null = type unknown, needs HEAD probe
}

export const TRUSTED_EMBED_DOMAINS: Record<string, MediaType> = {
  "youtube.com": "embed",
  "youtu.be": "embed",
  "vimeo.com": "embed",
  "soundcloud.com": "embed",
  "open.spotify.com": "embed",
  "twitch.tv": "embed",
  "media.tenor.com": "image",
  "tenor.com": "image",
  "media.giphy.com": "image",
  "giphy.com": "image",
  "imgur.com": "image",
  "openstreetmap.org": "map",
};

/** Extract and normalise the hostname from a URL, stripping a leading www. Returns null on parse failure. */
export function extractHostname(url: string): string | null {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return null;
  }
}

function isEmbeddablePath(url: string): boolean {
  try {
    const u = new URL(url);
    const host = u.hostname.replace(/^www\./, "");
    const path = u.pathname;

    if (host === "youtube.com") {
      return (
        (path === "/watch" && !!u.searchParams.get("v")) ||
        /^\/shorts\/[\w-]+/.test(path) ||
        /^\/live\/[\w-]+/.test(path)
      );
    }
    if (host === "youtu.be") {
      // all youtu.be paths are video short-links
      return path.length > 1;
    }
    if (host === "vimeo.com") {
      // video IDs are numeric; channel/group/user pages are not
      return /^\/\d+/.test(path);
    }
    if (host === "soundcloud.com") {
      // tracks are artist/track (2 segments); artist pages are just /artist
      return path.split("/").filter(Boolean).length >= 2;
    }
    if (host === "twitch.tv" || host.endsWith(".twitch.tv")) {
      return getTwitchTarget(url) !== null;
    }
    return true;
  } catch {
    return false;
  }
}

// Only a link that actually names a position (mlat/mlon) previews as a map --
// a bare openstreetmap.org homepage or search link gets no card.
function isLocationSharePath(url: string): boolean {
  return parseLocationShareUrl(url) !== null;
}

function matchingTrustedDomain(hostname: string): string | null {
  for (const domain of Object.keys(TRUSTED_EMBED_DOMAINS)) {
    if (hostname === domain || hostname.endsWith(`.${domain}`)) {
      if (domain === "twitch.tv" && !canEmbedTwitch()) return null;
      return domain;
    }
  }
  return null;
}

const LOOPBACK_HOSTS = new Set(["localhost", "127.0.0.1"]);

/** True where Twitch's player can run. Twitch only lets a page on https and
 *  its default port, at the host the embed names, frame it (localhost may use
 *  http and any port), and the browser checks that against every page above
 *  the player, so the native apps' own pages can never host it. */
export function canEmbedTwitch(
  page:
    | Pick<Location, "protocol" | "hostname" | "port">
    | undefined = globalThis.window?.location,
): boolean {
  if (!page || isTauri()) return false;
  if (LOOPBACK_HOSTS.has(page.hostname)) return true;
  return page.protocol === "https:" && page.port === "";
}

type TwitchTarget = { channel: string } | { video: string };

const TWITCH_HOSTS = new Set(["twitch.tv", "m.twitch.tv", "go.twitch.tv"]);
const TWITCH_CHANNEL = /^[A-Za-z0-9_]{3,25}$/;
// Site sections that sit where a channel name would.
const TWITCH_SECTIONS = new Set([
  "broadcast",
  "collections",
  "dashboard",
  "directory",
  "downloads",
  "drops",
  "embed",
  "event",
  "following",
  "friends",
  "inventory",
  "jobs",
  "login",
  "messages",
  "moderator",
  "popout",
  "prime",
  "search",
  "settings",
  "signup",
  "store",
  "subscriptions",
  "team",
  "turbo",
  "user",
  "videos",
  "wallet",
]);

/** The channel or past broadcast a Twitch link plays, or null for any other
 *  Twitch page (clips, directories, settings). */
function getTwitchTarget(url: string): TwitchTarget | null {
  try {
    const u = new URL(url);
    if (!TWITCH_HOSTS.has(u.hostname.replace(/^www\./, ""))) return null;
    const parts = u.pathname.split("/").filter(Boolean);
    if (
      parts.length === 2 &&
      parts[0] === "videos" &&
      /^\d{1,20}$/.test(parts[1])
    )
      return { video: parts[1] };
    if (
      parts.length === 1 &&
      TWITCH_CHANNEL.test(parts[0]) &&
      !TWITCH_SECTIONS.has(parts[0].toLowerCase())
    )
      return { channel: parts[0].toLowerCase() };
    return null;
  } catch {
    return null;
  }
}

export function isTwitchEmbedUrl(url: string): boolean {
  return getTwitchTarget(url) !== null;
}

export function isTwitchChannelUrl(url: string): boolean {
  const target = getTwitchTarget(url);
  return target !== null && "channel" in target;
}

function hostOf(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return "";
  }
}

export function isSoundCloudUrl(url: string): boolean {
  const host = hostOf(url);
  return host === "soundcloud.com" || host.endsWith(".soundcloud.com");
}

export function isSpotifyUrl(url: string): boolean {
  return hostOf(url) === "open.spotify.com";
}

/** The link in the form the embed player recognises: react-player only
 *  matches a Twitch link that ends at the channel name or video id. */
export function getEmbedPlayerUrl(url: string): string {
  const twitch = getTwitchTarget(url);
  if (!twitch) return url;
  return "channel" in twitch
    ? `https://www.twitch.tv/${twitch.channel}`
    : `https://www.twitch.tv/videos/${twitch.video}`;
}

/** True for a built-in service whose preview also loads from other hosts (a
 *  player, a thumbnail CDN, map tiles, the GIF lookup API), so allowing its
 *  host alone would contact sites the user never named. */
export function needsTrustedSources(hostname: string): boolean {
  const domain = matchingTrustedDomain(hostname.replace(/^www\./, ""));
  if (domain === null) return false;
  return TRUSTED_EMBED_DOMAINS[domain] !== "image" || domain === "tenor.com";
}

/** Resolves a trusted domain's declared type, applying that type's own
 *  path gating (an embed needs an embeddable path, a map needs mlat/mlon).
 *  Caller must already know `hostname` matches a trusted domain. */
function trustedDomainType(url: string, hostname: string): MediaType | null {
  const domain = matchingTrustedDomain(hostname);
  if (!domain) return null;
  const type = TRUSTED_EMBED_DOMAINS[domain];
  if (type === "embed" && !isEmbeddablePath(url)) return null;
  if (type === "map" && !isLocationSharePath(url)) return null;
  return type;
}

/** Detect media type from a URL. Returns null if not recognised. */
export function detectMediaType(url: string): MediaType | null {
  const hostname = extractHostname(url);
  if (hostname === null) return null;

  if (matchingTrustedDomain(hostname)) return trustedDomainType(url, hostname);

  const lower = url.toLowerCase().split("?")[0].split("#")[0];

  if (/\.(mp4|webm|mov|ogv)$/.test(lower)) return "video";
  if (/\.(mp3|ogg|wav|flac|aac|m4a)$/.test(lower)) return "audio";
  if (/\.pdf$/.test(lower)) return "pdf";
  if (/\.(jpg|jpeg|png|gif|webp|bmp)$/.test(lower)) return "image";

  return null;
}

/**
 * Codec support table — checked once via HTMLVideoElement.canPlayType() (no network request).
 * Results are memoized so repeated calls are O(1).
 *
 * | Extension | Container  | Video | Audio | WKWebView (macOS) | Chrome/FF |
 * |-----------|------------|-------|-------|-------------------|-----------|
 * | .mp4      | MPEG-4     | H.264 | AAC   | ✅ always          | ✅         |
 * | .mov      | QuickTime  | H.264 | AAC   | ✅ always          | ✅         |
 * | .m4v      | MPEG-4     | H.264 | AAC   | ✅ always          | ✅         |
 * | .webm     | WebM       | VP9   | Opus  | ⚠️ macOS 11+ only  | ✅         |
 * | .webm     | WebM       | VP8   | Vorbis| ❌ WKWebView        | ✅         |
 * | .ogv      | Ogg        | Theora| Vorbis| ❌ WKWebView        | ✅         |
 * | .mkv      | Matroska   | any   | any   | ❌ WKWebView        | ✅         |
 * | .avi      | AVI        | any   | any   | ❌ WKWebView        | partial   |
 */
const VIDEO_MIME_BY_EXT: Record<string, string[]> = {
  mp4: ['video/mp4; codecs="avc1.42E01E, mp4a.40.2"', "video/mp4"],
  m4v: ['video/mp4; codecs="avc1.42E01E, mp4a.40.2"', "video/mp4"],
  mov: ['video/mp4; codecs="avc1.42E01E, mp4a.40.2"', "video/mp4"],
  webm: [
    'video/webm; codecs="vp9, opus"',
    'video/webm; codecs="vp8"',
    "video/webm",
  ],
  ogv: ['video/ogg; codecs="theora, vorbis"', "video/ogg"],
  mkv: ["video/x-matroska"],
  avi: ["video/x-msvideo"],
};

const _canPlayCache = new Map<string, boolean>();

// WebKit answers canPlayType with a blocking call to its GPU process, which
// deadlocks while that process cancels a video load, so we ask once at startup.
export function probeVideoSupport(): void {
  const el = document.createElement("video");
  // Require "probably" — WKWebView returns "maybe" for VP9/WebM even when it can't reliably decode it.
  for (const [ext, mimes] of Object.entries(VIDEO_MIME_BY_EXT))
    _canPlayCache.set(
      ext,
      mimes.some((m) => el.canPlayType(m) === "probably"),
    );
}

/** Returns false when the platform definitely cannot play the video; true when unknown (optimistic). */
export function canPlayVideoUrl(url: string): boolean {
  const ext = url.split("?")[0].split(".").pop()?.toLowerCase() ?? "";
  if (!VIDEO_MIME_BY_EXT[ext]) return true;
  if (_canPlayCache.size === 0) probeVideoSupport();
  return _canPlayCache.get(ext) ?? true;
}

/** Like detectMediaType but trusted domains only — no extension guessing.
 *  Extension-based URLs get type:null so they are always HEAD-probed at render
 *  time. This lets the server's actual Content-Type override the URL hint
 *  (e.g. a .png path that serves text/html should produce no preview). */
function detectTrustedDomainType(url: string): MediaType | null {
  const hostname = extractHostname(url);
  if (hostname === null) return null;
  return trustedDomainType(url, hostname);
}

export function isImageLikeUrl(url: string): boolean {
  return detectMediaType(url) === "image";
}

/** Returns all media entries found in an arbitrary text string, deduplicated by URL.
 *  Trusted-domain URLs (YouTube, Tenor, etc.) get their type pre-set.
 *  All other URLs get type:null so callers can HEAD-probe them, except a map
 *  link with a position we refuse to draw, which is left out so nothing
 *  requests it. */
export function extractMediaFromText(text: string): MediaEntry[] {
  const content = stripIrcFormatting(text).trim();

  // Single-token string that starts with http — check it directly
  if (!/\s/.test(content) && content.startsWith("http")) {
    const clean = content.replace(/[.,!?;:)>\]*]+$/, "");
    if (isRejectedLocationShareUrl(clean)) return [];
    return [{ url: clean, type: detectTrustedDomainType(clean) }];
  }

  const matches = content.match(/https?:\/\/[^\s,]+/gi) ?? [];
  const seen = new Set<string>();
  const entries: MediaEntry[] = [];
  for (const raw of matches) {
    const u = raw.replace(/[.,!?;:)>\]*]+$/, "");
    if (seen.has(u) || isRejectedLocationShareUrl(u)) continue;
    seen.add(u);
    entries.push({ url: u, type: detectTrustedDomainType(u) });
  }
  return entries;
}

/** Returns all media entries found in a message's content. */
export function extractMediaFromMessage(message: Message): MediaEntry[] {
  return extractMediaFromText(message.content);
}

export interface MediaSettings {
  showSafeMedia: boolean;
  showTrustedSourcesMedia: boolean;
  showExternalContent: boolean;
  /** Sites the user allowed for media previews, in stored form. */
  allowedHosts?: readonly string[];
  /** The user's own upload host counts as one of their allowed sites. */
  ownUploadHost?: true;
}

export type MediaVisibilityLevel = 0 | 1 | 2 | 3;
// 0 — Off:      no previews
// 1 — Safe:     server's trusted filehost, plus the user's allowed sites and own upload host
// 2 — Trusted:  filehost + known embed services (YouTube, Vimeo, etc.)
// 3 — External: all URLs are candidates

/** Single source of truth for the enum → MediaSettings conversion. */
export function mediaLevelToSettings(
  level: MediaVisibilityLevel,
  allowedHosts?: readonly string[],
): MediaSettings {
  const settings: MediaSettings = {
    showSafeMedia: level >= 1,
    showTrustedSourcesMedia: level >= 2,
    showExternalContent: level >= 3,
  };
  // The user's allowed sites and own upload host count at Safe and Trusted
  // Sources only: Off loads nothing and All Content already loads everything.
  if (level === 1 || level === 2) {
    settings.ownUploadHost = true;
    if (Array.isArray(allowedHosts) && allowedHosts.length > 0)
      settings.allowedHosts = allowedHosts;
  }
  return settings;
}

/** The same settings with the user's allowed sites left out, for content
 *  the list must never unlock. */
export function withoutAllowedSites(settings: MediaSettings): MediaSettings {
  const {
    allowedHosts: _allowedHosts,
    ownUploadHost: _ownUploadHost,
    ...rest
  } = settings;
  return rest;
}

/**
 * Returns a static thumbnail URL for known embed platforms: a YouTube video's
 * CDN thumbnail, or a Twitch channel's stream preview (Twitch's offline image
 * when the channel is not live). No API key is needed for either.
 */
export function getEmbedThumbnailUrl(url: string): string | null {
  const videoId = getYouTubeVideoId(url);
  if (videoId) return `https://img.youtube.com/vi/${videoId}/hqdefault.jpg`;
  const twitch = getTwitchTarget(url);
  if (twitch && "channel" in twitch)
    return `https://static-cdn.jtvnw.net/previews-ttv/live_user_${twitch.channel}-640x360.jpg`;
  return null;
}

function getYouTubeVideoId(url: string): string | null {
  try {
    const u = new URL(url);
    const host = u.hostname.replace(/^www\./, "");
    if (host === "youtu.be") return u.pathname.slice(1).split("/")[0] || null;
    if (host !== "youtube.com") return null;
    const fromQuery = u.searchParams.get("v");
    if (fromQuery) return fromQuery;
    const parts = u.pathname.split("/").filter(Boolean);
    return parts[0] === "embed" || parts[0] === "shorts"
      ? (parts[1] ?? null)
      : null;
  } catch {
    return null;
  }
}

// iOS and macOS load the app from the tauri: scheme, which sends YouTube no
// referrer, so the app serves the player page from loopback and we embed that.
// We name the host localhost because YouTube refuses an embed on an IP origin.
let youtubePlayerOrigin: string | null = null;
if (typeof window !== "undefined" && window.location?.protocol === "tauri:") {
  invoke<number | null>("youtube_player_port").then((port) => {
    if (port) youtubePlayerOrigin = `http://localhost:${port}`;
  });
}

/** The loopback player page for a YouTube link under the tauri: scheme, or
 *  null where a regular embed works. */
export function getAppYouTubeEmbedUrl(url: string, startAt = 0): string | null {
  if (!youtubePlayerOrigin) return null;
  const videoId = getYouTubeVideoId(url);
  if (!videoId) return null;
  const start = startAt > 0 ? `&start=${Math.floor(startAt)}` : "";
  return `${youtubePlayerOrigin}/youtube-embed.html?v=${encodeURIComponent(videoId)}${start}`;
}

const SPOTIFY_CONTENT_TYPES: Record<string, string> = {
  track: "Track",
  playlist: "Playlist",
  album: "Album",
  episode: "Episode",
  show: "Show",
  artist: "Artist",
};

/**
 * Returns a human-readable fallback label for the mini player before the oEmbed
 * title loads. Pass `short=true` when a brand icon is already visible so the
 * platform name is not repeated ("Playlist" vs "Spotify Playlist").
 */
export function getEmbedFallbackLabel(url: string, short = false): string {
  try {
    const u = new URL(url);
    if (u.hostname === "open.spotify.com") {
      const type = u.pathname.split("/").filter(Boolean)[0] ?? "";
      const content = SPOTIFY_CONTENT_TYPES[type] ?? "";
      return short
        ? content || "Spotify"
        : content
          ? `Spotify ${content}`
          : "Spotify";
    }
    const twitch = getTwitchTarget(url);
    if (twitch) return "channel" in twitch ? twitch.channel : "Twitch";
  } catch {
    // ignore invalid URLs
  }
  return filenameFromUrl(url) || "embed";
}

export function filenameFromUrl(url: string): string {
  try {
    return revealHiddenChars(
      decodeURIComponent(new URL(url).pathname.split("/").pop() ?? ""),
    );
  } catch {
    return "";
  }
}

/** Returns true if the given URL should be shown based on current media settings. */
export function canShowMedia(
  url: string,
  settings: MediaSettings,
  filehost?: string | string[] | null,
): boolean {
  if (!url || !isAbsoluteHttpUrl(url)) return false;
  if (settings.showExternalContent) return true;
  if (settings.showSafeMedia) {
    if (filehost && isUrlFromFilehost(url, filehost)) return true;
    for (const trustedUrl of __TRUSTED_MEDIA_URLS__) {
      if (trustedUrl && isUrlFromFilehost(url, trustedUrl)) return true;
    }
    if (settings.ownUploadHost && isUrlFromFilehost(url, userFilehostOrigins()))
      return true;
    if (matchAllowedMediaHost(url, settings.allowedHosts) !== null) {
      const hostname = extractHostname(url);
      if (hostname !== null && !needsTrustedSources(hostname)) return true;
    }
  }
  if (settings.showTrustedSourcesMedia) {
    const hostname = extractHostname(url);
    if (hostname === null) return false;
    const domain = matchingTrustedDomain(hostname);
    // Any other Twitch page would only be probed and never preview.
    if (domain === "twitch.tv") return isTwitchEmbedUrl(url);
    if (domain !== null) return true;
  }
  return false;
}

/** True when only the user's allowed sites admit `url`: neither a file host
 *  nor a built-in service would. Such a link gets the guarded probe. */
export function isAllowedSiteOnly(
  url: string,
  settings: MediaSettings,
  filehost?: string | string[] | null,
): boolean {
  return (
    canShowMedia(url, settings, filehost) &&
    !canShowMedia(url, withoutAllowedSites(settings), filehost)
  );
}

/** Gates every avatar/icon <img> render. Absolute-URL check is unconditional so
 *  callers cannot forget it (history: relative URLs leaked the user's IP to the app origin). */
export function canShowAvatarUrl(
  url: string | undefined | null,
  serverFilehost: string | string[] | undefined | null,
  settings: MediaSettings,
): boolean {
  if (!url || !isAbsoluteHttpUrl(url)) return false;
  if (settings.showExternalContent) return true;
  if (
    settings.showSafeMedia &&
    isUrlFromTrustedSource(url, serverFilehost ?? undefined)
  )
    return true;
  if (settings.showTrustedSourcesMedia) {
    const hostname = extractHostname(url);
    if (hostname === null) return false;
    const domain = matchingTrustedDomain(hostname);
    if (domain !== null && domain !== "twitch.tv") return true;
  }
  return false;
}
