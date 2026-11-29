import { Trans } from "@lingui/react/macro";
import type { EmojiClickData } from "emoji-picker-react";
import {
  Component,
  lazy,
  type ReactNode,
  Suspense,
  useEffect,
  useRef,
} from "react";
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

// The library's search takes focus once it loads; until then we hold focus and keep
// the keys typed for the search here, so the stray-typing handler never sends them to the composer.
function PickerLoading({
  height,
  shouldTakeFocus,
}: {
  height: number;
  shouldTakeFocus: boolean;
}) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (shouldTakeFocus) ref.current?.focus();
  }, [shouldTakeFocus]);
  return (
    <div
      ref={ref}
      tabIndex={-1}
      onKeyDown={(e) => {
        if (e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey)
          e.stopPropagation();
      }}
      style={{ height }}
      className="flex items-center justify-center focus:outline-none"
    >
      <LoadingSpinner />
    </div>
  );
}

// A picker chunk can fail to load, for example after a deploy replaced it while
// the app was open, so we show the failure in the picker and the app keeps running.
class PickerLoadBoundary extends Component<
  { height: number; children: ReactNode },
  { hasFailed: boolean }
> {
  state = { hasFailed: false };

  static getDerivedStateFromError() {
    return { hasFailed: true };
  }

  render() {
    return this.state.hasFailed ? (
      <div
        role="alert"
        style={{ height: this.props.height }}
        className="flex items-center justify-center p-4 text-center text-sm text-discord-text-muted"
      >
        <Trans>
          Could not load the emoji picker. Reload Obby to try again.
        </Trans>
      </div>
    ) : (
      this.props.children
    );
  }
}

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
      <PickerLoadBoundary height={height}>
        <Suspense
          fallback={
            <PickerLoading height={height} shouldTakeFocus={!isMobile} />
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
      </PickerLoadBoundary>
    </div>
  );
}
