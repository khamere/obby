import type { ServerConfig } from "../types";
import { withoutSecrets } from "./helpers";
import { KEYS, migrationVersion } from "./localStorage";

interface Migration {
  version: number;
  name: string;
  run: () => void;
}

function v1_addServerTimestamps(): void {
  const servers = JSON.parse(localStorage.getItem(KEYS.SERVERS) || "[]");
  let needsMigration = false;

  const baseTimestamp = Date.now() - servers.length * 1000;

  const migrated = servers.map((server: ServerConfig, index: number) => {
    if (!server.addedAt) {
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
  const servers: ServerConfig[] = JSON.parse(raw);
  const byId = new Map(servers.map((server) => [server.id, server]));
  const kept = servers
    .filter((s) => !s.bouncerServerId || byId.has(s.bouncerServerId))
    .map((s) => {
      if (!s.bouncerServerId) return s;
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
