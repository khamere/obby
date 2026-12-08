import { useSyncExternalStore } from "react";

// A file host the user brings along, for networks that advertise none.
// Zipline (https://zipline.diced.sh) is the reference: POST multipart `file`
// to /api/upload with the account token in the `authorization` header. v3 and
// v4 differ in the response shape and in the name of the expiry header, and
// both shapes and both headers are handled here.
//
// Settings live in this browser only. The token lets anyone upload as the
// user, so it never leaves localStorage except in the upload request itself.

const URL_KEY = "obby.userFilehost.url";
const TOKEN_KEY = "obby.userFilehost.token";
const EXPIRY_KEY = "obby.userFilehost.expiry";
const PER_UPLOAD_KEY = "obby.userFilehost.perUpload";
const LINK_DOMAIN_KEY = "obby.userFilehost.linkDomain";

/** How long an upload lives, stored as the header value; "" sends no header, so the host's own default applies. */
export const UPLOAD_EXPIRIES = ["", "1h", "1d", "7d"] as const;
export type UploadExpiry = (typeof UPLOAD_EXPIRIES)[number];

export function toUploadExpiry(value: string): UploadExpiry {
  return (UPLOAD_EXPIRIES as readonly string[]).includes(value)
    ? (value as UploadExpiry)
    : "";
}

/**
 * Zipline v3 reads `Expires-At` and v4 reads `x-zipline-deletes-at`, each
 * ignoring the other, so we send both and need not know the version.
 */
export function expiryHeaders(expiry: UploadExpiry): Record<string, string> {
  if (!expiry) return {};
  return { "expires-at": expiry, "x-zipline-deletes-at": expiry };
}

/**
 * A domain for upload links as the header carries it: `img.example.com`, or
 * with a port. A pasted address is reduced to its host. Returns "" for an
 * empty value and null for anything that is not one plain domain.
 */
export function normalizeLinkDomain(value: string): string | null {
  const text = value.trim();
  if (!text) return "";
  try {
    const u = new URL(/^https?:\/\//i.test(text) ? text : `https://${text}`);
    if (u.username || u.password || u.search || u.hash) return null;
    if (u.pathname !== "/") return null;
    return /^[a-z0-9]([a-z0-9.-]*[a-z0-9])?(:\d+)?$/.test(u.host)
      ? u.host
      : null;
  } catch {
    return null;
  }
}

/**
 * Zipline v4 answers with a link on the domain named in `x-zipline-domain`,
 * in place of its default domain. "" sends no header.
 */
export function linkDomainHeaders(domain: string): Record<string, string> {
  if (!domain) return {};
  return { "x-zipline-domain": domain };
}

export interface UserFilehost {
  /** Origin (plus optional path prefix) of the Zipline instance. */
  url: string;
  token: string;
  /** With `perUpload`, the time each send starts at in the composer. */
  expiry: UploadExpiry;
  /** The user picks the expiry beside the waiting files of each send. */
  perUpload: boolean;
  /** Domain the host is asked to put in upload links; "" leaves it to the host. */
  linkDomain: string;
}

export function isValidFilehostUrl(value: string): boolean {
  try {
    const u = new URL(value);
    return u.protocol === "https:" || u.protocol === "http:";
  } catch {
    return false;
  }
}

/** `https://host` or `https://host/zipline/` → that instance's upload endpoint. */
export function ziplineUploadEndpoint(base: string): string {
  const trimmed = base.replace(/\/+$/, "");
  return trimmed.endsWith("/api/upload") ? trimmed : `${trimmed}/api/upload`;
}

/**
 * The uploaded file's URL from a Zipline response: v4 `{files:[{url}]}`, v3
 * `{files:["url"]}`. Other self-hosted uploaders answer with a `Location`
 * header, a `url` field or a bare URL, and those are accepted too.
 */
export function parseZiplineResponse(
  location: string | null,
  body: string,
): string | null {
  if (location) return location;
  const text = body.trim();
  try {
    const parsed = JSON.parse(text) as {
      files?: Array<string | { url?: string }>;
      url?: string;
      saved_url?: string;
    };
    const first = parsed.files?.[0];
    if (typeof first === "string" && first) return first;
    if (first && typeof first === "object" && first.url) return first.url;
    const u = parsed.url ?? parsed.saved_url;
    if (u) return u;
    return null;
  } catch {
    // not JSON
  }
  if (/^https?:\/\/\S+$/.test(text)) return text;
  return null;
}

export interface UserFilehostUploadOptions {
  host: Pick<UserFilehost, "url" | "token" | "expiry"> & {
    linkDomain?: string;
  };
  /** The time picked for this send, in place of the saved one. */
  expiry?: UploadExpiry;
  onProgress?: (loaded: number, total: number) => void;
  signal?: AbortSignal;
}

/**
 * Upload one file to the user's Zipline. Resolves with the file URL. Rejects
 * with an upload failure code from lib/mediaUpload when the host cannot be
 * reached, and with a string from the host otherwise.
 */
export function uploadToUserFilehost(
  file: File,
  opts: UserFilehostUploadOptions,
): Promise<string> {
  const expiry = expiryHeaders(opts.expiry ?? opts.host.expiry);
  const domain = linkDomainHeaders(opts.host.linkDomain ?? "");
  const extra = { ...expiry, ...domain };
  const hasExpiry = Object.keys(expiry).length > 0;
  const hasDomain = Object.keys(domain).length > 0;
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();

    xhr.upload.addEventListener("progress", (e) => {
      if (!e.lengthComputable) return;
      opts.onProgress?.(e.loaded, e.total);
    });

    xhr.addEventListener("load", () => {
      if (xhr.status === 401 || xhr.status === 403) {
        reject("The file host rejected the upload token");
        return;
      }
      if (xhr.status < 200 || xhr.status >= 300) {
        reject(xhr.responseText || `${xhr.status} ${xhr.statusText}`);
        return;
      }
      const url = parseZiplineResponse(
        xhr.getResponseHeader("Location"),
        xhr.responseText || "",
      );
      if (url) resolve(url);
      else reject("File host response did not include a URL");
    });
    // The host has to allow Obby's origin, the authorization header and, once
    // a time or a link domain is set, their headers, or the preflight fails
    // here.
    xhr.addEventListener("error", () =>
      reject(
        hasExpiry && hasDomain
          ? "network-expiry-domain"
          : hasDomain
            ? "network-domain"
            : hasExpiry
              ? "network-expiry"
              : "network",
      ),
    );
    xhr.addEventListener("abort", () => reject("Upload cancelled"));

    if (opts.signal) {
      if (opts.signal.aborted) {
        reject("Upload cancelled");
        return;
      }
      opts.signal.addEventListener("abort", () => xhr.abort());
    }

    xhr.open("POST", ziplineUploadEndpoint(opts.host.url));
    if (opts.host.token) xhr.setRequestHeader("authorization", opts.host.token);
    for (const [name, value] of Object.entries(extra)) {
      xhr.setRequestHeader(name, value);
    }
    const form = new FormData();
    form.append("file", file);
    xhr.send(form);
  });
}

// ---- store ------------------------------------------------------------------

let state: UserFilehost | null = null;
const listeners = new Set<() => void>();

function storageGet(key: string): string {
  try {
    return localStorage.getItem(key) ?? "";
  } catch {
    return "";
  }
}

function storageSet(key: string, value: string): void {
  try {
    if (value) localStorage.setItem(key, value);
    else localStorage.removeItem(key);
  } catch {
    // storage disabled: still applies for this session
  }
}

export function getUserFilehost(): UserFilehost {
  if (!state) {
    const url = storageGet(URL_KEY);
    state = {
      url,
      token: storageGet(TOKEN_KEY),
      expiry: url ? toUploadExpiry(storageGet(EXPIRY_KEY)) : "",
      perUpload: url ? storageGet(PER_UPLOAD_KEY) === "1" : false,
      linkDomain: url
        ? (normalizeLinkDomain(storageGet(LINK_DOMAIN_KEY)) ?? "")
        : "",
    };
  }
  return state;
}

export function setUserFilehost(
  next: Omit<UserFilehost, "perUpload" | "linkDomain"> & {
    perUpload?: boolean;
    linkDomain?: string;
  },
): void {
  const url = next.url.trim().replace(/\/+$/, "");
  // A token without a host is useless and a leftover secret.
  const token = url ? next.token.trim() : "";
  const expiry = url ? toUploadExpiry(next.expiry) : "";
  const perUpload = url ? next.perUpload === true : false;
  const linkDomain = url
    ? (normalizeLinkDomain(next.linkDomain ?? "") ?? "")
    : "";
  state = { url, token, expiry, perUpload, linkDomain };
  storageSet(URL_KEY, url);
  storageSet(TOKEN_KEY, token);
  storageSet(EXPIRY_KEY, expiry);
  storageSet(PER_UPLOAD_KEY, perUpload ? "1" : "");
  storageSet(LINK_DOMAIN_KEY, linkDomain);
  for (const l of listeners) l();
}

/** Origin of the configured host, for trusting its media previews. */
export function userFilehostOrigin(): string | null {
  const { url } = getUserFilehost();
  if (!url) return null;
  try {
    return new URL(url).origin;
  } catch {
    return null;
  }
}

/**
 * Every origin the user's uploads are served from: the configured host and,
 * with a link domain, that domain too (over https, and over the host's own
 * scheme).
 */
export function userFilehostOrigins(): string[] {
  const own = userFilehostOrigin();
  if (!own) return [];
  const { url, linkDomain } = getUserFilehost();
  if (!linkDomain) return [own];
  return [
    ...new Set([
      own,
      `https://${linkDomain}`,
      `${new URL(url).protocol}//${linkDomain}`,
    ]),
  ];
}

export function subscribeUserFilehost(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function useUserFilehost(): UserFilehost {
  return useSyncExternalStore(subscribeUserFilehost, getUserFilehost);
}

// test hook
export function resetUserFilehostForTests(): void {
  state = null;
  listeners.clear();
}
