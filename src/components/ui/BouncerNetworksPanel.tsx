import type { MessageDescriptor } from "@lingui/core";
import { msg, plural } from "@lingui/core/macro";
import { Trans, useLingui } from "@lingui/react/macro";
import type React from "react";
import { useEffect, useMemo, useState } from "react";
import {
  FaArrowLeft,
  FaArrowRight,
  FaExclamationCircle,
  FaLayerGroup,
  FaPencilAlt,
  FaPlay,
  FaPlus,
  FaSignInAlt,
  FaTrash,
} from "react-icons/fa";
import { v5 as uuidv5 } from "uuid";
import { useIsTouchInput } from "../../hooks/useIsTouchInput";
import { useMediaQuery } from "../../hooks/useMediaQuery";
import ircClient from "../../lib/ircClient";
import useStore from "../../store";
import type { BouncerNetwork } from "../../types";
import { editConnection } from "../layout/NetworkMenu";
import { BouncerNetworkForm } from "./BouncerNetworkForm";

interface BouncerNetworksPanelProps {
  bouncerServerId: string;
}

type Mode =
  | { kind: "list" }
  | { kind: "add" }
  | { kind: "edit"; netid: string };

const STATE_COPY: Record<
  string,
  { label: MessageDescriptor; dotClass: string; pulse?: boolean }
> = {
  connected: { label: msg`Connected`, dotClass: "bg-green-400" },
  connecting: {
    label: msg`Connecting…`,
    dotClass: "bg-yellow-400",
    pulse: true,
  },
  disconnected: { label: msg`Disconnected`, dotClass: "bg-discord-text-muted" },
};

// Must mirror CHANNEL_NAMESPACE in src/store/index.ts. The bouncerConnectNetwork
// action derives child server ids by hashing (parentId, netid) under this
// namespace; we recompute it here so the row can tell whether a child binding
// already exists.
const CHILD_NAMESPACE = "6ba7b810-9dad-11d1-80b4-00c04fd430c8";

function rankNetwork(n: BouncerNetwork): number {
  const s = n.attributes.state;
  if (s === "connected") return 0;
  if (s === "connecting") return 1;
  if (s === "disconnected") return 2;
  return 3;
}

const BouncerNetworksPanelFor: React.FC<BouncerNetworksPanelProps> = ({
  bouncerServerId,
}) => {
  const { t, i18n } = useLingui();
  const bouncer = useStore((s) => s.bouncers[bouncerServerId]);
  const server = useStore((s) =>
    s.servers.find((srv) => srv.id === bouncerServerId),
  );
  const isTouch = useIsTouchInput();
  // The connection strip in the channel list offers the login, so we repeat
  // it only where that list is off screen.
  const isNarrowView = useMediaQuery();
  const isChannelListVisible = useStore((s) => s.ui.isChannelListVisible);
  const showLoginAction = isNarrowView || !isChannelListVisible;
  const servers = useStore((s) => s.servers);
  const bouncerAddNetwork = useStore((s) => s.bouncerAddNetwork);
  const bouncerChangeNetwork = useStore((s) => s.bouncerChangeNetwork);
  const bouncerConnectNetwork = useStore((s) => s.bouncerConnectNetwork);
  const requestDeleteBouncerNetwork = useStore(
    (s) => s.requestDeleteBouncerNetwork,
  );
  const bouncerListNetworks = useStore((s) => s.bouncerListNetworks);
  const selectServer = useStore((s) => s.selectServer);
  const pendingBouncerEdit = useStore((s) => s.ui.pendingBouncerEdit);
  const consumePendingBouncerEdit = useStore(
    (s) => s.consumePendingBouncerEdit,
  );

  const [mode, setMode] = useState<Mode>({ kind: "list" });
  const [pendingFor, setPendingFor] = useState<string | null>(null);
  const [confirmedSuccessFor, setConfirmedSuccessFor] = useState<string | null>(
    null,
  );

  const networks = useMemo(() => {
    if (!bouncer) return [];
    return Object.values(bouncer.networks).sort((a, b) => {
      const ra = rankNetwork(a);
      const rb = rankNetwork(b);
      if (ra !== rb) return ra - rb;
      const na = a.attributes.name || a.netid;
      const nb = b.attributes.name || b.netid;
      return na.localeCompare(nb);
    });
  }, [bouncer]);

  // Briefly highlight a row after its ADD/CHANGE/DEL has been acked.
  useEffect(() => {
    if (!confirmedSuccessFor) return;
    const timer = setTimeout(() => setConfirmedSuccessFor(null), 1400);
    return () => clearTimeout(timer);
  }, [confirmedSuccessFor]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: store actions have unstable refs
  useEffect(() => {
    if (!pendingBouncerEdit) return;
    if (pendingBouncerEdit.bouncerServerId !== bouncerServerId) return;
    setMode({ kind: "edit", netid: pendingBouncerEdit.netid });
    consumePendingBouncerEdit();
  }, [pendingBouncerEdit, bouncerServerId]);

  // The bouncer answers an add or a change with an acknowledgement or a FAIL,
  // however long that takes, so the form stays open until one arrives.
  const notifyEnabled = bouncer?.notifyEnabled;
  // biome-ignore lint/correctness/useExhaustiveDependencies: store actions have unstable refs
  useEffect(() => {
    if (!pendingFor) return;
    const settle = ({
      serverId,
      netid,
    }: {
      serverId: string;
      netid: string;
    }) => {
      if (serverId !== bouncerServerId) return;
      if (pendingFor !== "*" && netid !== pendingFor) return;
      if (pendingFor !== "*") setConfirmedSuccessFor(pendingFor);
      setMode({ kind: "list" });
      setPendingFor(null);
      // Only a bouncer with the notify capability sends the changed network on its own.
      if (!notifyEnabled) bouncerListNetworks(bouncerServerId);
    };
    if (pendingFor === "*") {
      ircClient.on("BOUNCER_ADDNETWORK_OK", settle);
      return () => ircClient.deleteHook("BOUNCER_ADDNETWORK_OK", settle);
    }
    ircClient.on("BOUNCER_CHANGENETWORK_OK", settle);
    return () => ircClient.deleteHook("BOUNCER_CHANGENETWORK_OK", settle);
  }, [pendingFor, bouncerServerId, notifyEnabled]);

  // An answer comes only on the session that got the request, so a dropped
  // control connection leaves the form free to send it again.
  const isConnected = server?.isConnected;
  useEffect(() => {
    if (!isConnected && pendingFor) setPendingFor(null);
  }, [isConnected, pendingFor]);

  const lastError = bouncer?.lastError;
  const errorForForm = useMemo(() => {
    if (!lastError || !pendingFor) return undefined;
    if (pendingFor === "*" && lastError.subcommand !== "ADDNETWORK")
      return undefined;
    if (pendingFor !== "*" && lastError.subcommand !== "CHANGENETWORK")
      return undefined;
    if (
      pendingFor !== "*" &&
      lastError.netid &&
      lastError.netid !== pendingFor &&
      lastError.netid !== "*"
    )
      return undefined;
    return lastError;
  }, [lastError, pendingFor]);

  const onSubmitAdd = (attrs: Record<string, string>) => {
    setPendingFor("*");
    bouncerAddNetwork(bouncerServerId, attrs);
  };
  const onSubmitEdit = (netid: string, attrs: Record<string, string>) => {
    setPendingFor(netid);
    bouncerChangeNetwork(bouncerServerId, netid, attrs);
  };
  const onConnectOrOpen = async (netid: string) => {
    const childId = uuidv5(`${bouncerServerId}:${netid}`, CHILD_NAMESPACE);
    const existing = servers.find((s) => s.id === childId);
    if (existing) {
      selectServer(childId, { clearSelection: true });
      return;
    }
    const result = await bouncerConnectNetwork(bouncerServerId, netid);
    // bouncerConnectNetwork seeds an in-memory Server with the computed
    // childId before resolving, and the network can be deleted while it
    // connects, so we open the row only while it is still there.
    if (useStore.getState().servers.some((s) => s.id === childId))
      selectServer(childId, { clearSelection: true });
    return result;
  };

  // A finger has no hover, so on touch the row actions always show and are
  // large enough to hit; with a mouse they appear on hover or keyboard focus.
  const rowActionClass = `rounded text-discord-text-muted hover:bg-discord-dark-300 ${
    isTouch
      ? "w-11 h-11 shrink-0 flex items-center justify-center"
      : "p-2 opacity-0 group-hover:opacity-100 focus-visible:opacity-100 transition-opacity"
  }`;

  const editingNetwork =
    mode.kind === "edit" ? bouncer?.networks[mode.netid] : undefined;

  // The network being edited can be deleted under the form, which leaves
  // nothing to edit.
  const isEditingGoneNetwork = mode.kind === "edit" && !editingNetwork;
  useEffect(() => {
    if (!isEditingGoneNetwork) return;
    setMode({ kind: "list" });
    setPendingFor(null);
  }, [isEditingGoneNetwork]);

  return (
    <div className="flex flex-col h-full overflow-hidden bg-discord-dark-200 text-discord-text-normal">
      <header className="flex flex-wrap items-center gap-3 px-6 py-4 border-b border-discord-dark-300">
        {mode.kind !== "list" ? (
          <button
            type="button"
            onClick={() => {
              setMode({ kind: "list" });
              setPendingFor(null);
            }}
            className="w-9 h-9 rounded-lg bg-discord-dark-300 hover:bg-discord-dark-400 text-discord-text-muted hover:text-discord-text-strong flex items-center justify-center transition-colors"
            aria-label={t`Back to network list`}
          >
            <FaArrowLeft />
          </button>
        ) : (
          <span className="w-9 h-9 rounded-lg bg-discord-primary/20 text-discord-primary flex items-center justify-center shrink-0">
            <FaLayerGroup />
          </span>
        )}
        <div className="min-w-0 flex-1 basis-48">
          <h2 className="text-lg font-semibold text-discord-text-strong break-words">
            {mode.kind === "add" ? (
              <Trans>Add Network</Trans>
            ) : mode.kind === "edit" ? (
              <Trans>
                Edit {editingNetwork?.attributes.name || editingNetwork?.netid}
              </Trans>
            ) : (
              <Trans>Networks on {server?.name ?? bouncerServerId}</Trans>
            )}
          </h2>
          {mode.kind === "list" && (
            <p className="text-xs text-discord-text-muted break-words">
              {networks.length === 0 ? (
                <Trans>No upstream networks yet.</Trans>
              ) : (
                plural(networks.length, {
                  one: "# network — pick one to join",
                  other: "# networks — pick one to join",
                })
              )}
            </p>
          )}
        </div>
        {mode.kind === "list" && networks.length > 0 && (
          <button
            type="button"
            onClick={() => setMode({ kind: "add" })}
            className="flex items-center gap-2 px-3 py-2 rounded button-primary text-sm font-semibold transition-colors"
            data-testid="bouncer-add-network-button"
          >
            <FaPlus /> <Trans>Add Network</Trans>
          </button>
        )}
      </header>

      <div className="overflow-y-auto flex-1 min-h-0">
        {mode.kind === "list" && (
          <div>
            {server?.loginRefused && networks.length === 0 ? (
              <div className="flex flex-col items-center justify-center gap-3 p-10 text-center">
                <FaExclamationCircle className="text-4xl text-red-400" />
                <p className="text-sm text-discord-text-muted max-w-sm">
                  <Trans>
                    The server refused your login. Fix your account name or
                    password to connect
                  </Trans>
                </p>
                {showLoginAction && (
                  <button
                    type="button"
                    onClick={() => editConnection(bouncerServerId, "auth")}
                    className={`mt-2 px-4 py-2 rounded button-primary text-sm font-semibold flex items-center gap-2 transition-colors ${
                      isTouch ? "min-h-11" : ""
                    }`}
                  >
                    <FaSignInAlt /> <Trans>Log in again</Trans>
                  </button>
                )}
              </div>
            ) : !bouncer?.listed && networks.length === 0 ? (
              <div className="flex flex-col items-center justify-center gap-3 p-10 text-discord-text-muted">
                <div className="w-8 h-8 border-2 border-discord-text-muted border-t-transparent rounded-full animate-spin" />
                <p className="text-sm">
                  <Trans>Loading networks from your bouncer…</Trans>
                </p>
              </div>
            ) : networks.length === 0 ? (
              <div className="flex flex-col items-center justify-center gap-3 p-16 text-center">
                <FaLayerGroup className="text-5xl text-discord-text-muted" />
                <div className="text-sm text-discord-text-muted max-w-sm">
                  <Trans>
                    Your bouncer doesn't have any networks yet. Add one to get
                    started.
                  </Trans>
                </div>
                <button
                  type="button"
                  onClick={() => setMode({ kind: "add" })}
                  className="mt-2 px-4 py-2 rounded button-primary text-sm font-semibold flex items-center gap-2 transition-colors"
                >
                  <FaPlus /> <Trans>Add your first network</Trans>
                </button>
              </div>
            ) : (
              <ul className="divide-y divide-discord-dark-300/50">
                {networks.map((net) => {
                  const stateKey = net.attributes.state ?? "disconnected";
                  const visual =
                    STATE_COPY[stateKey] ?? STATE_COPY.disconnected;
                  const isHighlighted = confirmedSuccessFor === net.netid;
                  const childId = uuidv5(
                    `${bouncerServerId}:${net.netid}`,
                    CHILD_NAMESPACE,
                  );
                  const childServer = servers.find((s) => s.id === childId);
                  const childOpen = !!childServer;
                  return (
                    <li
                      key={net.netid}
                      className={`group flex items-center gap-4 px-6 py-4 transition-colors ${
                        isHighlighted
                          ? "bg-green-600/10"
                          : "hover:bg-discord-dark-300/30"
                      }`}
                    >
                      <span className="relative flex items-center justify-center shrink-0">
                        <span
                          className={`w-3 h-3 rounded-full ${visual.dotClass}`}
                          role="img"
                          aria-label={i18n._(visual.label)}
                        />
                        {visual.pulse && (
                          <span
                            className={`absolute w-3 h-3 rounded-full ${visual.dotClass} opacity-70 animate-ping`}
                          />
                        )}
                      </span>
                      <div className="flex-1 min-w-0">
                        <div className="flex flex-wrap items-baseline gap-x-2">
                          <span className="min-w-0 font-semibold text-discord-text-strong break-words">
                            {net.attributes.name || net.netid}
                          </span>
                          <span className="text-xs text-discord-text-muted">
                            {i18n._(visual.label)}
                          </span>
                        </div>
                        <div className="text-xs text-discord-text-muted break-words">
                          {net.attributes.host || <Trans>no host set</Trans>}
                          {net.attributes.port ? `:${net.attributes.port}` : ""}
                          {net.attributes.nickname
                            ? ` · ${net.attributes.nickname}`
                            : ""}
                        </div>
                        {net.attributes.error && (
                          <div className="mt-1 flex items-center gap-1.5 text-xs text-red-400">
                            <FaExclamationCircle />
                            <span className="truncate">
                              {net.attributes.error}
                            </span>
                          </div>
                        )}
                      </div>
                      <button
                        type="button"
                        onClick={() =>
                          setMode({ kind: "edit", netid: net.netid })
                        }
                        className={`${rowActionClass} hover:text-discord-text-strong`}
                        aria-label={t`Edit`}
                        data-testid={`bouncer-row-edit-${net.netid}`}
                      >
                        <FaPencilAlt />
                      </button>
                      <button
                        type="button"
                        onClick={() => onConnectOrOpen(net.netid)}
                        className={`flex items-center gap-2 px-3 py-1.5 rounded text-sm font-semibold transition-colors ${
                          childOpen
                            ? "bg-discord-dark-300 hover:bg-discord-dark-400 text-discord-text-normal"
                            : "bg-discord-primary hover:bg-discord-primary/90 text-white"
                        }`}
                        data-testid={`bouncer-row-connect-${net.netid}`}
                      >
                        {childOpen ? (
                          <>
                            <FaArrowRight />
                            <Trans>Open</Trans>
                          </>
                        ) : (
                          <>
                            <FaPlay />
                            <Trans>Connect</Trans>
                          </>
                        )}
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          requestDeleteBouncerNetwork(
                            bouncerServerId,
                            net.netid,
                          )
                        }
                        className={`${rowActionClass} hover:text-red-400`}
                        aria-label={t`Delete network`}
                        title={t`Delete network`}
                        data-testid={`bouncer-row-delete-${net.netid}`}
                      >
                        <FaTrash />
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        )}

        {mode.kind === "add" && (
          <BouncerNetworkForm
            errorAttribute={errorForForm?.attribute}
            errorMessage={errorForForm?.description}
            isSaving={pendingFor === "*" && !errorForForm}
            onSave={onSubmitAdd}
            onCancel={() => {
              setMode({ kind: "list" });
              setPendingFor(null);
            }}
          />
        )}

        {mode.kind === "edit" && editingNetwork && (
          <BouncerNetworkForm
            key={editingNetwork.netid}
            initial={editingNetwork.attributes}
            errorAttribute={errorForForm?.attribute}
            errorMessage={errorForForm?.description}
            isSaving={pendingFor === editingNetwork.netid && !errorForForm}
            onSave={(attrs) => onSubmitEdit(editingNetwork.netid, attrs)}
            onDelete={() => {
              // Sending a delete clears the bouncer's answer to the change, so
              // we stop waiting for it.
              setPendingFor(null);
              requestDeleteBouncerNetwork(
                bouncerServerId,
                editingNetwork.netid,
              );
            }}
            onCancel={() => {
              setMode({ kind: "list" });
              setPendingFor(null);
            }}
          />
        )}
      </div>
    </div>
  );
};

// Each bouncer numbers its networks on its own, so we start the panel afresh
// when the user switches to another bouncer.
export const BouncerNetworksPanel: React.FC<BouncerNetworksPanelProps> = ({
  bouncerServerId,
}) => (
  <BouncerNetworksPanelFor
    key={bouncerServerId}
    bouncerServerId={bouncerServerId}
  />
);

export default BouncerNetworksPanel;
