import { t } from "@lingui/core/macro";
import { Trans } from "@lingui/react/macro";
import type React from "react";
import { useEffect, useState } from "react";
import { useIsTouchInput } from "../../../hooks/useIsTouchInput";
import type { SettingComponentProps } from "../../../lib/settings/types";
import {
  isValidFilehostUrl,
  normalizeLinkDomain,
  setUserFilehost,
  toUploadExpiry,
  type UploadExpiry,
  useUserFilehost,
} from "../../../lib/userFilehost";
import { uploadExpiryOptions } from "../UploadExpiryPicker";

const inputClass =
  "w-full rounded border border-discord-button-secondary-default bg-discord-dark-100 px-3 py-2 text-discord-text-normal placeholder-discord-text-muted focus:border-discord-text-link focus:outline-none disabled:opacity-50";
const buttonClass =
  "rounded px-4 py-2 disabled:opacity-50 disabled:cursor-not-allowed";

/**
 * The user's own upload host (Zipline). Stored by lib/userFilehost, not in
 * the settings object, so `value`/`onChange` are unused.
 */
export const UserFilehostField: React.FC<SettingComponentProps> = ({
  disabled,
}) => {
  const { url, token, expiry, perUpload, linkDomain } = useUserFilehost();
  const isTouch = useIsTouchInput();
  const [urlDraft, setUrlDraft] = useState(url);
  const [tokenDraft, setTokenDraft] = useState(token);
  const [expiryDraft, setExpiryDraft] = useState<UploadExpiry>(expiry);
  const [perUploadDraft, setPerUploadDraft] = useState(perUpload);
  const [linkDomainDraft, setLinkDomainDraft] = useState(linkDomain);
  const [message, setMessage] = useState<string | null>(null);

  useEffect(() => setUrlDraft(url), [url]);
  useEffect(() => setTokenDraft(token), [token]);
  useEffect(() => setExpiryDraft(expiry), [expiry]);
  useEffect(() => setPerUploadDraft(perUpload), [perUpload]);
  useEffect(() => setLinkDomainDraft(linkDomain), [linkDomain]);

  const hasAddress = urlDraft.trim() !== "";
  const effectiveExpiry = hasAddress ? expiryDraft : "";
  const effectivePerUpload = hasAddress && perUploadDraft;
  const effectiveLinkDomain = hasAddress ? linkDomainDraft.trim() : "";
  const dirty =
    urlDraft.trim() !== url ||
    tokenDraft.trim() !== token ||
    effectiveExpiry !== expiry ||
    effectivePerUpload !== perUpload ||
    effectiveLinkDomain !== linkDomain;

  const modeOptions: { value: boolean; label: string }[] = [
    { value: false, label: t`Same for every upload` },
    { value: true, label: t`Choose for each upload` },
  ];

  const save = () => {
    const trimmed = urlDraft.trim();
    if (trimmed && !isValidFilehostUrl(trimmed)) {
      setMessage(
        t`Enter the http(s) address of your Zipline, like https://img.example.com`,
      );
      return;
    }
    const domain = normalizeLinkDomain(effectiveLinkDomain);
    if (domain === null) {
      setMessage(t`Enter the link domain on its own, like img.example.com`);
      return;
    }
    setUserFilehost({
      url: trimmed,
      token: tokenDraft,
      expiry: effectiveExpiry,
      perUpload: effectivePerUpload,
      linkDomain: domain,
    });
    setLinkDomainDraft(domain);
    if (!trimmed) {
      setExpiryDraft("");
      setPerUploadDraft(false);
    }
    setMessage(trimmed ? t`File host saved.` : t`File host removed.`);
  };

  const remove = () => {
    setUrlDraft("");
    setTokenDraft("");
    setExpiryDraft("");
    setPerUploadDraft(false);
    setLinkDomainDraft("");
    setUserFilehost({ url: "", token: "", expiry: "", perUpload: false });
    setMessage(t`File host removed.`);
  };

  return (
    <div className="space-y-3">
      <p className="text-xs text-discord-text-muted">
        <Trans>
          Works with Zipline v3 and v4. Copy the token from your Zipline user
          settings. The host must allow uploads from this site (CORS). Anyone
          with the token can upload as you, so only use it on your own device.
        </Trans>
      </p>
      <label className="block space-y-1">
        <span className="text-sm font-semibold text-discord-text-normal">
          <Trans>Zipline address</Trans>
        </span>
        <input
          type="url"
          value={urlDraft}
          onChange={(e) => setUrlDraft(e.target.value)}
          disabled={disabled}
          placeholder="https://img.example.com"
          className={inputClass}
        />
      </label>
      <label className="block space-y-1">
        <span className="text-sm font-semibold text-discord-text-normal">
          <Trans>Upload token</Trans>
        </span>
        <input
          type="password"
          value={tokenDraft}
          onChange={(e) => setTokenDraft(e.target.value)}
          disabled={disabled}
          autoComplete="off"
          spellCheck={false}
          placeholder={t`Paste your Zipline token`}
          className={inputClass}
        />
      </label>
      <label className="block space-y-1">
        <span className="text-sm font-semibold text-discord-text-normal">
          <Trans>Delete uploads after</Trans>
        </span>
        <select
          value={effectiveExpiry}
          onChange={(e) => setExpiryDraft(toUploadExpiry(e.target.value))}
          disabled={disabled || !hasAddress}
          className={`${inputClass} ${isTouch ? "min-h-11" : ""}`}
        >
          {uploadExpiryOptions().map((o) => (
            <option key={o.value} value={o.value}>
              {o.label}
            </option>
          ))}
        </select>
      </label>
      {hasAddress && (
        <fieldset
          className="space-y-1"
          aria-label={t`When to choose the time`}
          disabled={disabled}
        >
          {modeOptions.map((o) => (
            <label
              key={String(o.value)}
              className={`flex items-center gap-2 text-sm text-discord-text-normal ${isTouch ? "min-h-11" : ""}`}
            >
              <input
                type="radio"
                name="user-filehost-expiry-mode"
                checked={perUploadDraft === o.value}
                onChange={() => setPerUploadDraft(o.value)}
              />
              {o.label}
            </label>
          ))}
        </fieldset>
      )}
      <label className="block space-y-1">
        <span className="text-sm font-semibold text-discord-text-normal">
          <Trans>Link domain</Trans>
        </span>
        <input
          type="text"
          value={hasAddress ? linkDomainDraft : ""}
          onChange={(e) => setLinkDomainDraft(e.target.value)}
          disabled={disabled || !hasAddress}
          autoComplete="off"
          autoCapitalize="none"
          spellCheck={false}
          placeholder="links.example.com"
          aria-describedby="user-filehost-link-domain-hint"
          className={inputClass}
        />
      </label>
      <p
        id="user-filehost-link-domain-hint"
        className="text-xs text-discord-text-muted"
      >
        <Trans>
          Optional. Upload links use this domain instead of the host's default.
          It has to be a domain your Zipline is reachable on.
        </Trans>
      </p>
      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          onClick={save}
          disabled={disabled || !dirty}
          className={`${buttonClass} bg-discord-primary text-white hover:opacity-90`}
        >
          <Trans>Save</Trans>
        </button>
        {url && (
          <button
            type="button"
            onClick={remove}
            disabled={disabled}
            className={`${buttonClass} bg-discord-dark-400 text-discord-text-normal hover:bg-discord-dark-300`}
          >
            <Trans>Remove</Trans>
          </button>
        )}
      </div>
      {message && <p className="text-sm text-discord-text-normal">{message}</p>}
    </div>
  );
};
