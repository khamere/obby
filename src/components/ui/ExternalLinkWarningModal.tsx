import { Trans, useLingui } from "@lingui/react/macro";
import type React from "react";
import { useState } from "react";
import { FaCheck, FaCopy, FaExternalLinkAlt } from "react-icons/fa";
import { copyToClipboard } from "../../lib/clipboard";
import { revealHiddenChars } from "../../lib/hiddenChars";
import { ConfirmDialog } from "../../lib/modal/ConfirmDialog";
import { openExternalUrl } from "../../lib/openUrl";
import { isTauri } from "../../lib/platformUtils";

interface ExternalLinkWarningModalProps {
  isOpen: boolean;
  url: string;
  // Called once the link is opened; the dialog opens it itself. On the web
  // the confirm control is a real link, so a popup blocker cannot stop it;
  // the apps hand the URL to the system browser.
  onConfirm: () => void;
  onCancel: () => void;
}

const ExternalLinkWarningModal: React.FC<ExternalLinkWarningModalProps> = ({
  isOpen,
  url,
  onConfirm,
  onCancel,
}) => {
  const { t } = useLingui();
  const [copied, setCopied] = useState(false);

  // Only web links become an anchor or go to the system browser; anything
  // else (javascript:, data:, custom schemes) is closed without opening.
  const webLink = (() => {
    try {
      const parsed = new URL(url);
      return parsed.protocol === "http:" || parsed.protocol === "https:"
        ? parsed
        : undefined;
    } catch {
      return undefined;
    }
  })();
  const webUrl = webLink?.href;
  // We show the address as the browser parsed it, so a look-alike host reads
  // in its xn-- form and the path holds no character that reorders the text.
  const shownUrl = revealHiddenChars(webUrl ?? url);
  const hasUserInfo = !!(webLink?.username || webLink?.password);
  const hasForeignLetters = !!webLink?.hostname
    .split(".")
    .some((label) => label.startsWith("xn--"));

  const handleCopy = () => {
    copyToClipboard(webUrl ?? url).then((isCopied) => {
      if (!isCopied) return;
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    });
  };

  const inApp = isTauri();
  const handleConfirm = () => {
    if (inApp && webUrl) void openExternalUrl(webUrl);
    onConfirm();
  };

  return (
    <ConfirmDialog
      isOpen={isOpen}
      title={<Trans>External Link Warning</Trans>}
      confirmLabel={
        <>
          <FaExternalLinkAlt className="inline text-sm" />
          <Trans>Open Link</Trans>
        </>
      }
      confirmHref={inApp ? undefined : webUrl}
      onConfirm={handleConfirm}
      onCancel={onCancel}
    >
      <div className="space-y-4">
        <p className="text-discord-text-normal">
          <Trans>You are about to open an external link:</Trans>
        </p>

        {webLink && (
          <p
            data-testid="link-warning-site"
            className="text-lg font-semibold text-discord-text-strong break-all"
          >
            {webLink.host}
          </p>
        )}

        <div className="bg-discord-dark-400 rounded p-3 break-all flex items-center gap-2">
          <code
            data-testid="link-warning-url"
            className="text-sm text-discord-text-link flex-1 max-h-32 overflow-y-auto"
          >
            {shownUrl}
          </code>
          <button
            type="button"
            aria-label={copied ? t`Copied` : t`Copy URL`}
            onClick={handleCopy}
            className="shrink-0 p-1.5 rounded text-discord-text-muted hover:text-discord-text-normal hover:bg-discord-dark-300 transition-colors"
          >
            {copied ? <FaCheck className="text-green-400" /> : <FaCopy />}
          </button>
        </div>

        {hasUserInfo && (
          <p className="text-sm text-yellow-200">
            <Trans>
              Check the site name above: the text before “@” in the address is
              not part of it.
            </Trans>
          </p>
        )}

        {hasForeignLetters && (
          <p className="text-sm text-yellow-200">
            <Trans>
              Check the site name above: it has letters from other alphabets
              that can look like a familiar site.
            </Trans>
          </p>
        )}

        <div className="bg-yellow-500 bg-opacity-10 border border-yellow-500 border-opacity-30 rounded p-3">
          <p className="text-sm text-yellow-200">
            <Trans>
              <strong>⚠️ Be careful!</strong> Only open links from trusted
              sources. Malicious links can compromise your security or privacy.
            </Trans>
          </p>
        </div>

        <p className="text-sm text-discord-text-normal">
          <Trans>Do you want to open this link in a new tab?</Trans>
        </p>
      </div>
    </ConfirmDialog>
  );
};

export default ExternalLinkWarningModal;
