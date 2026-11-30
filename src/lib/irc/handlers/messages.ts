import type { WhoisSession } from "../../../types";
import {
  chantypesOf,
  isChannelTarget,
  splitStatusTarget,
  statusmsgOf,
} from "../../ircUtils";
import type { SearchResult } from "../IRCClient";
import type { IRCClientContext } from "../IRCClientContext";
import { getNickFromNuh, getTimestampFromTags } from "../utils";

const isChannelOn = (
  ctx: IRCClientContext,
  serverId: string,
  name: string | undefined,
) => isChannelTarget(name, chantypesOf(ctx.isupportValues.get(serverId)));

const statusTargetOn = (
  ctx: IRCClientContext,
  serverId: string,
  target: string,
) => {
  const isupport = ctx.isupportValues.get(serverId);
  return splitStatusTarget(
    target,
    statusmsgOf(isupport),
    chantypesOf(isupport),
  );
};

// Labeled-response wraps every multi-line server reply (e.g. PRIVMSG-to-away,
// where the server emits both 301 RPL_AWAY and the echo) in a batch whose
// opener carries the `label` tag. Inner messages only have `@batch=ID`, so
// downstream label-matching code (pending-message dedup) needs us to hoist
// the batch's label onto the message.
function inheritLabelFromBatch(
  mtags: Record<string, string> | undefined,
  ctx: IRCClientContext,
  serverId: string,
): Record<string, string> | undefined {
  if (!mtags?.batch || mtags.label) return mtags;
  const batch = ctx.activeBatches.get(serverId)?.get(mtags.batch);
  if (batch?.type !== "labeled-response") return mtags;
  const label = batch.batchTags?.label;
  if (!label) return mtags;
  return { ...mtags, label };
}

/** The label of the command a line answers, read from the line itself or
 *  from the labeled-response batch around it. */
export function replyLabel(
  ctx: IRCClientContext,
  serverId: string,
  mtags: Record<string, string> | undefined,
): string | undefined {
  return inheritLabelFromBatch(mtags, ctx, serverId)?.label;
}

// A server answers a labelled command of several lines inside a labeled-response batch, and those lines answer us now as much as unbatched ones.
export function isLiveReply(
  ctx: IRCClientContext,
  serverId: string,
  mtags: Record<string, string> | undefined,
): boolean {
  if (!mtags?.batch) return true;
  return (
    ctx.activeBatches.get(serverId)?.get(mtags.batch)?.type ===
    "labeled-response"
  );
}

/** ERR_CANNOTSENDTOCHAN (404): "<target> :Cannot send to channel" */
export function handleCannotSendToChan(
  ctx: IRCClientContext,
  serverId: string,
  _source: string,
  parv: string[],
  mtags: Record<string, string> | undefined,
): void {
  const target = parv[1];
  if (!target) return;
  const label = inheritLabelFromBatch(mtags, ctx, serverId)?.label;
  ctx.triggerEvent("SEND_REFUSED", {
    serverId,
    target,
    reason: parv.slice(2).join(" "),
    label,
  });
}

/** ERR_UNKNOWNERROR (400): "<command> [<subcommand>] :<info>" */
export function handleUnknownError(
  ctx: IRCClientContext,
  serverId: string,
  source: string,
  parv: string[],
  mtags: Record<string, string> | undefined,
): void {
  const label = replyLabel(ctx, serverId, mtags);
  if (isLiveReply(ctx, serverId, mtags))
    ctx.triggerEvent("SERVER_REPLY", {
      serverId,
      source,
      numeric: "400",
      text: parv.slice(1).join(" "),
      label,
    });
  if (label)
    ctx.triggerEvent("SEND_FAILED", {
      serverId,
      label,
      reason: parv[parv.length - 1] ?? "",
    });
}

/** ERR_INPUTTOOLONG (417): "<client> :Input line too long" */
export function handleInputTooLong(
  ctx: IRCClientContext,
  serverId: string,
  source: string,
  parv: string[],
  mtags: Record<string, string> | undefined,
): void {
  const reason = parv.slice(1).join(" ");
  if (!mtags?.batch)
    ctx.triggerEvent("SERVER_REPLY", {
      serverId,
      source,
      numeric: "417",
      text: reason,
    });
  const label = ctx.takeOverlongLine(serverId)?.label;
  if (label) ctx.triggerEvent("SEND_FAILED", { serverId, label, reason });
}

const SEARCH_BATCH = "soju.im/search";

// The label sits on the search batch itself or on the batch that wraps it.
function searchLabel(
  ctx: IRCClientContext,
  serverId: string,
  mtags: Record<string, string> | undefined,
): string | undefined {
  if (mtags?.label) return mtags.label;
  const outer = mtags?.batch;
  return outer
    ? ctx.activeBatches.get(serverId)?.get(outer)?.batchTags?.label
    : undefined;
}

// A search answer repeats old messages, so we hand them to whoever asked and
// keep them out of the chat.
function takeSearchResult(
  ctx: IRCClientContext,
  serverId: string,
  result: SearchResult,
): boolean {
  const batchId = result.mtags?.batch;
  const batch = batchId
    ? ctx.activeBatches.get(serverId)?.get(batchId)
    : undefined;
  if (batch?.type !== SEARCH_BATCH || !batch.searchResults) return false;
  batch.searchResults.push(result);
  return true;
}

export function handlePrivmsg(
  ctx: IRCClientContext,
  serverId: string,
  source: string,
  parv: string[],
  mtags: Record<string, string> | undefined,
): void {
  const target = parv[0];
  const { target: channelName, statusPrefix } = statusTargetOn(
    ctx,
    serverId,
    target ?? "",
  );
  const isChannel = isChannelOn(ctx, serverId, channelName);
  const sender = getNickFromNuh(source);
  const message = parv.slice(1).join(" ");

  const batchId = mtags?.batch;
  if (batchId) {
    const serverBatches = ctx.activeBatches.get(serverId);
    const batch = serverBatches?.get(batchId);
    const isSearchResult = takeSearchResult(ctx, serverId, {
      command: "PRIVMSG",
      hasServerTime: ctx.hasLineServerTime,
      sender,
      target,
      message,
      mtags,
      timestamp: getTimestampFromTags(mtags),
    });
    if (isSearchResult) return;
    if (
      batch &&
      (batch.type === "multiline" || batch.type === "draft/multiline")
    ) {
      batch.messages.push(message);

      if (!batch.sender) {
        batch.sender = sender;
      }

      if (mtags?.msgid && batch.messageIds) {
        batch.messageIds.push(mtags.msgid);
      }

      if (batch.timestamps) {
        batch.timestamps.push(getTimestampFromTags(mtags));
      }

      const hasMultilineConcat =
        mtags && mtags["draft/multiline-concat"] !== undefined;
      if (batch.concatFlags) {
        batch.concatFlags.push(!!hasMultilineConcat);
      }

      return;
    }
  }

  const effectiveMtags = inheritLabelFromBatch(mtags, ctx, serverId);

  if (isChannel) {
    ctx.triggerEvent("CHANMSG", {
      serverId,
      mtags: effectiveMtags,
      sender,
      channelName,
      ...(statusPrefix && { statusPrefix }),
      message,
      timestamp: getTimestampFromTags(effectiveMtags),
    });
  } else {
    ctx.triggerEvent("USERMSG", {
      serverId,
      mtags: effectiveMtags,
      sender,
      target,
      message,
      timestamp: getTimestampFromTags(effectiveMtags),
    });
  }
}

export function handleNotice(
  ctx: IRCClientContext,
  serverId: string,
  source: string,
  parv: string[],
  mtags: Record<string, string> | undefined,
): void {
  const target = parv[0];
  const { target: channelName, statusPrefix } = statusTargetOn(
    ctx,
    serverId,
    target ?? "",
  );
  const isChannel = isChannelOn(ctx, serverId, channelName);
  const sender = getNickFromNuh(source);
  const message = parv.slice(1).join(" ");

  const isSearchResult = takeSearchResult(ctx, serverId, {
    command: "NOTICE",
    hasServerTime: ctx.hasLineServerTime,
    sender,
    target,
    message,
    mtags,
    timestamp: getTimestampFromTags(mtags),
  });
  if (isSearchResult) return;

  if (isChannel) {
    ctx.triggerEvent("CHANNNOTICE", {
      serverId,
      mtags,
      sender,
      channelName,
      ...(statusPrefix && { statusPrefix }),
      message,
      timestamp: getTimestampFromTags(mtags),
    });
  } else {
    ctx.triggerEvent("USERNOTICE", {
      serverId,
      mtags,
      sender,
      message,
      timestamp: getTimestampFromTags(mtags),
    });
  }
}

export function handleTagmsg(
  ctx: IRCClientContext,
  serverId: string,
  source: string,
  parv: string[],
  mtags: Record<string, string> | undefined,
): void {
  const rawTarget = parv[0] || "";
  const { target } = statusTargetOn(
    ctx,
    serverId,
    rawTarget.startsWith(":") ? rawTarget.substring(1) : rawTarget,
  );
  const sender = getNickFromNuh(source);
  ctx.triggerEvent("TAGMSG", {
    serverId,
    mtags,
    sender,
    channelName: target,
    timestamp: getTimestampFromTags(mtags),
  });
}

export function handleRedact(
  ctx: IRCClientContext,
  serverId: string,
  source: string,
  parv: string[],
  mtags: Record<string, string> | undefined,
): void {
  const target = parv[0];
  const msgid = parv[1];
  const reason = parv[2] ?? "";
  const sender = getNickFromNuh(source);
  ctx.triggerEvent("REDACT", {
    serverId,
    mtags,
    target,
    msgid,
    reason,
    sender,
  });
}

export function handleBatch(
  ctx: IRCClientContext,
  serverId: string,
  source: string,
  parv: string[],
  mtags: Record<string, string> | undefined,
): void {
  const batchRef = parv[0];
  const isStart = batchRef.startsWith("+");
  const batchId = batchRef.substring(1);
  const sender = getNickFromNuh(source);

  if (isStart) {
    const batchType = parv[1];
    const parameters = parv.slice(2);

    if (!ctx.activeBatches.has(serverId)) {
      ctx.activeBatches.set(serverId, new Map());
    }

    ctx.activeBatches.get(serverId)?.set(batchId, {
      type: batchType,
      parameters,
      sender,
      messages: [],
      ...(batchType === SEARCH_BATCH &&
      ctx.claimSearchAnswer(serverId, searchLabel(ctx, serverId, mtags))
        ? { searchResults: [] }
        : {}),
      timestamps: [],
      concatFlags: [],
      messageIds: [],
      batchMsgId: mtags?.msgid,
      batchTime: mtags?.time ? new Date(mtags.time) : undefined,
      batchTags: mtags,
    });

    // Begin tracking obby.world/whois parent batch.  Sessions accumulate
    // into builder.sessionsByRef as obby.world/whois-session sub-batches
    // open and per-session numerics arrive.
    if (batchType === "obby.world/whois") {
      const target = parameters[0] ?? "";
      if (!ctx.whoisBuilders.has(serverId)) {
        ctx.whoisBuilders.set(serverId, new Map());
      }
      ctx.whoisBuilders.get(serverId)?.set(batchId, {
        target,
        sessionsByRef: new Map(),
        securityGroups: [],
      });
    } else if (batchType === "obby.world/whois-session") {
      // Sub-batch: identify parent via @batch mtag, create the session
      // record up front so per-numeric handlers can find it by sub-ref.
      const parentRef = mtags?.batch;
      const parent = parentRef
        ? ctx.whoisBuilders.get(serverId)?.get(parentRef)
        : undefined;
      if (parent) {
        const ordinal = Number.parseInt(parameters[0] ?? "0", 10) || 0;
        const totalRaw = Number.parseInt(parameters[1] ?? "", 10);
        parent.sessionsByRef.set(batchId, {
          ordinal,
          total: Number.isFinite(totalRaw) ? totalRaw : undefined,
          since: mtags?.["obby.world/since"],
        });
      }
    }

    ctx.triggerEvent("BATCH_START", {
      serverId,
      batchId,
      type: batchType,
      parameters,
      sender,
    });
  } else {
    const serverBatches = ctx.activeBatches.get(serverId);
    const batch = serverBatches?.get(batchId);

    if (
      batch &&
      (batch.type === "multiline" || batch.type === "draft/multiline")
    ) {
      const target =
        batch.parameters && batch.parameters.length > 0
          ? batch.parameters[0]
          : "";
      const sender = batch.sender || "unknown";
      const { target: channelName, statusPrefix } = statusTargetOn(
        ctx,
        serverId,
        target,
      );

      let combinedMessage = "";
      batch.messages.forEach((message, index) => {
        const wasConcat = batch.concatFlags?.[index];

        if (index === 0) {
          combinedMessage = message;
        } else {
          if (wasConcat) {
            combinedMessage += message;
          } else {
            combinedMessage += `\n${message}`;
          }
        }
      });

      ctx.triggerEvent("MULTILINE_MESSAGE", {
        serverId,
        mtags:
          batch.batchTags ||
          (batch.batchMsgId ? { msgid: batch.batchMsgId } : undefined),
        sender,
        channelName: isChannelOn(ctx, serverId, channelName)
          ? channelName
          : undefined,
        target,
        ...(statusPrefix && { statusPrefix }),
        message: combinedMessage,
        lines: batch.messages,
        messageIds: batch.messageIds || [],
        timestamp:
          batch.batchTime ||
          (batch.timestamps && batch.timestamps.length > 0
            ? new Date(Math.min(...batch.timestamps.map((t) => t.getTime())))
            : getTimestampFromTags(mtags)),
      });
    }

    // Finalize obby.world/whois parent batch: emit a single completion
    // event with the assembled sessions array + summary count.
    //
    // The builder may contain real per-session sub-batch records AND
    // a synthesized "implicit" record populated from per-session
    // numerics that landed in the parent batch (single-session /
    // bot / non-privileged-querier path). Prefer the real sub-batch
    // records when present; fall back to the implicit one only when
    // it has substantive data (so we don't show an empty Session 1
    // card for truly minimal WHOIS replies).
    if (batch?.type === "obby.world/whois") {
      const builder = ctx.whoisBuilders.get(serverId)?.get(batchId);
      if (builder) {
        const realSessions: WhoisSession[] = [];
        let implicit: WhoisSession | undefined;
        for (const [key, session] of builder.sessionsByRef.entries()) {
          if (key === "__implicit__") {
            implicit = session;
          } else {
            realSessions.push(session);
          }
        }
        let sessions: WhoisSession[] = realSessions.sort(
          (a, b) => a.ordinal - b.ordinal,
        );
        if (sessions.length === 0 && implicit) {
          // Only emit the implicit if it has at least one populated
          // field beyond `ordinal`. The bot / single-session case
          // typically populates host / TLS / idle etc.; if even that
          // is missing, hide the Sessions section entirely.
          const hasData = Object.keys(implicit).some(
            (k) =>
              k !== "ordinal" &&
              k !== "total" &&
              (implicit as unknown as Record<string, unknown>)[k] !== undefined,
          );
          if (hasData) sessions = [implicit];
        }
        const sessionCount =
          builder.summaryCount !== undefined
            ? builder.summaryCount
            : sessions.length > 0
              ? sessions.length
              : undefined;
        ctx.triggerEvent("OBBY_WHOIS_COMPLETE", {
          serverId,
          nick: builder.target,
          sessions,
          sessionCount,
          securityGroups:
            builder.securityGroups.length > 0
              ? builder.securityGroups
              : undefined,
        });
        ctx.whoisBuilders.get(serverId)?.delete(batchId);
      }
    }

    serverBatches?.delete(batchId);

    if (batch?.type === SEARCH_BATCH && batch.searchResults)
      ctx.triggerEvent("SEARCH_RESULTS", {
        serverId,
        results: batch.searchResults,
        label: searchLabel(ctx, serverId, batch.batchTags),
      });

    ctx.triggerEvent("BATCH_END", {
      serverId,
      batchId,
      ...(batch?.type === "chathistory"
        ? {
            historyMessageCount: batch.historyMessageCount ?? 0,
            historyOldestTime: batch.historyOldestTime,
            historyOldestMsgid: batch.historyOldestMsgid,
          }
        : {}),
    });
  }
}
