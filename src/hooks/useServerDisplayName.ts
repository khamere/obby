import ircClient from "../lib/ircClient";
import { distinctServerName } from "../lib/serverDisplayName";
import useStore from "../store";
import type { Server } from "../types";

export function useServerDisplayName(server: Server | undefined): string {
  return useStore((state) =>
    server
      ? distinctServerName(server, state, (id) => ircClient.getNick(id))
      : "",
  );
}
