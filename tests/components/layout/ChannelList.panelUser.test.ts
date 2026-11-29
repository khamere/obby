import { describe, expect, test } from "vitest";
import { panelUser } from "../../../src/components/layout/ChannelList";
import type { AppState } from "../../../src/store";
import type { User } from "../../../src/types";

const user = (username: string): User => ({
  id: username,
  username,
  isOnline: true,
});

describe("panelUser", () => {
  test("shows our nick on the selected server, never another server's", () => {
    const state = {
      currentUser: user("cqdpush"),
      servers: [{ id: "s2", channels: [] }],
    } as unknown as AppState;
    expect(panelUser(state, "s2", user("max")).username).toBe("max");
  });

  test("takes our channel entry for its metadata", () => {
    const inChannel = { ...user("max"), metadata: { avatar: { value: "a" } } };
    const state = {
      currentUser: user("cqdpush"),
      servers: [{ id: "s2", channels: [{ users: [inChannel] }] }],
    } as unknown as AppState;
    expect(panelUser(state, "s2", user("max"))).toBe(inChannel);
  });

  test("keeps another connection's user off the panel when the nick matches", () => {
    const fromA = { ...user("Me"), id: "me-a", isIrcOp: true, isAway: true };
    const state = {
      currentUser: fromA,
      servers: [{ id: "s2", channels: [] }],
    } as unknown as AppState;
    const onB = { ...user("Me"), id: "me-b" };
    expect(panelUser(state, "s2", onB)).toBe(onB);
  });

  test("shows our user on the connection it was built from", () => {
    const fromA = { ...user("Me"), id: "me-a", isIrcOp: true };
    const state = {
      currentUser: fromA,
      servers: [{ id: "s1", channels: [] }],
    } as unknown as AppState;
    expect(panelUser(state, "s1", { ...user("Me"), id: "me-a" })).toBe(fromA);
  });
});
