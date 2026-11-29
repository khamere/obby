import { useSyncExternalStore } from "react";

export interface RawLogEntry {
  seq: number;
  direction: "tx" | "rx" | "info";
  line: string;
  timestamp: number;
}

const MAX_LINES = 2000;

// Every line of every connection lands here, so we keep the log outside the
// app store and wake only the network log page when a line arrives.
const logs = new Map<string, RawLogEntry[]>();
const listeners = new Set<() => void>();
let lastSeq = 0;

function notify(): void {
  for (const listener of listeners) listener();
}

export function appendRawLog(
  serverId: string,
  direction: RawLogEntry["direction"],
  line: string,
): void {
  const existing = logs.get(serverId) ?? [];
  const next = existing.slice(-(MAX_LINES - 1));
  lastSeq += 1;
  next.push({ seq: lastSeq, direction, line, timestamp: Date.now() });
  logs.set(serverId, next);
  notify();
}

export function clearRawLog(serverId: string): void {
  logs.set(serverId, []);
  notify();
}

export function forgetRawLogs(serverIds: Iterable<string>): void {
  let changed = false;
  for (const id of serverIds) changed = logs.delete(id) || changed;
  if (changed) notify();
}

export function getRawLog(serverId: string): RawLogEntry[] | undefined {
  return logs.get(serverId);
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function useRawLog(serverId: string): RawLogEntry[] | undefined {
  return useSyncExternalStore(subscribe, () => logs.get(serverId));
}
