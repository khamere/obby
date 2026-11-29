import { i18n } from "@lingui/core";
import { render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ActionMessage } from "../../../src/components/message/ActionMessage";
import { CollapsedEventMessage } from "../../../src/components/message/CollapsedEventMessage";
import { DateSeparator } from "../../../src/components/message/DateSeparator";
import { EventMessage } from "../../../src/components/message/EventMessage";
import { InviteMessage } from "../../../src/components/message/InviteMessage";
import { MessageHeader } from "../../../src/components/message/MessageHeader";
import { SystemMessage } from "../../../src/components/message/SystemMessage";
import type { EventGroup } from "../../../src/lib/eventGrouping";
import type { MessageType } from "../../../src/types";

vi.mock("@tauri-apps/plugin-os", () => ({
  platform: vi.fn().mockResolvedValue("linux"),
}));

const at = new Date(2026, 10, 27, 22, 27, 0);
const time = (locale: string) =>
  new Intl.DateTimeFormat(locale, {
    hour: "2-digit",
    minute: "2-digit",
  }).format(at);
const day = (locale: string) =>
  new Intl.DateTimeFormat(locale, {
    month: "long",
    day: "numeric",
    year: "numeric",
  }).format(at);

const base = {
  timestamp: at,
  channelId: "c1",
  serverId: "s1",
  reactions: [],
  replyMessage: null,
  mentioned: [],
  tags: {},
};
const action = {
  ...base,
  id: "m-act",
  type: "message",
  content: "\u0001ACTION waves\u0001",
  userId: "alice",
} as unknown as MessageType;
const system = {
  ...base,
  id: "m-sys",
  type: "system",
  content: "Topic set",
  userId: "system",
} as unknown as MessageType;
const invite = {
  ...base,
  id: "m-inv",
  type: "invite",
  content: "",
  userId: "alice",
  inviteChannel: "#chan",
  inviteTarget: "bob",
} as unknown as MessageType;
const join = {
  ...base,
  id: "m-join",
  type: "join",
  content: "joined",
  userId: "alice",
} as unknown as MessageType;
const group: EventGroup = {
  type: "eventGroup",
  messages: [join, { ...join, id: "m-join2", userId: "bob" }],
  usernames: ["alice", "bob"],
  timestamp: at,
} as unknown as EventGroup;

function rows() {
  return (
    <>
      <MessageHeader userId="alice" timestamp={at} theme="discord" />
      <DateSeparator date={at} theme="discord" />
      <SystemMessage message={system} />
      <ActionMessage
        message={action}
        showDate
        onUsernameContextMenu={() => {}}
        setReplyTo={() => {}}
        onReactClick={() => {}}
        onReactionUnreact={() => {}}
        onDirectReaction={() => {}}
      />
      <InviteMessage message={invite} onUsernameContextMenu={() => {}} />
      <EventMessage
        message={join}
        showDate={false}
        onUsernameContextMenu={() => {}}
      />
      <CollapsedEventMessage
        eventGroup={group}
        users={[]}
        onUsernameContextMenu={() => {}}
      />
    </>
  );
}

describe("message rows in the app's language", () => {
  beforeEach(() => {
    i18n.load("de", {});
    i18n.activate("de");
  });
  afterEach(() => {
    i18n.activate("en");
    vi.restoreAllMocks();
  });

  it("show times and dates the way the language writes them", () => {
    const { container } = render(rows());
    const text = container.textContent ?? "";
    expect(text).not.toContain(time("en-US"));
    expect(text).not.toContain(day("en-US"));
    const times = text.split(time("de")).length - 1;
    // header, system, action, invite, join
    expect(times).toBeGreaterThanOrEqual(5);
    expect(text.split(day("de")).length - 1).toBe(2);
  });

  it("build no new time formatter when the rows render again", () => {
    const { rerender } = render(rows());
    const Real = Intl.DateTimeFormat;
    let built = 0;
    Intl.DateTimeFormat = class extends Real {
      constructor(...args: ConstructorParameters<typeof Real>) {
        super(...args);
        built++;
      }
    } as typeof Real;
    try {
      rerender(rows());
    } finally {
      Intl.DateTimeFormat = Real;
    }
    expect(built).toBe(0);
  });
});
