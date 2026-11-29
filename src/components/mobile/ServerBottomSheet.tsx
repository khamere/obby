import { Trans } from "@lingui/react/macro";
import type React from "react";
import {
  FaCheck,
  FaPalette,
  FaPencilAlt,
  FaSignOutAlt,
  FaTrash,
} from "react-icons/fa";
import BottomSheet from "./BottomSheet";

interface ServerBottomSheetProps {
  isOpen: boolean;
  onClose: () => void;
  serverName: string;
  onEdit: () => void;
  onDisconnect: () => void;
  // Leaving a bouncer network deletes it on the bouncer, and the row says so.
  isBouncerNetwork?: boolean;
  // Offered while the server shows unread messages.
  onMarkRead?: () => void;
  onChangeAccent?: () => void;
}

const ServerBottomSheet: React.FC<ServerBottomSheetProps> = ({
  isOpen,
  onClose,
  serverName,
  onEdit,
  onDisconnect,
  isBouncerNetwork,
  onMarkRead,
  onChangeAccent,
}) => {
  return (
    <BottomSheet isOpen={isOpen} onClose={onClose}>
      <div className="px-4 pb-2">
        <span className="text-sm text-discord-text-muted">{serverName}</span>
      </div>
      <div className="px-2 pb-2">
        {onMarkRead && (
          <button
            type="button"
            className="sheet-row"
            onClick={() => {
              onMarkRead();
              onClose();
            }}
          >
            <span className="text-lg">
              <FaCheck />
            </span>
            <span>
              <Trans>Mark as read</Trans>
            </span>
          </button>
        )}
        <button
          type="button"
          className="sheet-row"
          onClick={() => {
            onEdit();
            onClose();
          }}
        >
          <span className="text-lg">
            <FaPencilAlt />
          </span>
          <span>
            <Trans>Edit Server</Trans>
          </span>
        </button>
        {onChangeAccent && (
          <button
            type="button"
            className="sheet-row"
            onClick={() => {
              onChangeAccent();
              onClose();
            }}
          >
            <span className="text-lg">
              <FaPalette />
            </span>
            <span>
              <Trans>Change accent color</Trans>
            </span>
          </button>
        )}
        <button
          type="button"
          className="sheet-row text-red-400"
          onClick={() => {
            onDisconnect();
            onClose();
          }}
        >
          <span className="text-lg">
            {isBouncerNetwork ? <FaTrash /> : <FaSignOutAlt />}
          </span>
          <span>
            {isBouncerNetwork ? (
              <Trans>Delete network</Trans>
            ) : (
              <Trans>Disconnect</Trans>
            )}
          </span>
        </button>
      </div>
    </BottomSheet>
  );
};

export default ServerBottomSheet;
