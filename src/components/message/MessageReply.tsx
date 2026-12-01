import { Trans, useLingui } from "@lingui/react/macro";
import type React from "react";
import {
  FaFileAlt,
  FaFilePdf,
  FaFilm,
  FaImage,
  FaLock,
  FaVolumeUp,
} from "react-icons/fa";

// Inlined from react-icons/ri — avoids loading the entire RI icon sub-package (~2.1MB).
const RiReplyFill = ({ className }: { className?: string }) => (
  <svg
    xmlns="http://www.w3.org/2000/svg"
    viewBox="0 0 24 24"
    width="1em"
    height="1em"
    fill="currentColor"
    className={className}
    aria-hidden="true"
  >
    <path d="M11 20L1 12L11 4V9C16.5228 9 21 13.4772 21 19C21 19.2729 20.9891 19.5433 20.9676 19.8107C19.4605 16.9502 16.458 15 13 15H11V20Z" />
  </svg>
);

import { canShowImageUrl } from "../../lib/imageUtils";
import { serverFilehosts } from "../../lib/ircUtils";
import {
  type AttachmentKind,
  bodyWithoutAttachmentLinks,
  describeAttachment,
} from "../../lib/messageAttachments";
import { stripIrcFormatting } from "../../lib/messageFormatter";
import { useNickColor } from "../../lib/nickColor";
import useStore from "../../store";
import type { MessageType } from "../../types";
import { CloseButton } from "../ui/CloseButton";

const KIND_ICONS = {
  image: FaImage,
  video: FaFilm,
  audio: FaVolumeUp,
  pdf: FaFilePdf,
  file: FaFileAlt,
} as const;

const AttachmentIcon = ({ kind }: { kind: AttachmentKind }) => {
  const Icon = KIND_ICONS[kind];
  return <Icon className="flex-shrink-0" />;
};

interface MessageReplyProps {
  replyMessage: MessageType;
  theme: string;
  onUsernameClick?: (e: React.MouseEvent) => void;
  onIrcLinkClick?: (url: string) => void;
  onReplyClick?: () => void;
  onClose?: () => void;
  // We show the name a plain reply starts with, so the user sees what goes out before sending.
  sentAs?: string | null;
  // The ranks a reply goes to, as `@#chan`, when it answers a line only they received.
  statusTarget?: string;
}

export const MessageReply: React.FC<MessageReplyProps> = ({
  replyMessage,
  theme,
  onUsernameClick,
  onReplyClick,
  onClose,
  sentAs,
  statusTarget,
}) => {
  const { t } = useLingui();
  const replyUsername = replyMessage.displayNick ?? replyMessage.userId;
  const via = replyMessage.bridgedVia;
  const replyColor = useNickColor(replyUsername);

  const mediaVisibilityLevel = useStore(
    (state) => state.globalSettings.mediaVisibilityLevel,
  );
  const server = replyMessage.serverId
    ? useStore.getState().servers.find((s) => s.id === replyMessage.serverId)
    : null;

  const handleUsernameClick = (e: React.MouseEvent) => {
    e.stopPropagation();
    onUsernameClick?.(e);
  };

  const attachment = describeAttachment(replyMessage);
  const plainContent = stripIrcFormatting(
    attachment
      ? bodyWithoutAttachmentLinks(replyMessage)
      : replyMessage.content,
  )
    .replace(/\n+/g, " ")
    .trim();

  const thumbnailUrl =
    attachment?.thumbnailUrl &&
    canShowImageUrl(
      attachment.thumbnailUrl,
      mediaVisibilityLevel,
      serverFilehosts(server),
    )
      ? attachment.thumbnailUrl
      : null;

  const isClickable = !!onReplyClick && !onClose;
  // We keep the colon and space out of the translated text, since they are the form on the wire.
  const sample = `${sentAs}: …`;

  return (
    <div
      // The quote sits on a translucent ground, so a tinted row would otherwise
      // show straight through it. This lets the row paint an opaque one.
      data-reply-quote={onClose ? undefined : ""}
      className={`flex min-w-0 w-full overflow-hidden transition-colors
        ${
          onClose
            ? "bg-discord-dark-100 rounded-t-lg border-b border-discord-text-strong/[0.06]"
            : "bg-black/[0.22] mb-2 rounded-md border border-discord-text-strong/[0.04]"
        }
        ${isClickable ? "cursor-pointer hover:bg-black/[0.32]" : ""}`}
      onClick={isClickable ? onReplyClick : undefined}
      title={isClickable ? t`Click to jump to message` : ""}
    >
      <div className="w-0.5 flex-shrink-0 bg-discord-reply/70 rounded-l" />
      <div className="flex-1 min-w-0 py-1.5 px-2.5 overflow-hidden">
        <div className="flex items-center gap-1.5 mb-0.5">
          <RiReplyFill className="text-[11px] flex-shrink-0 text-discord-reply/70" />
          <span
            className="text-xs font-semibold text-discord-reply hover:underline cursor-pointer truncate"
            style={replyColor ? { color: replyColor } : undefined}
            onClick={handleUsernameClick}
            data-nick={replyUsername}
            data-nick-kind="reply"
          >
            {replyUsername}
          </span>
          {replyMessage.bridgedVia && (
            <span
              className={`text-[10px] text-${theme}-text-muted flex-shrink-0`}
              data-bridged-via={replyMessage.bridgedVia}
            >
              <Trans>via {via}</Trans>
            </span>
          )}
          {statusTarget && (
            <span
              className={`text-[10px] text-${theme}-text-muted flex-shrink-0`}
              title={t`Only members with this rank or higher see this message`}
            >
              <Trans>to {statusTarget}</Trans>
            </span>
          )}
        </div>
        {plainContent && (
          <div
            className={`text-xs text-${theme}-text-muted opacity-80 ${onClose ? "line-clamp-3" : "truncate"}`}
          >
            {plainContent}
          </div>
        )}
        {attachment && (
          <div className="flex items-center gap-1.5 text-xs text-discord-text-muted opacity-80 min-w-0">
            {attachment.encrypted ? (
              <FaLock className="flex-shrink-0 text-discord-green" />
            ) : (
              <AttachmentIcon kind={attachment.kind} />
            )}
            <span className="truncate">{attachment.name}</span>
          </div>
        )}
        {onClose && sentAs && (
          <div
            className={`mt-0.5 text-[10px] text-${theme}-text-muted break-words`}
            data-reply-sent-as=""
          >
            <Trans>
              Sent as <span className="font-mono">{sample}</span>
            </Trans>
          </div>
        )}
      </div>
      {thumbnailUrl && (
        <img
          src={thumbnailUrl}
          alt=""
          loading="lazy"
          decoding="async"
          className="w-10 h-10 rounded object-cover flex-shrink-0 self-center mr-1.5 my-1.5 bg-transparent"
          draggable={false}
        />
      )}
      {onClose && <CloseButton label={t`Cancel reply`} onClick={onClose} />}
    </div>
  );
};

// A reply whose original is older than the loaded history: draft/reply
// carries only the msgid, so the author and text come from the saved copy,
// and a click pages back to the original.
export const UnloadedReply: React.FC<{
  saved: { nick: string; text: string } | null;
  onClick: () => void;
}> = ({ saved, onClick }) => {
  const { t } = useLingui();
  return (
    <button
      type="button"
      className="flex min-w-0 w-full overflow-hidden text-left bg-black/[0.22] mb-2 rounded-md border border-discord-text-strong/[0.04] cursor-pointer hover:bg-black/[0.32] transition-colors"
      onClick={onClick}
      title={t`Load older messages and jump to the original`}
    >
      <div className="w-0.5 flex-shrink-0 bg-discord-reply/70 rounded-l" />
      {saved ? (
        <div className="flex-1 min-w-0 py-1.5 px-2.5 overflow-hidden">
          <div className="flex items-center gap-1.5 mb-0.5">
            <RiReplyFill className="text-[11px] flex-shrink-0 text-discord-reply/70" />
            <span className="text-xs font-semibold text-discord-reply truncate">
              {saved.nick}
            </span>
          </div>
          {saved.text && (
            <div className="text-xs text-discord-text-muted opacity-80 truncate">
              {saved.text}
            </div>
          )}
        </div>
      ) : (
        <div className="flex items-center gap-1.5 py-1.5 px-2.5 min-w-0">
          <RiReplyFill className="text-[11px] flex-shrink-0 text-discord-reply/70" />
          <span className="text-xs italic text-discord-text-muted opacity-80 truncate">
            {t`Reply to an earlier message`}
          </span>
        </div>
      )}
    </button>
  );
};
