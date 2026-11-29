import { t } from "@lingui/core/macro";
import type { BouncerNetwork, BouncerState, Server } from "../types";

function hostname(address: string): string {
  try {
    const url = new URL(
      address.includes("://") ? address : `ircs://${address}`,
    );
    return url.hostname.toLowerCase().replace(/\.$/, "");
  } catch {
    return "";
  }
}

export function serverDisplayName(
  server: Server,
  network?: BouncerNetwork,
): string {
  if (server.bouncerNetid) {
    // A known nameless network must not prefer a stale or generated saved name.
    const name = network ? network.attributes.name : server.name;
    return name || server.networkName || server.name || "";
  }
  // Add Server saves the address as the name when none was typed, and only a typed name tells two logins to one network apart.
  const isTypedName =
    !!server.name && hostname(server.name) !== hostname(server.host);
  if (isTypedName) return server.name;
  return server.networkName || server.name || "";
}

/** The display name, with the nick added when another entry shows the same name. */
export function distinctServerName(
  server: Server,
  state: {
    servers: Server[];
    bouncers: Record<string, Pick<BouncerState, "networks">>;
  },
  nickOf: (serverId: string) => string | undefined,
): string {
  const nameOf = (s: Server) =>
    serverDisplayName(
      s,
      s.bouncerServerId && s.bouncerNetid
        ? state.bouncers[s.bouncerServerId]?.networks[s.bouncerNetid]
        : undefined,
    );
  const name = nameOf(server);
  const nick = nickOf(server.id);
  if (!name || !nick) return name;
  const key = name.toLowerCase();
  const isShared = state.servers.some(
    (other) => other.id !== server.id && nameOf(other).toLowerCase() === key,
  );
  return isShared ? t`${name} (${nick})` : name;
}
