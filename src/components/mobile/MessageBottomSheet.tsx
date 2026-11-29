import { t } from "@lingui/core/macro";
import type React from "react";
import { useState } from "react";
import {
  FaExpand,
  FaGrinAlt,
  FaRegCopy,
  FaReply,
  FaTimes,
} from "react-icons/fa";
import { copyToClipboard } from "../../lib/clipboard";
import BottomSheet from "./BottomSheet";

interface MessageBottomSheetProps {
  isOpen: boolean;
  onClose: () => void;
  onReply?: () => void;
  onReact?: (buttonElement: Element) => void;
  onDelete?: () => void;
  onOpenMedia?: () => void;
  copyText?: string;
  canReply: boolean;
  canReact: boolean;
  canDelete: boolean;
  canOpenMedia?: boolean;
}

const MessageBottomSheet: React.FC<MessageBottomSheetProps> = ({
  isOpen,
  onClose,
  onReply,
  onReact,
  onDelete,
  onOpenMedia,
  copyText,
  canReply,
  canReact,
  canDelete,
  canOpenMedia = false,
}) => {
  const [hasCopyFailed, setHasCopyFailed] = useState(false);
  const close = () => {
    setHasCopyFailed(false);
    onClose();
  };

  const actions: {
    id: string;
    label: string;
    icon: React.ReactNode;
    onClick: (e: React.MouseEvent<HTMLButtonElement>) => void;
    className?: string;
  }[] = [];

  if (canReply && onReply) {
    actions.push({
      id: "reply",
      label: t`Reply`,
      icon: <FaReply />,
      onClick: () => {
        onReply();
        close();
      },
    });
  }

  if (canReact && onReact) {
    actions.push({
      id: "react",
      label: t`React`,
      icon: <FaGrinAlt />,
      onClick: (e) => {
        onReact(e.currentTarget);
        close();
      },
    });
  }

  if (copyText) {
    actions.push({
      id: "copy",
      label: hasCopyFailed ? t`Copy failed, tap to retry` : t`Copy`,
      icon: <FaRegCopy />,
      onClick: () => {
        copyToClipboard(copyText).then((isCopied) =>
          isCopied ? close() : setHasCopyFailed(true),
        );
      },
      className: hasCopyFailed ? "text-red-400" : undefined,
    });
  }

  if (canOpenMedia && onOpenMedia) {
    actions.push({
      id: "open-media",
      label: t`Open in viewer`,
      icon: <FaExpand />,
      onClick: () => {
        onOpenMedia();
        close();
      },
    });
  }

  if (canDelete && onDelete) {
    actions.push({
      id: "delete",
      label: t`Delete`,
      icon: <FaTimes />,
      onClick: () => {
        onDelete();
        close();
      },
      className: "text-red-400",
    });
  }

  if (actions.length === 0) return null;

  return (
    <BottomSheet isOpen={isOpen} onClose={close}>
      <div className="px-2 pb-2">
        {actions.map((action) => (
          <button
            key={action.id}
            type="button"
            className={`sheet-row ${action.className ?? ""}`}
            onClick={action.onClick}
          >
            <span className="text-lg">{action.icon}</span>
            <span>{action.label}</span>
          </button>
        ))}
      </div>
    </BottomSheet>
  );
};

export default MessageBottomSheet;
