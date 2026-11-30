import type { Server, User, WhoisSession } from "../../types";
import type { EventMap, SearchResult } from "./IRCClient";

type EventKey = keyof EventMap;

/**
 * State accumulated while an obby.world/whois parent batch is open
 * and its obby.world/whois-session sub-batches stream in.
 * Indexed by serverId -> parent-batch-ref.
 */
export interface WhoisBuilder {
  /** Target nick the parent BATCH+ line was opened for */
  target: string;
  /**
   * Sessions in arrival order. Each entry begins life when its
   * sub-batch opens; per-session numerics populate the fields.
   * Indexed by sub-batch ref so per-numeric routing can find it.
   */
  sessionsByRef: Map<string, WhoisSession>;
  /**
   * Server-emitted "is connected from N sessions" privacy-summary
   * line, parsed from the 320 inside the parent batch when no
   * sub-batches are present.
   */
  summaryCount?: number;
  /**
   * Security-groups the target is in, in arrival order, populated
   * from the obby.world/whois-security-groups sub-batch.
   */
  securityGroups: string[];
}

export interface IRCClientContext {
  // Data maps accessed within handleMessage branches
  servers: Map<string, Server>;
  nicks: Map<string, string>;
  myIdents: Map<string, string>;
  myHosts: Map<string, string>;
  currentUsers: Map<string, User | null>;
  pongTimeouts: Map<string, NodeJS.Timeout>;
  joinsDuringReady: Map<string, Set<string>>;
  reconnectionTimeouts: Map<string, NodeJS.Timeout>;
  rateLimitedServers: Map<string, number>;
  capNegotiationComplete: Map<string, boolean>;
  /** Per-server accumulated ISUPPORT values.  Needed for the v0.2
   *  `KEY+=value` append form: each chunk arrives as its own
   *  RPL_ISUPPORT line, so the parser must remember the running
   *  concatenation across calls and emit the cumulative total to
   *  downstream consumers. */
  isupportValues: Map<string, Map<string, string>>;
  /** MOTD lines received so far, between RPL_MOTDSTART and RPL_ENDOFMOTD. */
  motdLines: Map<string, string[]>;
  // Whether a MOTD reply answers our own request (true once per request).
  takeMotdRequest(serverId: string): boolean;
  // The registration burst ended: ISUPPORT is known, queued MONITORs go out.
  finishRegistration(serverId: string): void;
  // Someone changed nick, so the lines that wait for them follow.
  renameWaitingReceiver(
    serverId: string,
    oldNick: string,
    newNick: string,
  ): void;
  // The over-long line of ours that a 417 answers, oldest first.
  takeOverlongLine(serverId: string): { label?: string } | undefined;
  // The server answered TAGMSG with "Unknown command"; no more go out.
  noteTagmsgRefused(serverId: string): void;
  // The server called a metadata key invalid, so we no longer ask for it.
  noteInvalidMetadataKey(serverId: string, key: string): void;
  hasLineServerTime: boolean;
  claimSearchAnswer(serverId: string, label: string | undefined): boolean;
  // The server sent 001, so this connection counts as a successful one.
  noteWelcomed(serverId: string): void;
  // The server turned our login down before welcoming us.
  noteLoginRefused(serverId: string): void;
  // The server only takes logged-in users.
  noteAccountRequired(serverId: string): void;
  activeBatches: Map<
    string,
    Map<
      string,
      {
        type: string;
        parameters?: string[];
        messages: string[];
        concatFlags?: boolean[];
        searchResults?: SearchResult[];
        sender?: string;
        messageIds?: string[];
        timestamps?: Date[];
        batchMsgId?: string;
        batchTime?: Date;
        batchTags?: Record<string, string>;
        historyMessageCount?: number;
        historyOldestTime?: string;
        historyOldestMsgid?: string;
      }
    >
  >;
  /**
   * In-flight obby.world/whois parent batches. Sub-batch numerics
   * accumulate into the matching builder's sessionsByRef; on parent
   * BATCH close the builder is flushed to a single event.
   * Indexed by serverId -> parent batch ref.
   */
  whoisBuilders: Map<string, Map<string, WhoisBuilder>>;

  // Public methods
  sendRaw(serverId: string, command: string): void;
  // CAP END that first emits a queued `BOUNCER BIND <netid>` if this
  // serverId was marked as a bouncer child. Centralised so the
  // bind-before-end invariant lives in one place.
  sendCapEnd(serverId: string): void;
  triggerEvent<K extends EventKey>(event: K, data: EventMap[K]): void;

  // Private methods exposed for handlers
  isRateLimitError(message: string): boolean;
  startWebSocketPing(serverId: string): void;
  clearPongTimeout(serverId: string): void;
  userOnConnect(serverId: string): void;
  onCapLs(serverId: string, caps: string, isFinal: boolean): void;
  onCapAck(serverId: string, caps: string): void;
  onCapNak(serverId: string, caps: string): void;
  onCapNew(serverId: string, caps: string): void;
  onCapDel(serverId: string, caps: string): void;
}
