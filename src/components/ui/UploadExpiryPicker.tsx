import { t } from "@lingui/core/macro";
import { Trans } from "@lingui/react/macro";
import { useId } from "react";
import { useIsTouchInput } from "../../hooks/useIsTouchInput";
import { toUploadExpiry, type UploadExpiry } from "../../lib/userFilehost";

export function uploadExpiryOptions(): {
  value: UploadExpiry;
  label: string;
}[] {
  return [
    { value: "", label: t`Never` },
    { value: "1h", label: t`1 hour` },
    { value: "1d", label: t`24 hours` },
    { value: "7d", label: t`1 week` },
  ];
}

/** How long the files waiting in the composer stay on the user's own host. */
export function UploadExpiryPicker({
  value,
  onChange,
}: {
  value: UploadExpiry;
  onChange: (value: UploadExpiry) => void;
}) {
  const isTouch = useIsTouchInput();
  const labelId = useId();
  return (
    <div
      className={`flex items-center gap-2 px-3 pb-2 text-xs text-discord-text-muted ${isTouch ? "pt-2" : ""}`}
    >
      <span id={labelId}>
        <Trans>Expires</Trans>
      </span>
      <select
        aria-labelledby={labelId}
        value={value}
        onChange={(e) => onChange(toUploadExpiry(e.target.value))}
        className={`rounded border border-discord-button-secondary-default bg-discord-dark-300 px-2 text-discord-text-normal focus:border-discord-text-link focus:outline-none ${
          isTouch ? "min-h-11 text-sm" : "py-1"
        }`}
      >
        {uploadExpiryOptions().map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
    </div>
  );
}

export default UploadExpiryPicker;
