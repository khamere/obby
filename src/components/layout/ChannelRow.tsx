import { t } from "@lingui/core/macro";
import type * as React from "react";
import { useRef, useState } from "react";
import {
  FaDesktop,
  FaEllipsisH,
  FaHashtag,
  FaLock,
  FaPencilAlt,
  FaSignOutAlt,
  FaSpinner,
  FaVolumeUp,
} from "react-icons/fa";
import { useLongPress } from "../../hooks/useLongPress";
import { getChannelKind } from "../../lib/channelFolders";
import { useHasDraft } from "../../lib/drafts";
import { contextMenuAnchor } from "../../lib/focus";
import {
  getChannelAvatarUrl,
  getChannelDisplayName,
  serverFilehosts,
} from "../../lib/ircUtils";
import { canShowAvatarUrl, mediaLevelToSettings } from "../../lib/mediaUtils";
import { useMutes } from "../../lib/mutes";
import { renderTopic } from "../../lib/topicRender";
import { chatUnread, mentionCountLabel } from "../../lib/unreadMentions";
import useStore from "../../store";
import type { Channel } from "../../types";

export interface DragRowProps {
  "data-draggable-item": true;
  "data-item-id": string;
  onPointerDown?: (e: React.PointerEvent) => void;
  onPointerMove?: (e: React.PointerEvent) => void;
  onPointerUp?: (e: React.PointerEvent) => void;
  className: string;
  style?: React.CSSProperties;
}

interface ChannelRowProps {
  channel: Channel;
  serverId: string;
  isSelected: boolean;
  isPrevious: boolean;
  isInCall: boolean;
  isTouch: boolean;
  hoverClass: string;
  drag?: DragRowProps;
  leading?: React.ReactNode;
  onSelect: () => void;
  onOpenMenu: (anchor: HTMLElement) => void;
}

const KindIcon: React.FC<{
  channel: Channel;
  isSelected: boolean;
  isInCall: boolean;
}> = ({ channel, isSelected, isInCall }) => {
  const kind = getChannelKind(channel.name);
  const size = isSelected ? "text-2xl" : "text-lg";
  if (kind === "voice")
    return (
      <FaVolumeUp
        className={`${size} ${isSelected || isInCall ? "text-discord-green" : ""}`}
      />
    );
  if (kind === "stream")
    return (
      <FaDesktop
        className={`${size} ${isInCall ? "text-discord-green" : isSelected ? "text-discord-primary" : ""}`}
      />
    );
  return <FaHashtag className={size} />;
};

const KindBadge: React.FC<{ name: string }> = ({ name }) => {
  const kind = getChannelKind(name);
  if (kind === "text") return null;
  return (
    <span className="absolute -right-1.5 -bottom-1 w-4 h-4 rounded-full border-2 border-discord-dark-300 bg-discord-dark-500 text-white flex items-center justify-center">
      {kind === "voice" ? (
        <FaVolumeUp className="text-[7px]" />
      ) : (
        <FaDesktop className="text-[7px]" />
      )}
    </span>
  );
};

const ChannelSubtitle: React.FC<{
  channel: Channel;
  isSelected: boolean;
  isInCall: boolean;
}> = ({ channel, isSelected, isInCall }) => {
  const displayName = channel.metadata?.["display-name"]?.value;
  const showNameBadge =
    !!displayName && displayName !== channel.name.replace(/^[#&^$]/, "");
  const formatTopics = useStore((s) => s.globalSettings.formatTopics);
  if (!isInCall && !showNameBadge && !channel.topic) return null;
  return (
    <span className="flex items-center gap-1.5 text-xs truncate">
      {isInCall && (
        <span className="flex items-center gap-1 flex-shrink-0 font-semibold text-discord-green">
          <span className="w-1.5 h-1.5 rounded-full bg-discord-green" />
          {t`in call`}
        </span>
      )}
      {showNameBadge && (
        <span
          className={`bg-gray-300 text-black px-0.5 py-0 rounded font-bold whitespace-nowrap ${
            isSelected ? "text-[11px]" : "text-[9px]"
          }`}
        >
          {channel.name}
        </span>
      )}
      {showNameBadge && channel.topic && (
        <span className="text-discord-text-muted opacity-50">•</span>
      )}
      {channel.topic && (
        <span className="text-discord-text-muted truncate">
          {renderTopic(channel.topic, `${channel.id}-topic-`, {
            format: formatTopics,
            linkify: false,
          })}
        </span>
      )}
    </span>
  );
};

export const ChannelRow: React.FC<ChannelRowProps> = ({
  channel,
  serverId,
  isSelected,
  isPrevious,
  isInCall,
  isTouch,
  hoverClass,
  drag,
  leading,
  onSelect,
  onOpenMenu,
}) => {
  const mediaSettings = mediaLevelToSettings(
    useStore((state) => state.globalSettings.mediaVisibilityLevel),
  );
  const server = useStore((state) =>
    state.servers.find((s) => s.id === serverId),
  );
  const [avatarFailed, setAvatarFailed] = useState(false);
  const rowRef = useRef<HTMLDivElement>(null);
  const longPress = useLongPress({
    onLongPress: () => rowRef.current && onOpenMenu(rowRef.current),
  });

  const avatarUrl = getChannelAvatarUrl(channel.metadata, isSelected ? 32 : 24);
  const showAvatar =
    !avatarFailed &&
    canShowAvatarUrl(avatarUrl, serverFilehosts(server), mediaSettings);
  useMutes(); // re-render when mutes change
  const shown = chatUnread(serverId, channel);
  const hasDraft = useHasDraft(serverId, channel.name);
  const isNarrowView = useStore((s) => s.ui.isNarrowView);
  // The mark is for text that is out of sight, in a chat that has a message box to return to.
  const showDraftMark =
    hasDraft &&
    (isNarrowView || !isSelected) &&
    !channel.needsKey &&
    !channel.leftReason;

  const stopDrag = (e: React.PointerEvent) => e.stopPropagation();
  const chatName = getChannelDisplayName(channel.name, channel.metadata);

  return (
    <div
      ref={rowRef}
      {...drag}
      {...(isTouch && {
        onTouchStart: longPress.onTouchStart,
        onTouchMove: longPress.onTouchMove,
        onTouchEnd: longPress.onTouchEnd,
        onTouchCancel: longPress.onTouchCancel,
      })}
      className={`
        group px-2 py-1 mb-1 rounded-md flex items-center justify-between
        transition-all duration-200 ease-in-out shadow-sm cursor-pointer
        ${isTouch ? "min-h-11" : ""}
        ${isSelected ? "bg-black text-white" : `bg-discord-dark-400/50 ${hoverClass}`}
        ${isPrevious && !isSelected ? "border-l-2 border-amber-400/70" : "border-l-2 border-transparent"}
        ${drag?.className ?? ""}
      `}
      style={
        {
          "--bg-color": isSelected ? "#000" : "rgba(47, 49, 54, 0.5)",
          ...drag?.style,
        } as React.CSSProperties
      }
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
        <span className="flex items-center gap-2 min-w-0 flex-1">
          <span className="relative flex-shrink-0 flex items-center">
            {showAvatar ? (
              <>
                <img
                  src={avatarUrl}
                  alt={channel.name}
                  className={`rounded-full object-cover ${isSelected ? "w-8 h-8" : "w-6 h-6"} ${
                    isInCall ? "ring-2 ring-discord-green" : ""
                  }`}
                  onError={() => setAvatarFailed(true)}
                />
                <KindBadge name={channel.name} />
              </>
            ) : (
              <KindIcon
                channel={channel}
                isSelected={isSelected}
                isInCall={isInCall}
              />
            )}
          </span>
          <span className="flex flex-col min-w-0 flex-1">
            <span className="truncate font-medium max-w-full">{chatName}</span>
            <ChannelSubtitle
              channel={channel}
              isSelected={isSelected}
              isInCall={isInCall}
            />
          </span>
        </span>
        <span className="flex items-center gap-1 flex-shrink-0">
          {showDraftMark && (
            <span
              role="img"
              title={t`Select to continue your draft`}
              aria-label={t`Select to continue your draft`}
            >
              <FaPencilAlt className="w-3 h-3 text-discord-text-dim" />
            </span>
          )}
          {channel.needsKey ? (
            <span
              role="img"
              title={t`Select to enter the channel key`}
              aria-label={t`Select to enter the channel key`}
            >
              <FaLock className="w-3 h-3 text-discord-yellow" />
            </span>
          ) : channel.leftReason ? (
            <span
              role="img"
              title={t`You are not in this channel`}
              aria-label={t`You are not in this channel`}
            >
              <FaSignOutAlt className="w-3 h-3 text-discord-text-dim" />
            </span>
          ) : channel.isLoadingHistory ? (
            <FaSpinner className="w-3 h-3 text-discord-text-dim animate-spin" />
          ) : (
            !isSelected && (
              <span className={isTouch ? "" : "group-hover:hidden"}>
                {shown.mentions > 0 ? (
                  <span
                    role="img"
                    aria-label={mentionCountLabel(shown.mentions)}
                    className="block bg-red-500 text-white text-xs font-bold rounded-full px-1.5 py-0.5 min-w-[20px] text-center"
                  >
                    {shown.mentions}
                  </span>
                ) : shown.unread > 0 ? (
                  <span
                    role="img"
                    aria-label={t`Unread messages`}
                    className="block w-2 h-2 bg-blue-500 rounded-full"
                  />
                ) : null}
              </span>
            )
          )}
        </span>
      </button>
      {!leading && !isTouch && (
        <button
          type="button"
          className={`ml-1 h-6 flex-shrink-0 flex items-center justify-center overflow-hidden text-discord-text-muted hover:text-discord-text-strong [@container(max-width:200px)]:hidden ${
            isSelected ? "w-6" : "w-0 group-hover:w-6 focus-visible:w-6"
          }`}
          title={t`Open options for ${chatName}`}
          aria-label={t`Open options for ${chatName}`}
          onPointerDown={stopDrag}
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

export default ChannelRow;
