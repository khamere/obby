import { t } from "@lingui/core/macro";
import type * as React from "react";
import { useEffect, useState, useSyncExternalStore } from "react";
import {
  FaCog,
  FaExclamationTriangle,
  FaRedo,
  FaSignInAlt,
  FaTimes,
  FaUnlink,
} from "react-icons/fa";
import { useIsTouchInput } from "../../hooks/useIsTouchInput";
import useStore, { type AppState } from "../../store";
import { getLoginState } from "../../store/helpers";
import type { Server } from "../../types";
import { editConnection } from "./NetworkMenu";

type Trouble = "lost" | "retrying" | "auth" | "refused" | "upstream";

// A bouncer keeps our connection to a network it lost upstream, so only its
// own state for that network tells whether what we send gets through.
function isUpstreamDown(state: AppState, server: Server | undefined): boolean {
  if (!server?.bouncerNetid) return false;
  const bouncer = state.bouncers[server.id];
  const upstream = bouncer?.networks[server.bouncerNetid]?.attributes.state;
  return (
    !bouncer?.isListStale && upstream !== undefined && upstream !== "connected"
  );
}

function getTrouble(server: Server, isUpstreamLost: boolean): Trouble | null {
  if (server.isDisabled) return null;
  if (server.connectionState === "disconnected")
    return server.loginRefused ? "refused" : "lost";
  if (server.connectionState === "reconnecting") return "retrying";
  if (getLoginState(server) === "failed") return "auth";
  if (isUpstreamLost && server.isRegistered) return "upstream";
  return null;
}

const TONES: Record<Trouble, string> = {
  lost: "bg-amber-500/10 border-amber-500/35",
  retrying: "bg-discord-dark-500/25 border-discord-dark-500/60",
  auth: "bg-red-500/10 border-red-500/35",
  refused: "bg-red-500/10 border-red-500/35",
  upstream: "bg-amber-500/10 border-amber-500/35",
};

const ICONS: Record<Trouble, React.ReactNode> = {
  lost: <FaUnlink className="text-amber-400" />,
  retrying: <FaRedo className="text-discord-text-dim animate-spin" />,
  auth: <FaExclamationTriangle className="text-red-400" />,
  refused: <FaExclamationTriangle className="text-red-400" />,
  upstream: <FaUnlink className="text-amber-400" />,
};

// Starting up and short network blips pass in a moment, so we only speak up
// once a problem has lasted long enough to need the user.
const SETTLE_MS: Record<Trouble, number> = {
  lost: 4000,
  retrying: 10000,
  auth: 0,
  refused: 0,
  upstream: 4000,
};

// Losing the link and retrying it are one outage, so closing either strip hides both.
type Outage = "connection" | "auth" | "upstream";
const outageOf = (trouble: Trouble): Outage =>
  trouble === "auth" || trouble === "upstream" ? trouble : "connection";

function isOutageOver(
  server: Server | undefined,
  outage: Outage,
  isUpstreamLost: boolean,
): boolean {
  if (!server || server.isDisabled) return true;
  if (outage === "auth") return getLoginState(server) !== "failed";
  if (outage === "upstream") return !isUpstreamLost;
  return server.isConnected;
}

// A closed strip stays closed in every view of the server until its outage
// ends, so we keep the dismissals outside the component and watch the store
// for servers that recover while no strip shows them.
const dismissed = new Map<string, Outage>();
const listeners = new Set<() => void>();
let stopWatchingServers: (() => void) | undefined;

function notifyDismissals() {
  for (const listener of listeners) listener();
}

function clearEndedDismissal(
  serverId: string,
  server: Server | undefined,
  isUpstreamLost: boolean,
) {
  const outage = dismissed.get(serverId);
  if (!outage || !isOutageOver(server, outage, isUpstreamLost)) return;
  dismissed.delete(serverId);
  notifyDismissals();
}

function clearEndedDismissals(state: AppState) {
  for (const serverId of [...dismissed.keys()]) {
    const server = state.servers.find((s) => s.id === serverId);
    clearEndedDismissal(serverId, server, isUpstreamDown(state, server));
  }
  if (dismissed.size === 0) {
    stopWatchingServers?.();
    stopWatchingServers = undefined;
  }
}

function dismiss(serverId: string, trouble: Trouble) {
  dismissed.set(serverId, outageOf(trouble));
  stopWatchingServers ??= useStore.subscribe?.(clearEndedDismissals);
  notifyDismissals();
}

function useDismissed(serverId: string): Outage | undefined {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => dismissed.get(serverId),
  );
}

function useSettledTrouble(trouble: Trouble | null): Trouble | null {
  const [settled, setSettled] = useState<Trouble | null>(null);
  useEffect(() => {
    if (!trouble) return;
    const timer = setTimeout(() => setSettled(trouble), SETTLE_MS[trouble]);
    return () => {
      clearTimeout(timer);
      setSettled(null);
    };
  }, [trouble]);
  return settled === trouble ? trouble : null;
}

export const ConnectionStrip: React.FC<{ server: Server }> = ({ server }) => {
  const reconnectServer = useStore((state) => state.reconnectServer);
  const isUpstreamLost = useStore((state) => isUpstreamDown(state, server));
  const isTouch = useIsTouchInput();
  const trouble = useSettledTrouble(getTrouble(server, isUpstreamLost));
  const dismissedOutage = useDismissed(server.id);
  useEffect(() => {
    if (dismissedOutage) clearEndedDismissal(server.id, server, isUpstreamLost);
  }, [server, dismissedOutage, isUpstreamLost]);
  if (!trouble || outageOf(trouble) === dismissedOutage) return null;

  const messages: Record<Trouble, string> = {
    lost: t`Connection lost. Reconnect to keep chatting`,
    retrying: t`Reconnecting. Edit the connection if this keeps failing`,
    auth: t`Sign-in failed, so you are chatting as a guest. Log in again or fix your password`,
    refused: t`The server refused your login. Fix your account name or password to connect`,
    upstream: t`Disconnected from ${server.name} on the bouncer`,
  };

  return (
    <div role="status" className={`strip-card ${TONES[trouble]}`}>
      <div className="strip-header">
        <span className="mt-0.5">{ICONS[trouble]}</span>
        <span className="flex-1 min-w-0 break-words">{messages[trouble]}</span>
        <button
          type="button"
          onClick={() => dismiss(server.id, trouble)}
          title={t`Close`}
          aria-label={t`Close`}
          className={`shrink-0 flex items-center justify-center rounded text-discord-text-muted hover:text-discord-text-strong ${isTouch ? "w-11 h-11 -m-2.5" : "w-5 h-5"}`}
        >
          <FaTimes />
        </button>
      </div>
      <div className="flex flex-wrap gap-1.5">
        {trouble === "refused" ? (
          <>
            <button
              type="button"
              className="strip-action button-primary"
              onClick={() =>
                editConnection(server.bouncerServerId ?? server.id, "auth")
              }
            >
              <FaSignInAlt />
              {t`Log in again`}
            </button>
            <button
              type="button"
              className="strip-action bg-discord-dark-500/40 text-discord-text-normal hover:bg-discord-dark-500/70 hover:text-white"
              onClick={() => reconnectServer(server.id)}
            >
              <FaRedo />
              {t`Reconnect`}
            </button>
          </>
        ) : trouble === "auth" ? (
          <button
            type="button"
            className="strip-action button-primary"
            onClick={() =>
              server.bouncerServerId
                ? reconnectServer(server.id)
                : editConnection(server.id, "auth")
            }
          >
            <FaSignInAlt />
            {t`Log in again`}
          </button>
        ) : (
          <>
            {trouble === "lost" && (
              <button
                type="button"
                className="strip-action button-primary"
                onClick={() => reconnectServer(server.id)}
              >
                <FaRedo />
                {t`Reconnect`}
              </button>
            )}
            <button
              type="button"
              className="strip-action bg-discord-dark-500/40 text-discord-text-normal hover:bg-discord-dark-500/70 hover:text-white"
              onClick={() => editConnection(server.id)}
              title={t`Edit connection`}
              aria-label={t`Edit connection`}
            >
              <FaCog />
              {t`Edit`}
            </button>
          </>
        )}
      </div>
    </div>
  );
};

export default ConnectionStrip;
