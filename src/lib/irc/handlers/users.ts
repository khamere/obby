import type { IRCClientContext } from "../IRCClientContext";
import { getHostFromNuh, getNickFromNuh, getUserFromNuh } from "../utils";

export function handleNick(
  ctx: IRCClientContext,
  serverId: string,
  source: string,
  parv: string[],
  mtags: Record<string, string> | undefined,
): void {
  const oldNick = getNickFromNuh(source);
  let newNick = parv[0];

  if (newNick.startsWith(":")) {
    newNick = newNick.substring(1);
  }

  // A nick change the server plays back from history happened when the nick we hold now may have been someone else's, so we keep our nick as it is.
  const isFromHistory =
    !!mtags?.batch &&
    ctx.activeBatches.get(serverId)?.get(mtags.batch)?.type === "chathistory";

  if (!isFromHistory && oldNick === ctx.nicks.get(serverId)) {
    ctx.nicks.set(serverId, newNick);
    const currentUser = ctx.currentUsers.get(serverId);
    if (currentUser) {
      ctx.currentUsers.set(serverId, {
        ...currentUser,
        username: newNick,
      });
    }
  }

  // A nick change replayed from history carries a batch and renames nobody now.
  if (!mtags?.batch) ctx.renameWaitingReceiver(serverId, oldNick, newNick);

  ctx.triggerEvent("NICK", {
    serverId,
    mtags,
    batchTag: mtags?.batch,
    oldNick,
    newNick,
  });
}

export function handleQuit(
  ctx: IRCClientContext,
  serverId: string,
  source: string,
  parv: string[],
  mtags: Record<string, string> | undefined,
): void {
  const username = getNickFromNuh(source);
  const reason = parv.join(" ");
  ctx.triggerEvent("QUIT", {
    serverId,
    username,
    reason,
    batchTag: mtags?.batch,
    time: mtags?.time,
    account: mtags?.account,
  });
}

export function handleAway(
  ctx: IRCClientContext,
  serverId: string,
  source: string,
  parv: string[],
  _mtags: Record<string, string> | undefined,
): void {
  const username = getNickFromNuh(source);
  const awayMessage = parv.length > 0 ? parv.join(" ") : undefined;
  ctx.triggerEvent("AWAY", {
    serverId,
    username,
    awayMessage,
  });
}

export function handleChghost(
  ctx: IRCClientContext,
  serverId: string,
  source: string,
  parv: string[],
  _mtags: Record<string, string> | undefined,
): void {
  const username = getNickFromNuh(source);
  const newUser = parv[0];
  const newHost = parv[1];
  // Track our own ident/host — works with chghost alone, and is guaranteed with draft/whoami
  if (username === ctx.nicks.get(serverId)) {
    ctx.myIdents.set(serverId, newUser);
    ctx.myHosts.set(serverId, newHost);
  }
  ctx.triggerEvent("CHGHOST", {
    serverId,
    username,
    newUser,
    newHost,
  });
}

export function handleJoin(
  ctx: IRCClientContext,
  serverId: string,
  source: string,
  parv: string[],
  mtags: Record<string, string> | undefined,
): void {
  const username = getNickFromNuh(source);
  const channelName = parv[0][0] === ":" ? parv[0].substring(1) : parv[0];
  // Our own join shows the user and host the server relays our lines with, and a replayed one may show an older host.
  const userHost = /^[^!@]+!([^@]+)@(.+)$/.exec(source);
  if (
    userHost &&
    !mtags?.batch &&
    username.toLowerCase() === ctx.nicks.get(serverId)?.toLowerCase()
  ) {
    ctx.myIdents.set(serverId, userHost[1]);
    ctx.myHosts.set(serverId, userHost[2]);
  }

  let account: string | undefined;
  let realname: string | undefined;

  if (parv.length >= 2) {
    account = parv[1] === "*" ? undefined : parv[1];
    if (parv.length >= 3) {
      realname = parv.slice(2).join(" ");
    }
  }

  ctx.triggerEvent("JOIN", {
    serverId,
    username,
    channelName,
    batchTag: mtags?.batch,
    time: mtags?.time,
    account,
    realname,
  });
}

export function handlePart(
  ctx: IRCClientContext,
  serverId: string,
  source: string,
  parv: string[],
  mtags: Record<string, string> | undefined,
): void {
  const username = getNickFromNuh(source);
  const channelName = parv[0];
  parv[0] = "";
  const reason = parv.join(" ").trim();
  ctx.triggerEvent("PART", {
    serverId,
    username,
    channelName,
    reason,
    batchTag: mtags?.batch,
    time: mtags?.time,
  });
}

// Whitespace and the characters that split a mask or a list of targets are in no server's nicks.
const isNick = (name: string) => !/[\s,*?!@]/.test(name);

export function handleKick(
  ctx: IRCClientContext,
  serverId: string,
  source: string,
  parv: string[],
  mtags: Record<string, string> | undefined,
): void {
  const username = getNickFromNuh(source);
  const channelName = parv[0];
  const target = parv[1];
  // A kick that names no channel or nobody removes no one, and a reason standing where the nick belongs names nobody.
  if (!channelName || !target || !isNick(target)) return;
  parv[0] = "";
  parv[1] = "";
  const reason = parv.join(" ").trim();
  ctx.triggerEvent("KICK", {
    serverId,
    mtags,
    username,
    channelName,
    target,
    reason,
  });
}

export function handleInvite(
  ctx: IRCClientContext,
  serverId: string,
  source: string,
  parv: string[],
  mtags: Record<string, string> | undefined,
): void {
  const inviter = getNickFromNuh(source);
  const target = parv[0];
  const channel = parv[1];
  ctx.triggerEvent("INVITE", {
    serverId,
    mtags,
    inviter,
    target,
    channel,
  });
}

export function handleRplInviting(
  ctx: IRCClientContext,
  serverId: string,
  _source: string,
  parv: string[],
  _mtags: Record<string, string> | undefined,
): void {
  // parv: [yourNick, invitedNick, #channel]
  const target = parv[1];
  const channel = parv[2];
  if (!target || !channel) return;
  ctx.triggerEvent("INVITE_SENT", { serverId, target, channel });
}

export function handleSetname(
  ctx: IRCClientContext,
  serverId: string,
  source: string,
  parv: string[],
  _mtags: Record<string, string> | undefined,
): void {
  const user = getNickFromNuh(source);
  const realname = parv.join(" ");
  // Pass ident+host from the source NUH so the store can initialise self-prefix
  // on the draft/whoami registration-burst SETNAME (source is a full nick!ident@host)
  const ident = source.includes("!") ? getUserFromNuh(source) : undefined;
  const host = source.includes("@") ? getHostFromNuh(source) : undefined;
  ctx.triggerEvent("SETNAME", {
    serverId,
    user,
    realname,
    ident,
    host,
  });
}

export function handleRplUnaway(
  ctx: IRCClientContext,
  serverId: string,
  _source: string,
  parv: string[],
  _mtags: Record<string, string> | undefined,
): void {
  const message = parv.slice(1).join(" ");
  ctx.triggerEvent("RPL_UNAWAY", {
    serverId,
    message,
  });
}

export function handleRplNowaway(
  ctx: IRCClientContext,
  serverId: string,
  _source: string,
  parv: string[],
  _mtags: Record<string, string> | undefined,
): void {
  const message = parv.slice(1).join(" ");
  ctx.triggerEvent("RPL_NOWAWAY", {
    serverId,
    message,
  });
}

export function handleRplAway(
  ctx: IRCClientContext,
  serverId: string,
  _source: string,
  parv: string[],
  _mtags: Record<string, string> | undefined,
): void {
  const nick = parv[1];
  const awayMessage = parv.slice(2).join(" ");
  ctx.triggerEvent("RPL_AWAY", {
    serverId,
    nick,
    awayMessage,
  });
}

export function handleNickError431(
  ctx: IRCClientContext,
  serverId: string,
  _source: string,
  parv: string[],
  _mtags: Record<string, string> | undefined,
): void {
  const message = parv.join(" ");
  ctx.triggerEvent("NICK_ERROR", {
    serverId,
    code: "431",
    error: "No nickname given",
    message,
  });
}

export function handleNickError432(
  ctx: IRCClientContext,
  serverId: string,
  _source: string,
  parv: string[],
  _mtags: Record<string, string> | undefined,
): void {
  const nick = parv[1];
  const message = parv.slice(2).join(" ");
  ctx.triggerEvent("NICK_ERROR", {
    serverId,
    code: "432",
    error: "Invalid nickname",
    nick,
    message,
  });
}

export function handleNickError433(
  ctx: IRCClientContext,
  serverId: string,
  _source: string,
  parv: string[],
  _mtags: Record<string, string> | undefined,
): void {
  const nick = parv[1];
  const message = parv.slice(2).join(" ");
  ctx.triggerEvent("NICK_ERROR", {
    serverId,
    code: "433",
    error: "Nickname already in use",
    nick,
    message,
  });
}

export function handleNickError436(
  ctx: IRCClientContext,
  serverId: string,
  _source: string,
  parv: string[],
  _mtags: Record<string, string> | undefined,
): void {
  const nick = parv[1];
  const message = parv.slice(2).join(" ");
  ctx.triggerEvent("NICK_ERROR", {
    serverId,
    code: "436",
    error: "Nickname collision",
    nick,
    message,
  });
}
