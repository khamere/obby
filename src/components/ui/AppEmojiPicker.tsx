import type { EmojiClickData } from "emoji-picker-react";
import { lazy, Suspense, useRef } from "react";
import { useMediaQuery } from "../../hooks/useMediaQuery";
import type { PickerCustomEmoji } from "../../lib/customEmojiPicker";
import { LoadingSpinner } from "./LoadingSpinner";

// We load the picker library when a picker first opens, so it stays out of the startup bundle.
const AppEmojiPickerPanel = lazy(() => import("./AppEmojiPickerPanel"));

interface AppEmojiPickerProps {
  onEmojiClick: (emojiData: EmojiClickData) => void;
  reactedEmojis?: string[];
  // draft/custom-emoji: optional list of network/channel-scoped
  // emojis to surface in the picker as a separate category.  Click
  // result will have `isCustom: true` and `names[0]` set to the
  // shortcode -- callers should funnel through emojiClickValue().
  customEmojis?: PickerCustomEmoji[];
}

const toUnified = (emoji: string) =>
  [...emoji]
    .map((c) => c.codePointAt(0)?.toString(16))
    .filter(Boolean)
    .join("-");

/**
 * Shared emoji picker with app-wide defaults.
 * On mobile the search input is not auto-focused (prevents keyboard popup).
 */
export function AppEmojiPicker({
  onEmojiClick,
  reactedEmojis,
  customEmojis,
}: AppEmojiPickerProps) {
  const isMobile = useMediaQuery();
  const wrapperRef = useRef<HTMLDivElement>(null);
  const height = isMobile ? 500 : 400;

  return (
    <div ref={wrapperRef} data-reaction-picker="">
      {reactedEmojis && reactedEmojis.length > 0 && (
        <style>
          {reactedEmojis
            .map(
              (e) =>
                `[data-reaction-picker] button.epr-emoji[data-unified="${toUnified(e)}"] { background: rgba(59,130,246,0.25) !important; border-radius: 6px !important; }`,
            )
            .join("\n")}
        </style>
      )}
      <Suspense
        fallback={
          <div style={{ height }} className="flex items-center justify-center">
            <LoadingSpinner />
          </div>
        }
      >
        <AppEmojiPickerPanel
          onEmojiClick={onEmojiClick}
          customEmojis={customEmojis}
          height={height}
          isMobile={isMobile}
          wrapperRef={wrapperRef}
        />
      </Suspense>
    </div>
  );
}
