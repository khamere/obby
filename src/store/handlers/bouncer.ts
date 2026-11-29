import type { StoreApi } from "zustand";
import ircClient from "../../lib/ircClient";
import type { BouncerNetwork, BouncerState } from "../../types";
import { generateDeterministicId } from "../helpers";
import type { AppState } from "../index";
import * as storage from "../localStorage";
import { settleSavedHistory } from "./history";

// Module-scope so a single childId only ever dispatches one bind across
// the burst of BOUNCER_NETWORK events that arrive during the initial
// LISTNETWORKS dump.
const autoBindAttempted = new Set<string>();

function autoBindConnectedNetworks(
  store: StoreApi<AppState>,
  bouncerServerId: string,
) {
  const state = store.getState();
  // Skip events that fired against a bouncer CHILD (which itself
  // negotiates the same cap); otherwise we'd recursively bind
  // "grandchildren" off each child.
  const sourceServer = state.servers.find((s) => s.id === bouncerServerId);
  if (sourceServer?.bouncerNetid) return;
  const bouncer = state.bouncers[bouncerServerId];
  if (!bouncer) return;
  for (const net of Object.values(bouncer.networks)) {
    if (net.attributes.state !== "connected") continue;
    const childId = generateDeterministicId(bouncerServerId, net.netid);
    if (autoBindAttempted.has(childId)) continue;
    if (state.servers.some((s) => s.id === childId)) {
      autoBindAttempted.add(childId);
      continue;
    }
    autoBindAttempted.add(childId);
    void state.bouncerConnectNetwork(bouncerServerId, net.netid);
  }
}

// The bouncer lists its networks only to a control connection it logged in, so a refused network tries the login that just passed.
function retryRefusedNetworks(
  store: StoreApi<AppState>,
  bouncerServerId: string,
) {
  const state = store.getState();
  for (const server of state.servers)
    if (server.bouncerServerId === bouncerServerId && server.loginRefused)
      void state.reconnectServer(server.id);
}

// Helper that lazily creates a BouncerState entry for a serverId.
// We can't always know in advance which servers will turn out to be
// bouncers, so we treat the first BOUNCER-* event from a serverId as
// implicit setup.
function ensureBouncer(
  state: AppState,
  serverId: string,
  patch: Partial<BouncerState> = {},
): AppState["bouncers"] {
  const existing = state.bouncers[serverId];
  const base: BouncerState = existing ?? {
    serverId,
    supported: false,
    notifyEnabled: false,
    networks: {},
    listed: false,
  };
  return { ...state.bouncers, [serverId]: { ...base, ...patch } };
}

type NetworkDeleteTarget = NonNullable<
  AppState["ui"]["disconnectNetworkConfirmTarget"]
>;

function setNetworkDeleteTarget(
  store: StoreApi<AppState>,
  target: NetworkDeleteTarget | null,
) {
  store.setState((state) => ({
    ui: { ...state.ui, disconnectNetworkConfirmTarget: target },
  }));
}

// A network that was offline at startup has a saved profile and no connection
// here, so we look in both places.
function findChild(state: AppState, childId: string) {
  return (
    state.servers.find((s) => s.id === childId) ??
    storage.servers.load().find((s) => s.id === childId)
  );
}

export type PendingNetworkDelete = {
  childServerId: string;
  shouldDeleteHistory: boolean;
};

export const networkDeleteKey = (serverId: string, netid: string) =>
  `${serverId}:${netid}`;

// A bouncer can hand a deleted network's id to a new network, so we tell
// networks apart by their name and what they connect to as well.
export function networkIdentity(
  network: BouncerNetwork | undefined,
): string | undefined {
  if (!network) return undefined;
  const attrs = network.attributes;
  return [attrs.name, attrs.host, attrs.port].join("\n");
}

// Returns the pending delete of this network and forgets it.
function takePendingDelete(
  store: StoreApi<AppState>,
  serverId: string,
  netid: string,
): PendingNetworkDelete | undefined {
  const key = networkDeleteKey(serverId, netid);
  const pending = store.getState().pendingNetworkDeletes[key];
  if (pending)
    store.setState((state) => {
      const { [key]: _, ...rest } = state.pendingNetworkDeletes;
      return { pendingNetworkDeletes: rest };
    });
  return pending;
}

function closeNetworkDeleteDialog(
  store: StoreApi<AppState>,
  serverId: string,
  netid: string,
) {
  const target = store.getState().ui.disconnectNetworkConfirmTarget;
  if (target?.bouncerServerId === serverId && target.netid === netid)
    setNetworkDeleteTarget(store, null);
}

// A network the bouncer no longer has takes its row, its connection and its
// saved profile with it. Its saved history is deleted only when the bouncer
// itself confirmed our delete that asked for it, and waits to be adopted in
// every other case.
function dropNetwork(
  store: StoreApi<AppState>,
  serverId: string,
  netid: string,
  isConfirmedByBouncer: boolean,
) {
  const childId = generateDeterministicId(serverId, netid);
  autoBindAttempted.delete(childId);
  const pending = takePendingDelete(store, serverId, netid);
  const state = store.getState();
  const child = findChild(state, pending?.childServerId ?? childId);
  if (child)
    void settleSavedHistory(
      child,
      isConfirmedByBouncer && pending?.shouldDeleteHistory === true,
    );
  closeNetworkDeleteDialog(store, serverId, netid);
  const bouncer = state.bouncers[serverId];
  if (bouncer?.networks[netid]) {
    const { [netid]: _, ...networks } = bouncer.networks;
    store.setState((current) => ({
      bouncers: { ...current.bouncers, [serverId]: { ...bouncer, networks } },
    }));
  }
  if (findChild(state, childId)) state.deleteServer(childId);
}

// The pending deletes of one control connection, as netids.
function pendingNetids(state: AppState, serverId: string): string[] {
  const prefix = networkDeleteKey(serverId, "");
  return Object.keys(state.pendingNetworkDeletes)
    .filter((key) => key.startsWith(prefix))
    .map((key) => key.slice(prefix.length));
}

export function registerBouncerHandlers(store: StoreApi<AppState>): void {
  // BOUNCER NETWORK <netid> <attrs|"*">. Either a snapshot (full attrs,
  // e.g. inside a LISTNETWORKS batch or an initial -notify dump) or an
  // incremental update (only changed attrs, in notify mode).
  ircClient.on(
    "BOUNCER_NETWORK",
    ({ serverId, netid, deleted, attributes, batchTag }) => {
      store.setState((state) => {
        const existing = state.bouncers[serverId];
        const base: BouncerState = existing ?? {
          serverId,
          supported: false,
          notifyEnabled: false,
          networks: {},
          listed: false,
        };
        if (deleted) {
          const { [netid]: _, ...rest } = base.networks;
          return {
            bouncers: {
              ...state.bouncers,
              [serverId]: { ...base, networks: rest },
            },
          };
        }
        // Spec: in notify mode, an attr with an empty value is a deletion
        // for that attr. Merge incoming on top of existing and strip those.
        const prev = base.networks[netid]?.attributes ?? {};
        const merged: Record<string, string> = { ...prev };
        for (const [k, v] of Object.entries(attributes)) {
          if (v === "") delete merged[k];
          else merged[k] = v;
        }
        return {
          bouncers: {
            ...state.bouncers,
            [serverId]: {
              ...base,
              networks: {
                ...base.networks,
                [netid]: { netid, attributes: merged },
              },
            },
          },
        };
      });
      // Only the control connection owns names for its bound children.
      const state = store.getState();
      if (
        !deleted &&
        attributes.name &&
        !state.servers.find((s) => s.id === serverId)?.bouncerNetid
      ) {
        const childId = generateDeterministicId(serverId, netid);
        const child = state.servers.find((s) => s.id === childId);
        if (child && child.name !== attributes.name) {
          store.setState((current) => ({
            servers: current.servers.map((s) =>
              s.id === childId ? { ...s, name: attributes.name } : s,
            ),
          }));
        }
        // A bound network's row and saved profile are renamed together, so
        // only a rename or a network we have not bound reads the saved list.
        const saved =
          child?.name === attributes.name ? [] : storage.servers.load();
        if (saved.some((s) => s.id === childId && s.name !== attributes.name)) {
          storage.servers.save(
            saved.map((s) =>
              s.id === childId ? { ...s, name: attributes.name } : s,
            ),
          );
        }
      }
      if (attributes.state === "connected" || (!deleted && attributes.state)) {
        autoBindConnectedNetworks(store, serverId);
      }
      // A network the bouncer lost upstream (state=disconnected) keeps its
      // child here: soju holds our bound connection and rejoins everything
      // when the network is back, and dropping the child would lose its
      // buffers and throw the user onto the bouncer's network list, in the
      // middle of typing. We only forget the auto-bind memory, so a bind is
      // tried again if the child is ever gone when it reconnects. Its
      // finished WHOIS answers stay too: our connection stays registered, so
      // nothing would ask again and an open profile would wait for ever. A
      // network the bouncer deleted takes its child with it.
      if (attributes.state === "disconnected")
        autoBindAttempted.delete(generateDeterministicId(serverId, netid));
      if (deleted) dropNetwork(store, serverId, netid, true);
      else if (batchTag) snapshots.get(`${serverId}:${batchTag}`)?.add(netid);
    },
  );

  // The netids each open soju.im/bouncer-networks batch has listed so far,
  // keyed by `${serverId}:${batchId}`.
  const snapshots = new Map<string, Set<string>>();

  // A bouncer without the notify capability sends no BOUNCER NETWORK line for
  // a delete, so its acknowledgement is where we drop the network.
  ircClient.on("BOUNCER_DELNETWORK_OK", ({ serverId, netid }) => {
    dropNetwork(store, serverId, netid, true);
  });

  // An answer counts only on the session that sent the delete, so a dropped
  // control connection ends every pending delete and any network list it was
  // sending. Our rows are stale from here until the list of the next session.
  ircClient.on("connectionStateChange", ({ serverId, connectionState }) => {
    if (connectionState === "connected") return;
    for (const key of snapshots.keys())
      if (key.startsWith(`${serverId}:`)) snapshots.delete(key);
    // Each session acknowledges the notify capability itself, so we wait for the next one to say it sends its list unasked.
    if (store.getState().bouncers[serverId])
      store.setState((state) => ({
        bouncers: ensureBouncer(state, serverId, {
          isListStale: true,
          notifyEnabled: false,
        }),
      }));
    for (const netid of pendingNetids(store.getState(), serverId))
      takePendingDelete(store, serverId, netid);
    const target = store.getState().ui.disconnectNetworkConfirmTarget;
    if (target?.bouncerServerId === serverId && target.status === "deleting")
      setNetworkDeleteTarget(store, { ...target, status: "unanswered" });
  });

  // Only a bouncer with the notify capability sends its network list on its
  // own after a login, so we ask the others for it while our rows are stale.
  ircClient.on("ready", ({ serverId }) => {
    const state = store.getState();
    const bouncer = state.bouncers[serverId];
    if (!bouncer?.isListStale || bouncer.notifyEnabled) return;
    if (state.servers.find((s) => s.id === serverId)?.bouncerNetid) return;
    state.bouncerListNetworks(serverId);
  });

  // Errors from any subcommand. Stash on the bouncer state so the UI
  // can pick them up reactively (toast / inline form error).
  ircClient.on(
    "BOUNCER_FAIL",
    ({ serverId, code, subcommand, attribute, netid, description }) => {
      store.setState((state) => ({
        bouncers: ensureBouncer(state, serverId, {
          lastError: { code, subcommand, attribute, netid, description },
        }),
      }));
      // A network connection the bouncer refuses for its own network id was
      // bound to a network that no longer exists. A delete we are waiting on
      // is settled by the control connection's answer, which carries the
      // history choice.
      const network = store.getState().servers.find((s) => s.id === serverId);
      if (
        code === "INVALID_NETID" &&
        network?.bouncerServerId &&
        netid !== undefined &&
        network.bouncerNetid === netid
      ) {
        const key = networkDeleteKey(network.bouncerServerId, netid);
        if (!store.getState().pendingNetworkDeletes[key])
          dropNetwork(store, network.bouncerServerId, netid, false);
        return;
      }
      if (subcommand.toUpperCase() !== "DELNETWORK") return;
      // A failure that names no network answers the only delete we sent.
      const pending = pendingNetids(store.getState(), serverId);
      const refusedNetid = netid ?? (pending.length === 1 ? pending[0] : "");
      if (!pending.includes(refusedNetid)) return;
      // The bouncer has no such network, which is what the delete asked for.
      if (code === "INVALID_NETID") {
        dropNetwork(store, serverId, refusedNetid, false);
        return;
      }
      takePendingDelete(store, serverId, refusedNetid);
      const target = store.getState().ui.disconnectNetworkConfirmTarget;
      if (target?.bouncerServerId === serverId && target.netid === refusedNetid)
        setNetworkDeleteTarget(store, {
          ...target,
          status: "refused",
          refusal: description,
        });
    },
  );

  // CAP ACK plumbing: CAP_ACKNOWLEDGED fires once per acked cap with the
  // cap name in `key`. Mark supported when bouncer-networks is acked, and
  // notifyEnabled when the -notify variant is acked (the latter lets us
  // skip an explicit LISTNETWORKS since the server pushes the initial
  // dump unprompted).
  ircClient.on("CAP_ACKNOWLEDGED", ({ serverId, key }) => {
    const supported = key === "soju.im/bouncer-networks";
    const notify = key === "soju.im/bouncer-networks-notify";
    if (!supported && !notify) return;
    store.setState((state) => ({
      bouncers: ensureBouncer(state, serverId, {
        supported: supported || state.bouncers[serverId]?.supported || false,
        notifyEnabled:
          notify || state.bouncers[serverId]?.notifyEnabled || false,
      }),
      servers:
        supported && !state.servers.find((s) => s.id === serverId)?.bouncerNetid
          ? state.servers.map((s) =>
              s.id === serverId ? { ...s, isBouncerControl: true } : s,
            )
          : state.servers,
    }));
  });

  // ISUPPORT BOUNCER_NETID tells us this connection is currently bound
  // to a specific upstream network. Empty value (or missing) means it's
  // a control connection.
  ircClient.on("ISUPPORT", ({ serverId, key, value }) => {
    if (key !== "BOUNCER_NETID") return;
    store.setState((state) => ({
      bouncers: ensureBouncer(state, serverId, {
        boundNetid: value || undefined,
      }),
    }));
  });

  // Batch references are unique per connection only, so we key each open
  // network list by its server as well.
  ircClient.on("BATCH_START", ({ serverId, batchId, type }) => {
    // Batch references repeat, so one opened as anything else ends a list
    // we still hold under the same reference.
    if (type === "soju.im/bouncer-networks")
      snapshots.set(`${serverId}:${batchId}`, new Set());
    else snapshots.delete(`${serverId}:${batchId}`);
  });
  ircClient.on("BATCH_END", ({ serverId, batchId }) => {
    const batchKey = `${serverId}:${batchId}`;
    const listedNetids = snapshots.get(batchKey);
    if (!listedNetids) return;
    snapshots.delete(batchKey);
    // The batch is the bouncer's whole network list, so a network we still
    // hold or have saved that is missing from it was deleted while we were
    // not listening.
    const held = Object.keys(
      store.getState().bouncers[serverId]?.networks ?? {},
    );
    const saved = storage.servers
      .load()
      .flatMap((s) =>
        s.bouncerServerId === serverId && s.bouncerNetid
          ? [s.bouncerNetid]
          : [],
      );
    for (const netid of new Set([...held, ...saved]))
      if (!listedNetids.has(netid)) dropNetwork(store, serverId, netid, false);
    // The dialog asked about one network, so it closes when its id names
    // another one by now. A dialog opened before we knew the network takes
    // what this list says it is.
    const target = store.getState().ui.disconnectNetworkConfirmTarget;
    if (target?.bouncerServerId === serverId) {
      const identity = networkIdentity(
        store.getState().bouncers[serverId]?.networks[target.netid],
      );
      if (target.identity === undefined)
        setNetworkDeleteTarget(store, { ...target, identity });
      else if (target.identity !== identity)
        setNetworkDeleteTarget(store, null);
    }
    store.setState((state) => ({
      bouncers: ensureBouncer(state, serverId, {
        listed: true,
        isListStale: false,
      }),
    }));
    autoBindConnectedNetworks(store, serverId);
    retryRefusedNetworks(store, serverId);
  });
}
