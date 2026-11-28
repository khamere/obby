import { base64DecodeUtf8, base64EncodeUtf8 } from "../base64";

// The marker tells our UTF-8 values apart from the Latin-1 ones saved without it, so both read back.
const UTF8_MARKER = "utf8:";

export function encodeStoredPassword(password: string): string {
  return UTF8_MARKER + base64EncodeUtf8(password);
}

export function decodeStoredPassword(stored: string): string {
  return stored.startsWith(UTF8_MARKER)
    ? base64DecodeUtf8(stored.slice(UTF8_MARKER.length))
    : atob(stored);
}
