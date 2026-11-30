import { useLingui } from "@lingui/react/macro";
import type React from "react";
import { useCallback, useEffect, useState } from "react";
import {
  FaCheckDouble,
  FaCrown,
  FaPencilAlt,
  FaPlug,
  FaPlus,
  FaRedo,
  FaTrash,
} from "react-icons/fa";
import { GiGlassShot } from "react-icons/gi";
import { useShallow } from "zustand/react/shallow";
import { useIsTouchInput } from "../../hooks/useIsTouchInput";
import { useLongPress } from "../../hooks/useLongPress";
import { useServerDisplayName } from "../../hooks/useServerDisplayName";
import ircClient from "../../lib/ircClient";
import { serverFilehosts } from "../../lib/ircUtils";
import { canShowAvatarUrl, mediaLevelToSettings } from "../../lib/mediaUtils";
import { useMutes } from "../../lib/mutes";
import { networkHost } from "../../lib/networkHost";
import { serverDisplayName } from "../../lib/serverDisplayName";
import {
  serverUnread,
  unreadLevel,
  unreadTotals,
} from "../../lib/unreadMentions";
import useStore from "../../store";
import { isServerConnecting } from "../../store/helpers";
import type { Server } from "../../types";
import ServerBottomSheet from "../mobile/ServerBottomSheet";
import { BouncerServerGroup } from "./BouncerServerGroup";
import ServerRowMenu from "./ServerRowMenu";
import "./obby-readable-sidebar.css";

const CONNECTION_BADGE_CLASS =
  "absolute -bottom-1 -right-1 z-10 w-5 h-5 rounded-full bg-discord-dark-500 ring-2 ring-discord-dark-300 flex items-center justify-center";

interface ServerIconProps {
  server: Server;
  isSelected: boolean;
  isShimmering: boolean;
  isTouchDevice: boolean;
  onSelect: () => void;
  onEdit: () => void;
  onDelete: () => void;
  onReconnect: () => void;
}

const ServerIcon: React.FC<ServerIconProps> = ({
  server,
  isSelected,
  isShimmering,
  isTouchDevice,
  onSelect,
  onEdit,
  onDelete,
  onReconnect,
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

  useMutes(); // re-render when mutes change
  const shown = serverUnread(server);
  const level = unreadLevel(shown.unread, shown.mentions);
  const hasMentions = level === "mention";
  const canMarkRead = level !== "none";
  const hasAlerts = useStore((s) => (s.serverAlerts[server.id] ?? 0) > 0);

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
  const serverName = displayName;
  const label = server.isDisabled ? t`${serverName}, turned off` : serverName;
  const dimmed = server.isDisabled ? "grayscale opacity-50" : "";

  const getServerInitial = (s: Server): string => {
    const displayName = serverDisplayName(s, network);
    return displayName.charAt(0).toUpperCase();
  };

  const handleLongPress = useCallback(() => {
    if (isSelected) {
      setBottomSheetOpen(true);
    }
  }, [isSelected]);

  const { onTouchStart, onTouchMove, onTouchEnd, onTouchCancel, firedRef } =
    useLongPress({ onLongPress: handleLongPress });

  const handleClick = () => {
    if (firedRef.current) return;
    onSelect();
  };

  return (
    <>
      {/* We keep the server's own buttons beside its tile, since a screen reader cannot reach a button inside another one. */}
      <div className="obby-server-tile relative group">
        {/* biome-ignore lint/a11y/useSemanticElements: The tile holds block content, which a button element may not contain. */}
        <div
          className={`
          obby-server-row w-12 h-12 rounded-lg flex items-center justify-center
          transition-all duration-200 cursor-pointer relative
          ${isSelected ? "bg-discord-primary" : "bg-discord-dark-400 hover:bg-discord-primary"}
          ${isShimmering ? "shimmer" : ""}
          ${isTouchDevice ? "no-touch-action no-select" : ""}
        `}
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
              <div className="absolute inset-0 bg-discord-text-faint bg-opacity-50 rounded-lg" />
            )}

          {isServerConnecting(server) && (
            <span className={CONNECTION_BADGE_CLASS}>
              <FaRedo className="text-discord-text-strong text-[10px] animate-spin" />
            </span>
          )}

          <div
            className={`
            absolute left-0 w-1 bg-discord-text-strong rounded-r-full transition-all duration-200
            ${isSelected ? "h-10" : "h-0 group-hover:h-5"}
          `}
          />
          {showIcon ? (
            <img
              src={iconUrl}
              alt={server.name}
              className={`w-9 h-9 rounded-full pointer-events-none ${dimmed}`}
              draggable={false}
            />
          ) : (
            <div
              className={`text-xl font-semibold text-discord-text-strong ${dimmed}`}
            >
              {getServerInitial(server)}
            </div>
          )}

          {(server.isBouncerControl || !!server.bouncerNetid) && (
            <div
              className="absolute -top-1 -right-1 flex items-center gap-0.5 bg-discord-dark-300 border border-discord-dark-500 rounded-full px-1 py-0.5 shadow"
              title={
                server.isBouncerControl
                  ? t`soju bouncer (control)`
                  : t`Network bound through soju bouncer`
              }
            >
              <GiGlassShot className="text-amber-300 text-[10px]" />
              {server.isBouncerControl ? (
                <FaCrown className="text-yellow-400 text-[8px]" />
              ) : (
                <FaPlug className="text-sky-300 text-[8px]" />
              )}
            </div>
          )}

          <span className="obby-server-name">{displayName}</span>

          {server.loginRefused && (
            <div
              className="absolute -top-1 -left-1 z-10 w-3.5 h-3.5 bg-discord-red rounded-full border-2 border-discord-dark-600"
              role="img"
              aria-label={t`The server refused your login. Fix your account name or password to connect`}
              title={t`The server refused your login. Fix your account name or password to connect`}
            />
          )}

          {hasAlerts && !server.loginRefused && (
            <div
              className="absolute -top-1 -left-1 w-3.5 h-3.5 bg-discord-red rounded-full border-2 border-discord-dark-600"
              title={t`Open Server Notices to see what went wrong`}
            />
          )}

          {hasMentions && !isSelected && (
            <div className="absolute -bottom-1 -right-1 w-4 h-4 bg-red-500 rounded-full border-2 border-discord-dark-600" />
          )}

          {level === "unread" && !isSelected && (
            <div className="obby-server-unread-dot absolute -bottom-0.5 -right-0.5 w-3 h-3 bg-blue-500 rounded-full border-2 border-discord-dark-600" />
          )}

          <div className="absolute top-0 left-16 bg-black text-white p-2 rounded opacity-0 group-hover:opacity-100 transition-opacity duration-200 whitespace-nowrap z-40 pointer-events-none">
            {server.name}
          </div>
        </div>

        {server.connectionState === "disconnected" && !server.isDisabled && (
          <button
            type="button"
            className={`${CONNECTION_BADGE_CLASS} text-discord-text-strong hover:bg-discord-primary transition-colors after:absolute after:-inset-3 after:content-['']`}
            onClick={(e) => {
              e.stopPropagation();
              onReconnect();
            }}
            title={t`Reconnect to server`}
            aria-label={t`Reconnect to server`}
          >
            <FaRedo className="text-[10px]" />
          </button>
        )}

        {isSelected && !isTouchDevice && (
          <div className="absolute -bottom-1 -right-1 flex space-x-1 group-hover:opacity-100 group-focus-visible:opacity-100 has-[:focus-visible]:opacity-100 opacity-0 transition-opacity duration-200">
            <button
              className="w-5 h-5 bg-discord-dark-300 hover:bg-blue-500 rounded-full flex items-center justify-center text-white text-xs shadow-md"
              onClick={(e) => {
                e.stopPropagation();
                onEdit();
              }}
              title={t`Edit Server`}
            >
              <FaPencilAlt />
            </button>
            <button
              className="w-5 h-5 bg-discord-dark-300 hover:bg-discord-red rounded-full flex items-center justify-center text-white text-xs shadow-md"
              onClick={(e) => {
                e.stopPropagation();
                onDelete();
              }}
              title={server.bouncerNetid ? t`Delete network` : t`Disconnect`}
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
          isBouncerNetwork={!!server.bouncerNetid}
        />
      )}
    </>
  );
};

export const ServerList: React.FC<{
  expanded: boolean;
  onToggleExpanded: () => void;
}> = ({ expanded, onToggleExpanded }) => {
  const { t } = useLingui();
  const {
    servers,
    selectedServerId,
    selectServer,
    toggleAddServerModal,
    reconnectServer,
    openPage,
    editBouncerNetwork,
    requestDeleteServer,
  } = useStore(
    useShallow((state) => ({
      servers: state.servers,
      selectedServerId: state.ui.selectedServerId,
      selectServer: state.selectServer,
      toggleAddServerModal: state.toggleAddServerModal,
      reconnectServer: state.reconnectServer,
      openPage: state.openPage,
      editBouncerNetwork: state.editBouncerNetwork,
      requestDeleteServer: state.requestDeleteServer,
    })),
  );

  const [shimmeringServers, setShimmeringServers] = useState<Set<string>>(
    new Set(),
  );
  const isTouchDevice = useIsTouchInput();
  useMutes(); // re-render when mutes change
  const shownTotals = unreadTotals(servers);
  const hasShownUnread = shownTotals.unread > 0 || shownTotals.mentions > 0;

  useEffect(() => {
    const handleServerReady = ({ serverId }: { serverId: string }) => {
      setShimmeringServers((prev) => new Set(prev).add(serverId));

      setTimeout(() => {
        setShimmeringServers((prev) => {
          const newSet = new Set(prev);
          newSet.delete(serverId);
          return newSet;
        });
      }, 1000);
    };

    ircClient.on("ready", handleServerReady);
  }, []);

  return (
    <div
      className="obby-server-rail pt-3 pb-[max(1.5rem,var(--safe-area-inset-bottom))] md:pb-3 flex flex-col items-center h-full relative"
      data-expanded={expanded}
    >
      <button
        type="button"
        className="obby-server-toggle"
        onClick={onToggleExpanded}
        aria-expanded={expanded}
        aria-label={expanded ? t`Collapse server names` : t`Show server names`}
        title={expanded ? t`Collapse server names` : t`Show server names`}
      >
        {expanded ? "Servers  ‹" : "☰"}
      </button>
      {/* Home button */}
      <button
        type="button"
        className={`
          mb-2 w-12 h-12 rounded-lg flex items-center justify-center
          transition-all duration-200 group relative
          ${selectedServerId === null ? "bg-discord-primary " : "bg-discord-dark-400 hover:bg-discord-primary"}
        `}
        onClick={() => selectServer(null, { clearSelection: true })}
        aria-label={t`Home`}
        aria-pressed={selectedServerId === null}
      >
        <span
          className={`
          absolute left-0 w-1 bg-discord-text-strong rounded-r-full transition-all duration-200
          ${selectedServerId === null ? "h-10" : "h-0 group-hover:h-5"}
        `}
        />
        <span className="text-discord-text-strong text-xl">
          <img
            src="./images/obby.png"
            alt=""
            className="w-full h-full rounded-lg"
          />
        </span>
        <span className="absolute top-0 left-16 bg-black text-white p-2 rounded opacity-0 group-hover:opacity-100 transition-opacity duration-200 whitespace-nowrap z-40 pointer-events-none">
          {t`Home`}
        </span>
      </button>

      <div className="w-8 h-0.5 bg-discord-dark-100 rounded-full my-2" />

      {/* Add Server Button */}
      <div className="relative mb-2">
        <button
          type="button"
          className="w-12 h-12 bg-discord-dark-100 hover:bg-discord-primary/80 rounded-lg flex items-center justify-center transition-all duration-200 cursor-pointer group hover:rounded-xl"
          onClick={() => toggleAddServerModal(true)}
          aria-label={t`Add Server`}
          data-testid="server-list-add-button"
        >
          <FaPlus className="group-hover:text-discord-text-strong text-2xl font-extrabold transition-colors duration-200" />
          <span className="absolute top-0 left-16 bg-black text-white p-2 rounded opacity-0 group-hover:opacity-100 transition-opacity duration-200 whitespace-nowrap z-40 pointer-events-none">
            {t`Add Server`}
          </span>
        </button>
      </div>

      {/* Server list */}
      <div
        className="obby-server-scroll flex flex-col space-y-2 w-full items-center"
        data-testid="server-list"
      >
        {(() => {
          const childrenByParent = new Map<string, Server[]>();
          for (const s of servers) {
            if (s.bouncerServerId) {
              const arr = childrenByParent.get(s.bouncerServerId) ?? [];
              arr.push(s);
              childrenByParent.set(s.bouncerServerId, arr);
            }
          }
          const rendered = new Set<string>();
          const handleSelect = (id: string) => {
            selectServer(id, { clearSelection: true });
            const { ui, setMobileViewActiveColumn } = useStore.getState();
            // The bouncer's networks panel lives in the chat column, so on a phone we bring that column into view.
            if (
              ui.isNarrowView &&
              servers.some((s) => s.id === id && s.isBouncerControl)
            )
              setMobileViewActiveColumn("chatView");
          };
          const handleEdit = (id: string) => {
            const target = servers.find((s) => s.id === id);
            if (target?.bouncerNetid) editBouncerNetwork(id);
            else openPage({ kind: "serverSettings", serverId: id });
          };
          const handleDelete = (id: string) => requestDeleteServer(id);
          const handleReconnect = (id: string) => reconnectServer(id);

          return servers.map((server) => {
            if (rendered.has(server.id)) return null;
            if (server.isBouncerControl) {
              const boundNetworks = childrenByParent.get(server.id) ?? [];
              rendered.add(server.id);
              for (const child of boundNetworks) rendered.add(child.id);
              return (
                <BouncerServerGroup
                  key={server.id}
                  control={server}
                  networks={boundNetworks}
                  selectedServerId={selectedServerId}
                  shimmeringServers={shimmeringServers}
                  isTouchDevice={isTouchDevice}
                  onSelect={handleSelect}
                  onEdit={handleEdit}
                  onDelete={handleDelete}
                  onReconnect={handleReconnect}
                />
              );
            }
            if (server.bouncerServerId) {
              // Child of a parent already rendered (or not in state).
              // If the parent isn't in state, render the child standalone
              // as a graceful fallback.
              if (servers.some((s) => s.id === server.bouncerServerId))
                return null;
            }
            rendered.add(server.id);
            return (
              <ServerIcon
                key={server.id}
                server={server}
                isSelected={selectedServerId === server.id}
                isShimmering={shimmeringServers.has(server.id)}
                isTouchDevice={isTouchDevice}
                onSelect={() => handleSelect(server.id)}
                onEdit={() => handleEdit(server.id)}
                onDelete={() => handleDelete(server.id)}
                onReconnect={() => handleReconnect(server.id)}
              />
            );
          });
        })()}
      </div>
      {hasShownUnread && (
        <button
          type="button"
          className={`obby-read-all mt-2 flex items-center gap-2 rounded-lg bg-discord-dark-400 text-discord-text-muted hover:bg-discord-primary hover:text-discord-text-strong transition-colors duration-200 ${
            expanded ? "w-full justify-start px-3" : "w-12 justify-center"
          } ${isTouchDevice ? "min-h-11" : "min-h-9"}`}
          onClick={() => useStore.getState().markAllRead()}
          title={t`Mark every chat on every network read`}
          aria-label={t`Mark every chat on every network read`}
        >
          <FaCheckDouble className="flex-shrink-0" />
          {expanded && (
            <span className="text-[13px] font-semibold">{t`Read all`}</span>
          )}
        </button>
      )}
    </div>
  );
};

export default ServerList;
