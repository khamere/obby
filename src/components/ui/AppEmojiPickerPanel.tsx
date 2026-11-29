import { useLingui } from "@lingui/react/macro";
import EmojiPicker, {
  type EmojiClickData,
  EmojiStyle,
  Theme,
} from "emoji-picker-react";
import { type RefObject, useEffect } from "react";
import type { PickerCustomEmoji } from "../../lib/customEmojiPicker";

interface AppEmojiPickerPanelProps {
  onEmojiClick: (emojiData: EmojiClickData) => void;
  customEmojis?: PickerCustomEmoji[];
  height: number;
  isMobile: boolean;
  wrapperRef: RefObject<HTMLDivElement | null>;
}

export default function AppEmojiPickerPanel({
  onEmojiClick,
  customEmojis,
  height,
  isMobile,
  wrapperRef,
}: AppEmojiPickerPanelProps) {
  const { t } = useLingui();

  // The library calls element.focus() via requestAnimationFrame internally,
  // which races with autoFocusSearch={false}. Blurring after a short delay
  // reliably prevents the on-screen keyboard from appearing on mobile.
  useEffect(() => {
    if (!isMobile) return;
    const id = setTimeout(() => {
      const input =
        wrapperRef.current?.querySelector<HTMLInputElement>("input");
      input?.blur();
    }, 50);
    return () => clearTimeout(id);
  }, [isMobile, wrapperRef]);

  return (
    <EmojiPicker
      onEmojiClick={onEmojiClick}
      theme={Theme.DARK}
      emojiStyle={EmojiStyle.NATIVE}
      width="100%"
      height={height}
      searchPlaceholder={t`Search emojis...`}
      previewConfig={{ showPreview: false }}
      skinTonesDisabled={false}
      lazyLoadEmojis={true}
      autoFocusSearch={!isMobile}
      customEmojis={customEmojis}
    />
  );
}
