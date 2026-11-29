import type { ServerConfig } from "../types";
import { withoutSecrets } from "./helpers";
import { isRecord, KEYS, migrationVersion } from "./localStorage";

interface Migration {
  version: number;
  name: string;
  run: () => void;
}

function v1_addServerTimestamps(): void {
  let servers: unknown;
  try {
    servers = JSON.parse(localStorage.getItem(KEYS.SERVERS) || "[]");
  } catch {
    return;
  }
  // The server list loader drops a value that is not a list, so there is nothing to migrate.
  if (!Array.isArray(servers)) return;
  let needsMigration = false;

  const baseTimestamp = Date.now() - servers.length * 1000;

  const migrated = servers.map((server: unknown, index: number) => {
    if (isRecord(server) && !server.addedAt) {
      needsMigration = true;
      return {
        ...server,
        addedAt: baseTimestamp + index * 1000,
      };
    }
    return server;
  });

  if (needsMigration) {
    localStorage.setItem(KEYS.SERVERS, JSON.stringify(migrated));
  }
}

// A bouncer network's saved row can hold a copy of its bouncer's login or
// outlive its bouncer unseen, so we strip the copies and drop the orphans.
function v2_dropBouncerNetworkSecrets(): void {
  const raw = localStorage.getItem(KEYS.SERVERS);
  if (!raw) return;
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return;
  }
  // The server list loader drops a value that is not a list and entries that
  // are not objects, so we leave those to it.
  if (!Array.isArray(parsed)) return;
  const servers = parsed as unknown[];
  const byId = new Map(
    servers
      .filter(isRecord)
      .map((server) => [server.id, server as unknown as ServerConfig]),
  );
  const kept = servers
    .filter(
      (s) =>
        !isRecord(s) ||
        !s.bouncerServerId ||
        byId.has(s.bouncerServerId as string),
    )
    .map((entry) => {
      if (!isRecord(entry) || !entry.bouncerServerId) return entry;
      const s = entry as unknown as ServerConfig & { bouncerServerId: string };
      // An operator password that differs from the bouncer's was saved for
      // this network itself, so we keep it to oper up there.
      const parentOperPassword = byId.get(s.bouncerServerId)?.operPassword;
      const operPassword =
        s.operPassword !== parentOperPassword ? s.operPassword : undefined;
      return {
        ...withoutSecrets(s),
        ...(operPassword ? { operPassword } : {}),
      };
    });
  localStorage.setItem(KEYS.SERVERS, JSON.stringify(kept));
}

const migrations: Migration[] = [
  {
    version: 1,
    name: "addServerTimestamps",
    run: v1_addServerTimestamps,
  },
  {
    version: 2,
    name: "dropBouncerNetworkSecrets",
    run: v2_dropBouncerNetworkSecrets,
  },
];

const CURRENT_VERSION = 2;

export function runPendingMigrations(): void {
  const current = migrationVersion.get();
  const pending = migrations.filter((m) => m.version > current);

  if (pending.length === 0) {
    return;
  }

  for (const migration of pending) {
    try {
      migration.run();
    } catch (error) {
      console.error(`Migration ${migration.name} failed:`, error);
      throw error;
    }
  }

  migrationVersion.set(CURRENT_VERSION);
}
