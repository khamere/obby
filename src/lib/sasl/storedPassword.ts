import { base64EncodeUtf8, base64ToBytes } from "../base64";

// The marker tells our UTF-8 values apart from the Latin-1 ones saved without it, so both read back.
const UTF8_MARKER = "utf8:";
// We keep a leading U+FEFF, which the decoder would otherwise drop, because it is part of the password.
const utf8Decoder = new TextDecoder("utf-8", { ignoreBOM: true });

export function encodeStoredPassword(password: string): string {
  return UTF8_MARKER + base64EncodeUtf8(password);
}

export function decodeStoredPassword(stored: string): string {
  return stored.startsWith(UTF8_MARKER)
    ? utf8Decoder.decode(base64ToBytes(stored.slice(UTF8_MARKER.length)))
    : atob(stored);
}
