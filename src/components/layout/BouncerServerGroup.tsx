import { useLingui } from "@lingui/react/macro";
import type React from "react";
import { useCallback, useMemo, useRef, useState } from "react";
import { FaPalette, FaPencilAlt, FaRedo, FaTrash } from "react-icons/fa";
import { GiGlassShot } from "react-icons/gi";
import { useLongPress } from "../../hooks/useLongPress";
import { useServerDisplayName } from "../../hooks/useServerDisplayName";
import { serverFilehosts } from "../../lib/ircUtils";
import { canShowAvatarUrl, mediaLevelToSettings } from "../../lib/mediaUtils";
import { useMutes } from "../../lib/mutes";
import { networkHost } from "../../lib/networkHost";
import { serverDisplayName } from "../../lib/serverDisplayName";
import { serverUnread, unreadLevel } from "../../lib/unreadMentions";
import useStore from "../../store";
import { isServerConnecting } from "../../store/helpers";
import type { Server } from "../../types";
import ServerBottomSheet from "../mobile/ServerBottomSheet";
import ServerRowMenu from "./ServerRowMenu";

const DEFAULT_ACCENT = "#fcd34d";

function hexWithAlpha(hex: string, alpha: number): string {
  const h = hex.replace("#", "");
  const r = Number.parseInt(h.slice(0, 2), 16);
  const g = Number.parseInt(h.slice(2, 4), 16);
  const b = Number.parseInt(h.slice(4, 6), 16);
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

interface BouncerServerGroupProps {
  control: Server;
  networks: Server[];
  selectedServerId: string | null;
  shimmeringServers: Set<string>;
  isTouchDevice: boolean;
  onSelect: (id: string) => void;
  onEdit: (id: string) => void;
  onDelete: (id: string) => void;
  onReconnect: (id: string) => void;
}

export const BouncerServerGroup: React.FC<BouncerServerGroupProps> = ({
  control,
  networks,
  selectedServerId,
  shimmeringServers,
  isTouchDevice,
  onSelect,
  onEdit,
  onDelete,
  onReconnect,
}) => {
  const { t } = useLingui();
  const accent = useStore(
    (s) => s.bouncerGroupAccents[control.id] || DEFAULT_ACCENT,
  );
  const setBouncerGroupAccent = useStore((s) => s.setBouncerGroupAccent);
  const colorInputRef = useRef<HTMLInputElement>(null);

  const networkRecords = useStore((s) => s.bouncers[control.id]?.networks);

  const sortedChildren = useMemo(
    () =>
      [...networks].sort((a, b) => {
        const an = serverDisplayName(
          a,
          networkRecords?.[a.bouncerNetid || ""],
        ).toLowerCase();
        const bn = serverDisplayName(
          b,
          networkRecords?.[b.bouncerNetid || ""],
        ).toLowerCase();
        return an.localeCompare(bn);
      }),
    [networks, networkRecords],
  );

  const isAnyMemberSelected =
    selectedServerId === control.id ||
    sortedChildren.some((c) => c.id === selectedServerId);

  useMutes(); // re-render when mutes change
  const groupShown = [control, ...sortedChildren].map(serverUnread);
  const groupLevel = unreadLevel(
    groupShown.reduce((sum, s) => sum + s.unread, 0),
    groupShown.reduce((sum, s) => sum + s.mentions, 0),
  );
  const hasGroupMentions = groupLevel === "mention";

  const dividerColor = hexWithAlpha(accent, 0.2);

  return (
    <div
      className="obby-bouncer-group relative w-12 rounded-2xl flex flex-col items-center py-2 px-1 gap-1.5 bg-discord-dark-400 transition-all duration-300 group/pill"
      data-unread={groupLevel === "none" ? undefined : groupLevel}
      style={{
        boxShadow: `inset 3px 0 0 0 ${hexWithAlpha(accent, isAnyMemberSelected ? 1 : 0.55)}`,
      }}
    >
      {sortedChildren.map((child) => (
        <GroupedAvatar
          key={child.id}
          server={child}
          accent={accent}
          isSelected={selectedServerId === child.id}
          isShimmering={shimmeringServers.has(child.id)}
          isTouchDevice={isTouchDevice}
          onSelect={() => onSelect(child.id)}
          onEdit={() => onEdit(child.id)}
          onDelete={() => onDelete(child.id)}
          onReconnect={() => onReconnect(child.id)}
        />
      ))}

      {sortedChildren.length > 0 && (
        <div
          className="w-7 h-px my-0.5"
          style={{ backgroundColor: dividerColor }}
        />
      )}

      <GroupedAvatar
        server={control}
        accent={accent}
        isControl
        isSelected={selectedServerId === control.id}
        isShimmering={shimmeringServers.has(control.id)}
        isTouchDevice={isTouchDevice}
        onSelect={() => onSelect(control.id)}
        onEdit={() => onEdit(control.id)}
        onDelete={() => onDelete(control.id)}
        onReconnect={() => onReconnect(control.id)}
        onChangeAccent={() => colorInputRef.current?.click()}
      />

      {hasGroupMentions && !isAnyMemberSelected && (
        <div className="absolute -top-1 -right-1 w-3.5 h-3.5 bg-red-500 rounded-full border-2 border-discord-dark-600 pointer-events-none" />
      )}

      {groupLevel === "unread" && !isAnyMemberSelected && (
        <div className="obby-server-unread-dot absolute -top-0.5 -right-0.5 w-2.5 h-2.5 bg-blue-500 rounded-full border-[1.5px] border-discord-dark-600 pointer-events-none" />
      )}

      {/* Touch has no hover to reveal this button, so the bouncer's long-press sheet offers the colour there. */}
      {!isTouchDevice && (
        <button
          type="button"
          className="absolute -top-1 -left-1 z-30 w-5 h-5 rounded-full border border-discord-dark-600 shadow-md flex items-center justify-center opacity-0 group-hover/pill:opacity-100 focus-visible:opacity-100 transition-opacity duration-200"
          style={{ backgroundColor: accent }}
          onClick={() => colorInputRef.current?.click()}
          title={t`Change accent color`}
        >
          <FaPalette className="text-discord-dark-600 text-[9px]" />
        </button>
      )}
      <input
        ref={colorInputRef}
        type="color"
        value={accent}
        onChange={(e) => setBouncerGroupAccent(control.id, e.target.value)}
        className="sr-only"
        aria-label={t`Change accent color`}
      />
    </div>
  );
};

interface GroupedAvatarProps {
  server: Server;
  accent: string;
  isControl?: boolean;
  isSelected: boolean;
  isShimmering: boolean;
  isTouchDevice: boolean;
  onSelect: () => void;
  onEdit: () => void;
  onDelete: () => void;
  onReconnect: () => void;
  onChangeAccent?: () => void;
}

const GroupedAvatar: React.FC<GroupedAvatarProps> = ({
  server,
  accent,
  isControl,
  isSelected,
  isShimmering,
  isTouchDevice,
  onSelect,
  onEdit,
  onDelete,
  onReconnect,
  onChangeAccent,
}) => {
  const { t } = useLingui();
  const [bottomSheetOpen, setBottomSheetOpen] = useState(false);
  const [menuAnchor, setMenuAnchor] = useState<HTMLElement | null>(null);
  const network = useStore((s) =>
    server.bouncerServerId && server.bouncerNetid
      ? s.bouncers[server.bouncerServerId]?.networks[server.bouncerNetid]
      : undefined,
  );
  const displayName = useServerDisplayName(server);
  const host = networkHost(server, network);

  const iconUrl = server.icon;
  // The server names its icon and can point it at any host, so the media setting decides whether we load it.
  const mediaSettings = mediaLevelToSettings(
    useStore((state) => state.globalSettings.mediaVisibilityLevel),
  );
  const showIcon = canShowAvatarUrl(
    iconUrl,
    serverFilehosts(server),
    mediaSettings,
  );

  useMutes(); // re-render when mutes change
  const shown = serverUnread(server);
  const level = unreadLevel(shown.unread, shown.mentions);
  const hasMentions = level === "mention";
  const canMarkRead = level !== "none";

  const handleLongPress = useCallback(() => {
    if (isSelected) setBottomSheetOpen(true);
  }, [isSelected]);
  const { onTouchStart, onTouchMove, onTouchEnd, onTouchCancel, firedRef } =
    useLongPress({ onLongPress: handleLongPress });

  const handleClick = () => {
    if (firedRef.current) return;
    onSelect();
  };

  const initial = (displayName.charAt(0) || "?").toUpperCase();

  // Footer control session without a draft/ICON: 50% of full-tile size
  // (w-6 = 24px) with the shotglass fallback inside.
  const controlNoIcon = isControl && !showIcon;
  const sizeBox = controlNoIcon ? "w-6 h-6" : "w-9 h-9";
  const innerImg = controlNoIcon ? "w-6 h-6" : "w-9 h-9";
  const dimmed = server.isDisabled ? "grayscale opacity-50" : "";
  const networkName = displayName;
  const serverName = isControl ? t`Bouncer: ${networkName}` : networkName;
  const label = server.isDisabled ? t`${serverName}, turned off` : serverName;

  const selectedRingStyle: React.CSSProperties = isSelected
    ? {
        boxShadow: `0 0 0 2px ${hexWithAlpha(accent, 0.8)}, 0 0 0 3px var(--discord-dark-400, #2f3136)`,
      }
    : {};

  return (
    <>
      {/* We keep the network's own buttons beside its tile, since a screen reader cannot reach a button inside another one. */}
      <div className="obby-server-tile relative group">
        {/* biome-ignore lint/a11y/useSemanticElements: The tile holds block content, which a button element may not contain. */}
        <div
          className={`
          obby-server-row relative ${sizeBox} rounded-full flex items-center justify-center
          transition-all duration-200 cursor-pointer shimmer-host
          ${isShimmering ? "shimmer" : ""}
          ${isTouchDevice ? "no-touch-action no-select" : ""}
        `}
          style={selectedRingStyle}
          data-selected={isSelected}
          data-unread={level === "none" ? undefined : level}
          data-network-host={host || undefined}
          title={label}
          role="button"
          tabIndex={0}
          aria-label={label}
          aria-pressed={isSelected}
          onKeyDown={(e) => {
            if (
              e.target === e.currentTarget &&
              (e.key === "Enter" || e.key === " ")
            ) {
              e.preventDefault();
              onSelect();
            }
          }}
          onClick={handleClick}
          onContextMenu={(e) => {
            if (isTouchDevice) return e.preventDefault();
            if (!canMarkRead) return;
            e.preventDefault();
            setMenuAnchor(e.currentTarget);
          }}
          {...(isTouchDevice
            ? { onTouchStart, onTouchMove, onTouchEnd, onTouchCancel }
            : {})}
        >
          {!server.isDisabled &&
            (server.connectionState === "disconnected" ||
              isServerConnecting(server)) && (
              <div className="absolute inset-0 bg-black/40 rounded-full" />
            )}

          {isServerConnecting(server) && (
            <FaRedo className="absolute inset-0 m-auto text-discord-text-strong animate-spin text-sm z-10" />
          )}

          {server.connectionState === "disconnected" && !server.isDisabled && (
            <FaRedo
              className="absolute inset-0 m-auto text-discord-text-strong text-sm cursor-pointer hover:text-discord-text-soft transition-colors z-10"
              onClick={(e) => {
                e.stopPropagation();
                onReconnect();
              }}
              title={t`Reconnect to server`}
            />
          )}

          {showIcon ? (
            <img
              src={iconUrl}
              alt={server.name}
              className={`${innerImg} rounded-full pointer-events-none object-cover ${dimmed}`}
              draggable={false}
            />
          ) : controlNoIcon ? (
            <div
              className={`w-6 h-6 rounded-full flex items-center justify-center border ${dimmed}`}
              style={{
                background: `linear-gradient(to bottom right, ${hexWithAlpha(accent, 0.3)}, ${hexWithAlpha(accent, 0.05)})`,
                borderColor: hexWithAlpha(accent, 0.4),
              }}
              title={t`soju bouncer (control)`}
            >
              <GiGlassShot
                className="text-sm"
                style={{ color: hexWithAlpha(accent, 0.85) }}
              />
            </div>
          ) : (
            <div
              className={`w-9 h-9 rounded-full bg-discord-dark-400 flex items-center justify-center text-sm font-semibold text-discord-text-strong ${dimmed}`}
            >
              {initial}
            </div>
          )}

          <span className="obby-server-name">{serverName}</span>

          {server.loginRefused && (
            <div
              className="absolute -top-1 -left-1 z-10 w-3.5 h-3.5 bg-discord-red rounded-full border-2 border-discord-dark-600"
              role="img"
              aria-label={t`The server refused your login. Fix your account name or password to connect`}
              title={t`The server refused your login. Fix your account name or password to connect`}
            />
          )}

          {hasMentions && !isSelected && (
            <div className="absolute -bottom-0.5 -right-0.5 w-3 h-3 bg-red-500 rounded-full border-[1.5px] border-discord-dark-600" />
          )}

          {level === "unread" && !isSelected && (
            <div className="obby-server-unread-dot absolute bottom-0 right-0 w-2.5 h-2.5 bg-blue-500 rounded-full border-[1.5px] border-discord-dark-600" />
          )}

          <div className="absolute top-1/2 -translate-y-1/2 left-14 bg-black text-white text-xs px-2 py-1 rounded opacity-0 group-hover:opacity-100 transition-opacity duration-200 whitespace-nowrap z-40 pointer-events-none">
            {displayName}
          </div>
        </div>

        {isSelected && !isTouchDevice && (
          <div className="absolute -bottom-1 -right-2 flex space-x-1 group-hover:opacity-100 group-focus-visible:opacity-100 has-[:focus-visible]:opacity-100 opacity-0 transition-opacity duration-200 z-20">
            <button
              type="button"
              className="w-4 h-4 bg-discord-dark-300 hover:bg-blue-500 rounded-full flex items-center justify-center text-white text-[8px] shadow-md"
              onClick={(e) => {
                e.stopPropagation();
                onEdit();
              }}
              title={t`Edit Server`}
            >
              <FaPencilAlt />
            </button>
            <button
              type="button"
              className="w-4 h-4 bg-discord-dark-300 hover:bg-discord-red rounded-full flex items-center justify-center text-white text-[8px] shadow-md"
              onClick={(e) => {
                e.stopPropagation();
                onDelete();
              }}
              title={isControl ? t`Disconnect` : t`Delete network`}
            >
              <FaTrash />
            </button>
          </div>
        )}
      </div>

      {!isTouchDevice && (
        <ServerRowMenu
          serverId={server.id}
          anchor={menuAnchor}
          onClose={() => setMenuAnchor(null)}
        />
      )}

      {isTouchDevice && (
        <ServerBottomSheet
          isOpen={bottomSheetOpen}
          onClose={() => setBottomSheetOpen(false)}
          serverName={displayName}
          onMarkRead={
            canMarkRead
              ? () => useStore.getState().markAllRead(server.id)
              : undefined
          }
          onEdit={onEdit}
          onDisconnect={onDelete}
          onChangeAccent={onChangeAccent}
          isBouncerNetwork={!isControl}
        />
      )}
    </>
  );
};

export default BouncerServerGroup;
