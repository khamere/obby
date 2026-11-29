import { t } from "@lingui/core/macro";
import type * as React from "react";
import { useRef } from "react";
import {
  FaCheckCircle,
  FaEllipsisH,
  FaPencilAlt,
  FaUser,
} from "react-icons/fa";
import { useLongPress } from "../../hooks/useLongPress";
import { useHasDraft } from "../../lib/drafts";
import { contextMenuAnchor } from "../../lib/focus";
import { mircToHtml, serverFilehosts } from "../../lib/ircUtils";
import { canShowAvatarUrl, type MediaSettings } from "../../lib/mediaUtils";
import { useMutes } from "../../lib/mutes";
import { chatUnread, mentionCountLabel } from "../../lib/unreadMentions";
import useStore, { loadSavedMetadata } from "../../store";
import type { PrivateChat, Server, User } from "../../types";
import OperatorKey from "../ui/OperatorKey";
import type { DragRowProps } from "./ChannelRow";

function getUserMetadata(server: Server | undefined, username: string) {
  if (!server) return null;

  const savedMetadata = loadSavedMetadata();
  const serverMetadata = savedMetadata[server.id];
  if (serverMetadata?.[username]) {
    return serverMetadata[username];
  }

  for (const channel of server.channels) {
    const user = channel.users.find(
      (u) => u.username.toLowerCase() === username.toLowerCase(),
    );
    if (user?.metadata && Object.keys(user.metadata).length > 0) {
      return user.metadata;
    }
  }

  return null;
}

function getUserFromChannels(server: Server | undefined, username: string) {
  if (!server) return null;

  for (const channel of server.channels) {
    const user = channel.users.find(
      (u) => u.username.toLowerCase() === username.toLowerCase(),
    );
    if (user) return user;
  }

  return null;
}

function renderUserBadges(
  username: string,
  privateChat: PrivateChat | undefined,
  user: User | null,
  showVerified = true,
) {
  const account = privateChat?.account || user?.account;
  const isBot =
    privateChat?.isBot || user?.isBot || user?.metadata?.bot?.value === "true";
  const isIrcOp = user?.isIrcOp || false;

  const isVerified =
    showVerified &&
    account &&
    account !== "0" &&
    username.toLowerCase() === account.toLowerCase();

  if (!isVerified && !isBot && !isIrcOp) return null;

  return (
    <>
      {isVerified && (
        <FaCheckCircle
          className="inline ml-0.5 text-green-500"
          style={{ fontSize: "0.75em", verticalAlign: "baseline" }}
          title={t`Verified account`}
        />
      )}
      {isBot && (
        <span
          className="inline ml-0.5"
          style={{ fontSize: "0.9em" }}
          title={t`Bot`}
        >
          🤖
        </span>
      )}
      {isIrcOp && <OperatorKey className="ml-0.5" />}
    </>
  );
}

interface PrivateChatRowProps {
  privateChat: PrivateChat;
  server: Server | undefined;
  mediaSettings: MediaSettings;
  isSelected: boolean;
  isPrevious: boolean;
  isTouch: boolean;
  hoverClass: string;
  drag?: DragRowProps;
  leading?: React.ReactNode;
  onSelect: () => void;
  onOpenMenu: (anchor: HTMLElement) => void;
}

export const PrivateChatRow: React.FC<PrivateChatRowProps> = ({
  privateChat,
  server,
  mediaSettings,
  isSelected,
  isPrevious,
  isTouch,
  hoverClass,
  drag,
  leading,
  onSelect,
  onOpenMenu,
}) => {
  const rowRef = useRef<HTMLDivElement>(null);
  const longPress = useLongPress({
    onLongPress: () => rowRef.current && onOpenMenu(rowRef.current),
  });

  const hasDraft = useHasDraft(privateChat.serverId, privateChat.username);
  useMutes(); // re-render when mutes change
  const shown = chatUnread(privateChat.serverId, privateChat);
  const isNarrowView = useStore((s) => s.ui.isNarrowView);

  const userMetadata = getUserMetadata(server, privateChat.username);
  const avatarUrl = userMetadata?.avatar?.value;
  const shouldShowAvatar = canShowAvatarUrl(
    avatarUrl,
    serverFilehosts(server),
    mediaSettings,
  );
  const displayName = userMetadata?.["display-name"]?.value;
  const user = getUserFromChannels(server, privateChat.username);
  const showUsernameBadge = !!displayName;
  const chatName = displayName || privateChat.username;

  let secondPart: React.ReactNode = null;
  if (!displayName) {
    const realname = privateChat.realname || user?.realname;
    if (realname) {
      // The whole row is one button, so links and channel names in it stay plain text.
      secondPart = mircToHtml(
        realname,
        `privatechat-${privateChat.id}-realname`,
        undefined,
        false,
      );
    }
  }

  const awayMsg = privateChat.awayMessage;
  const statusText = userMetadata?.status?.value;
  const statusOrAway = awayMsg || statusText;
  const isAway = !!awayMsg;

  if (secondPart && statusOrAway) {
    secondPart = (
      <>
        {secondPart}
        <span className="text-discord-text-muted opacity-50 mx-1.5">•</span>
        <span
          className={`text-discord-text-muted truncate ${isAway ? "italic" : ""}`}
        >
          {statusOrAway}
        </span>
      </>
    );
  } else if (!secondPart && statusOrAway) {
    secondPart = (
      <span
        className={`text-discord-text-muted truncate ${isAway ? "italic" : ""}`}
      >
        {statusOrAway}
      </span>
    );
  }

  return (
    <div
      ref={rowRef}
      {...drag}
      className={`
        group
        px-2 py-1 mb-1 rounded-md flex items-center justify-between max-w-full
        ${isTouch ? "min-h-11" : ""}
        transition-all duration-200 ease-in-out
        shadow-sm
        ${
          isSelected
            ? "bg-black text-white"
            : `bg-discord-dark-400/50 ${hoverClass}`
        }
        ${
          isPrevious && !isSelected
            ? "border-l-2 border-amber-400/70"
            : "border-l-2 border-transparent"
        }
        ${drag?.className ?? ""}
      `}
      style={
        {
          backgroundColor: !isSelected
            ? privateChat.isOnline
              ? privateChat.isAway
                ? "rgba(234, 179, 8, 0.12)" // yellow tint for away
                : undefined // default like channels
              : "rgba(107, 114, 128, 0.08)" // gray tint for offline
            : undefined,
          "--bg-color": isSelected ? "#000" : "rgba(47, 49, 54, 0.5)",
          ...drag?.style,
        } as React.CSSProperties
      }
      onTouchStart={isTouch ? longPress.onTouchStart : undefined}
      onTouchEnd={isTouch ? longPress.onTouchEnd : undefined}
      onTouchMove={isTouch ? longPress.onTouchMove : undefined}
      onTouchCancel={isTouch ? longPress.onTouchCancel : undefined}
      onContextMenu={(e) => {
        if (isTouch) return;
        e.preventDefault();
        onOpenMenu(contextMenuAnchor(e));
      }}
      onClick={() => {
        if (longPress.firedRef.current) {
          longPress.firedRef.current = false;
          return;
        }
        onSelect();
      }}
    >
      {leading}
      {/* We select on the row's click, so this button is how keyboards and screen readers reach the row. */}
      <button
        type="button"
        aria-current={isSelected ? "page" : undefined}
        className="flex items-center justify-between min-w-0 flex-1 text-left"
      >
        <span className="flex items-center gap-2 truncate min-w-0 flex-1">
          {/* User avatar with status indicator */}
          <span className="relative flex-shrink-0">
            {shouldShowAvatar ? (
              <img
                src={avatarUrl}
                alt={privateChat.username}
                className={`rounded-full object-cover ${
                  isSelected ? "w-8 h-8" : "w-6 h-6"
                }`}
                onError={(e) => {
                  // Fallback to FaUser icon on error
                  e.currentTarget.style.display = "none";
                  const parent = e.currentTarget.parentElement;
                  const fallbackIcon = parent?.querySelector(
                    ".fallback-user-icon",
                  );
                  if (fallbackIcon) {
                    (fallbackIcon as HTMLElement).style.display = "block";
                  }
                }}
              />
            ) : (
              <FaUser
                className={`shrink-0 fallback-user-icon ${
                  isSelected ? "text-2xl" : ""
                }`}
              />
            )}
            {/* Fallback icon (hidden by default if avatar exists) */}
            {shouldShowAvatar ? (
              <FaUser
                className={`shrink-0 fallback-user-icon ${
                  isSelected ? "text-2xl" : ""
                }`}
                style={{ display: "none" }}
              />
            ) : null}
            {/* Status indicator */}
            <span
              className={`absolute -bottom-0.5 -right-0.5 w-3 h-3 rounded-full border-2 border-discord-dark-200 ${
                privateChat.isOnline
                  ? privateChat.isAway
                    ? "bg-yellow-500"
                    : "bg-green-500"
                  : "bg-gray-500"
              }`}
              title={
                privateChat.isOnline
                  ? privateChat.isAway
                    ? t`Away`
                    : t`Online`
                  : t`Offline`
              }
            />
          </span>
          <span className="flex flex-col truncate min-w-0">
            {/* Display name or username */}
            <span className="truncate font-medium max-w-full">
              {displayName || privateChat.username}
              {/* Only show verified badge if NO display-name (showing username directly) */}
              {renderUserBadges(
                privateChat.username,
                privateChat,
                user,
                !displayName,
              )}
            </span>
            {/* Badge with nick/realname and status/away message */}
            <span className="flex items-center gap-1.5 text-xs truncate">
              {showUsernameBadge && secondPart ? (
                <>
                  <span
                    className={`bg-gray-300 text-black px-0.5 py-0 rounded font-bold whitespace-nowrap ${
                      isSelected ? "text-[11px]" : "text-[9px]"
                    }`}
                  >
                    {privateChat.username}
                    {renderUserBadges(privateChat.username, privateChat, user)}
                  </span>
                  <span className="text-discord-text-muted opacity-50">•</span>
                  {secondPart}
                </>
              ) : showUsernameBadge ? (
                <span
                  className={`bg-gray-300 text-black px-0.5 py-0 rounded font-bold whitespace-nowrap ${
                    isSelected ? "text-[11px]" : "text-[9px]"
                  }`}
                >
                  {privateChat.username}
                  {renderUserBadges(privateChat.username, privateChat, user)}
                </span>
              ) : (
                secondPart
              )}
            </span>
          </span>
        </span>
        <span className="flex items-center gap-2">
          {/* The mark is for text that is out of sight */}
          {hasDraft && (isNarrowView || !isSelected) && (
            <span
              role="img"
              title={t`Select to continue your draft`}
              aria-label={t`Select to continue your draft`}
            >
              <FaPencilAlt className="w-3 h-3 text-discord-text-dim" />
            </span>
          )}
          {/* Unread/Mention indicators */}
          {!isSelected &&
            (shown.mentions > 0 ? (
              <span
                role="img"
                aria-label={mentionCountLabel(shown.mentions)}
                className="bg-red-500 text-white text-xs font-bold rounded-full px-1.5 py-0.5 min-w-[20px] text-center"
              >
                {shown.mentions}
                {privateChat.hasUnreadBeyondLoaded && "+"}
              </span>
            ) : shown.unread > 0 ? (
              <span
                role="img"
                aria-label={t`Unread messages`}
                className="w-2 h-2 bg-blue-500 rounded-full"
              />
            ) : null)}
        </span>
      </button>
      {!leading && !isTouch && (
        <button
          type="button"
          className={`ml-2 h-6 flex-shrink-0 flex items-center justify-center overflow-hidden text-discord-text-muted hover:text-discord-text-strong ${
            isSelected ? "w-6" : "w-0 group-hover:w-6 focus-visible:w-6"
          }`}
          title={t`Open options for ${chatName}`}
          aria-label={t`Open options for ${chatName}`}
          onPointerDown={(e) => e.stopPropagation()}
          onClick={(e) => {
            e.stopPropagation();
            onOpenMenu(e.currentTarget);
          }}
        >
          <FaEllipsisH className="text-sm flex-shrink-0" />
        </button>
      )}
    </div>
  );
};

export default PrivateChatRow;
