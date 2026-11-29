// Curated metadata for IRCv3 draft/named-modes channel-mode names.
//
// The server's RPL_CHMODELIST advertises a long-form name for every
// chanmode; we map the ones we know about onto a proper UI label, a
// description, and (for param modes) a placeholder so the Advanced
// tab in ChannelSettingsModal can render a useful row.
//
// Anything not in this table falls back to humanizeNamedMode() in
// ircUtils.tsx (auto-derived label, no description, generic input).
//
// Sources for copy:
//   - tooltips from the legacy hardcoded Advanced tab
//   - UnrealIRCd docs:
//       https://www.unrealircd.org/docs/Channel_Modes
//       https://www.unrealircd.org/docs/Channel_anti-flood_settings
//   - draft/named-modes spec table for the unprefixed standard names

import type { MessageDescriptor } from "@lingui/core";
import { msg } from "@lingui/core/macro";

export type NamedModeGroup =
  | "filtering" // color/CTCP/bad-words/strip etc.
  | "behavior" // delay-joins, nokick, no-knocks, ...
  | "access" // regonly, operonly, secureonly, ...
  | "properties" // permanent, private, history, link, ...
  | "flood"; // floodprot, floodprot-profile

export interface NamedModeMeta {
  /** Label shown to the user. Curated, not auto-derived. Hidden modes have none. */
  label?: MessageDescriptor;
  /** One-line description, plain text. */
  description?: MessageDescriptor;
  /** Section the row should live under in the UI. */
  group: NamedModeGroup;
  /** For param modes: placeholder shown in the input. */
  paramPlaceholder?: string;
  /** Hide from the Advanced tab. Used for:
   *   - modes covered by other tabs (ban / op / limit / etc.)
   *   - server-managed auto-set modes the user can't usefully toggle
   *     (issecure, isregistered, delayjoin-rejoinhide) */
  hidden?: boolean;
}

/** Metadata keyed by the IRCv3 named-modes name (vendor prefix
 *  included for non-spec modes). */
export const NAMED_MODE_META: Record<string, NamedModeMeta> = {
  // ---- Spec-table standard chanmodes covered by other tabs ----
  ban: { group: "access", hidden: true },
  banex: { group: "access", hidden: true },
  invex: { group: "access", hidden: true },
  op: { group: "access", hidden: true },
  voice: { group: "access", hidden: true },
  halfop: { group: "access", hidden: true },
  owner: { group: "access", hidden: true },
  admin: { group: "access", hidden: true },
  inviteonly: { group: "access", hidden: true },
  key: { group: "access", hidden: true },
  limit: { group: "properties", hidden: true },
  moderated: { group: "properties", hidden: true },
  noextmsg: { group: "behavior", hidden: true },
  secret: { group: "properties", hidden: true },
  topiclock: { group: "properties", hidden: true },

  // ---- Spec-table modes shown in Advanced ----
  private: {
    label: msg`Private Channel`,
    description: msg`Channel is marked as private.`,
    group: "properties",
  },
  permanent: {
    label: msg`Permanent Channel`,
    description: msg`Channel persists when empty (settable by IRC operators only).`,
    group: "properties",
  },
  regonly: {
    label: msg`Registered Users Only`,
    description: msg`Only logged-in (registered) users may join.`,
    group: "access",
  },
  secureonly: {
    label: msg`Secure Connection Required`,
    description: msg`Only clients connected with TLS/SSL may join.`,
    group: "access",
  },
  noctcp: {
    label: msg`Block CTCPs`,
    description: msg`Drop CTCP messages other than ACTION (/me) sent to the channel.`,
    group: "filtering",
  },

  // ---- Obby / UnrealIRCd-family chanmodes ----
  "obsidianirc/floodprot": {
    label: msg`Flood Protection`,
    description: msg`Per-channel anti-flood rules. Format: [N1c1[#action[Ntime]],...]:seconds. Use the Configure button on the legacy view if you're not sure.`,
    paramPlaceholder: "[10j#R30,5m]:30",
    group: "flood",
  },
  "obsidianirc/floodprot-profile": {
    label: msg`Flood Profile`,
    description: msg`Built-in flood profile. Use one of: very-strict, strict, normal, relaxed, very-relaxed.`,
    paramPlaceholder: "normal",
    group: "flood",
  },
  "obsidianirc/nocolor": {
    label: msg`Block Color Codes`,
    description: msg`Reject messages that contain mIRC color codes.`,
    group: "filtering",
  },
  "obsidianirc/stripcolor": {
    label: msg`Strip Color Codes`,
    description: msg`Silently strip color codes from messages instead of dropping them.`,
    group: "filtering",
  },
  "obsidianirc/censor": {
    label: msg`Filter Bad Words`,
    description: msg`Replace configured bad words with <censored> in messages sent to the channel.`,
    group: "filtering",
  },

  "obsidianirc/delayjoin": {
    label: msg`Delay Joins`,
    description: msg`Hide joins until the user speaks. Useful in busy channels to suppress noise.`,
    group: "behavior",
  },
  "obsidianirc/noknock": {
    label: msg`No Knocks`,
    description: msg`/KNOCK is not accepted on this channel.`,
    group: "behavior",
  },
  "obsidianirc/nonickchange": {
    label: msg`No Nick Changes`,
    description: msg`Members may not change their nickname while in the channel.`,
    group: "behavior",
  },
  "obsidianirc/nokick": {
    label: msg`No Kicks`,
    description: msg`/KICK is disabled in the channel.`,
    group: "behavior",
  },
  "obsidianirc/nonotice": {
    label: msg`No Notices`,
    description: msg`/NOTICE to the channel is rejected.`,
    group: "behavior",
  },
  "obsidianirc/noinvite": {
    label: msg`No Invites`,
    description: msg`/INVITE is not accepted for this channel.`,
    group: "behavior",
  },

  "obsidianirc/regonlyspeak": {
    label: msg`Registered Nicks Speak Only`,
    description: msg`Only users on a registered nickname can send to the channel. Unregistered users can still join.`,
    group: "access",
  },
  "obsidianirc/operonly": {
    label: msg`IRC Operator Only`,
    description: msg`Only IRC operators may join (settable by IRC operators only).`,
    group: "access",
  },

  "obsidianirc/history": {
    label: msg`Channel History`,
    description: msg`Record channel history. Format: max-lines:max-time (e.g. 100:1d for 100 lines or 1 day).`,
    paramPlaceholder: "100:1d",
    group: "properties",
  },
  "obsidianirc/link": {
    label: msg`Channel Link`,
    description: msg`Forward users to this channel if they can't join (e.g. due to ban/limit/key).`,
    paramPlaceholder: "#overflow",
    group: "properties",
  },

  // ---- Auto-managed modes hidden from the UI ----
  "obsidianirc/issecure": {
    group: "access",
    hidden: true, // server sets/clears automatically based on members
  },
  "obsidianirc/isregistered": {
    group: "properties",
    hidden: true, // services-managed
  },
  "obsidianirc/delayjoin-rejoinhide": {
    group: "behavior",
    hidden: true, // auto-set/cleared by +D logic
  },
};

/** Look up a curated entry. Returns undefined for unknown names —
 *  callers should fall back to humanizeNamedMode for the label and
 *  show no description. */
export function lookupNamedModeMeta(name: string): NamedModeMeta | undefined {
  return NAMED_MODE_META[name];
}

/** Stable sort order for sections in the Advanced tab. */
export const NAMED_MODE_GROUP_ORDER: NamedModeGroup[] = [
  "flood",
  "filtering",
  "behavior",
  "access",
  "properties",
];

export const NAMED_MODE_GROUP_LABELS: Record<
  NamedModeGroup,
  MessageDescriptor
> = {
  flood: msg`Flood Protection`,
  filtering: msg`Content Filtering`,
  behavior: msg`Channel Behavior`,
  access: msg`Access Control`,
  properties: msg`Channel Properties`,
};
