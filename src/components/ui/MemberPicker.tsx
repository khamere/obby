import { t } from "@lingui/core/macro";
import {
  type ComponentProps,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import type { CompletionProvider } from "../../hooks/useCompletion";
import { useIsTouchInput } from "../../hooks/useIsTouchInput";
import { useSuggestionKeys } from "../../hooks/useSuggestionKeys";
import { BaseModal } from "../../lib/modal/BaseModal";
import { type NickCandidate, ViaLabel } from "../chat/completionProviders";
import SuggestionList from "./SuggestionList";
import { TextInput } from "./TextInput";

interface MemberPickerProps {
  provider: CompletionProvider<NickCandidate>;
  isOpen: boolean;
  isNarrowView: boolean;
  // Reads the name typed so far, which the filter starts from when the list opens.
  initialFilter?: () => string;
  onSelect: (username: string) => void;
  onClose: () => void;
}

const MAX_FLOATING_MEMBERS = 20;

export function MemberPicker({
  provider,
  isOpen,
  isNarrowView,
  initialFilter,
  onSelect,
  onClose,
}: MemberPickerProps) {
  const [selectedIndex, setSelectedIndex] = useState(0);
  const [filterText, setFilterText] = useState("");
  const listRef = useRef<HTMLDivElement>(null);
  const isTouch = useIsTouchInput();

  const members = provider.getItems("");
  const needle = filterText.toLowerCase();
  const matching = members.filter((u) =>
    u.username.toLowerCase().includes(needle),
  );
  const shown = isNarrowView
    ? matching
    : matching.slice(0, MAX_FLOATING_MEMBERS);

  useSuggestionKeys({
    isActive: isOpen,
    count: shown.length,
    selectedIndex,
    onMove: setSelectedIndex,
    onAccept: (index) => {
      // The narrow modal's filter field keeps Enter to dismiss the keyboard.
      if (isNarrowView && document.activeElement?.tagName === "INPUT")
        return false;
      const user = shown[index];
      if (user) onSelect(user.username);
      return true;
    },
    onClose,
  });

  useEffect(() => {
    // BaseModal handles outside clicks for the narrow view.
    if (!isOpen || isNarrowView) return;
    const handleClickOutside = (e: MouseEvent) => {
      if (listRef.current && !listRef.current.contains(e.target as Node))
        onClose();
    };
    document.addEventListener("mousedown", handleClickOutside);
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, [isOpen, isNarrowView, onClose]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: we read the typed name once, as the list opens
  useLayoutEffect(() => {
    setFilterText(isOpen ? (initialFilter?.() ?? "") : "");
    setSelectedIndex(0);
  }, [isOpen]);

  const filterField = (
    className: string,
    props: ComponentProps<typeof TextInput> = {},
  ) => (
    <TextInput
      {...props}
      placeholder={t`Filter members…`}
      value={filterText}
      onChange={(e) => {
        setFilterText(e.target.value);
        setSelectedIndex(0);
      }}
      className={`w-full bg-discord-dark-400 text-discord-text-strong text-sm rounded-md px-3 py-2 focus:outline-none focus:ring-1 focus:ring-discord-text-link flex-shrink-0 ${className}`}
    />
  );

  if (!isOpen || members.length === 0) return null;

  if (isNarrowView) {
    return (
      <BaseModal
        isOpen={true}
        onClose={onClose}
        title={t`Select Member`}
        maxWidth="sm"
        closeOnClickOutside={true}
        closeOnEsc={true}
      >
        <div className="p-3 flex flex-col flex-1 min-h-0">
          {filterField("mb-3")}
          <div className="flex-1 overflow-y-auto min-h-0">
            {shown.map((user, index) => (
              <button
                key={user.id}
                type="button"
                className={`row-interactive py-3 text-base ${
                  index === selectedIndex ? "row-interactive-active" : ""
                }`}
                onClick={() => onSelect(user.username)}
                onMouseEnter={() => setSelectedIndex(index)}
              >
                <span className="w-8 h-8 rounded-full bg-discord-dark-400 flex items-center justify-center text-sm text-discord-text-strong shrink-0">
                  {user.username.charAt(0).toUpperCase()}
                </span>
                <span className="flex-1 min-w-0 truncate">{user.username}</span>
                {user.bridgedVia && <ViaLabel via={user.bridgedVia} />}
                {user.isOnline && (
                  <span className="w-2 h-2 rounded-full bg-discord-green shrink-0" />
                )}
              </button>
            ))}
          </div>
        </div>
      </BaseModal>
    );
  }

  return (
    <div
      ref={listRef}
      className="surface-floating absolute bottom-16 right-4 z-[9999] min-w-56 max-w-md"
    >
      <div className="px-2 pt-2">
        {filterField("", {
          autoFocus: !isTouch,
          // The list keys stop while no member matches, so we take Escape here before a dialog behind us sees it.
          onKeyDown: (e) => {
            if (e.key !== "Escape") return;
            e.preventDefault();
            e.stopPropagation();
            onClose();
          },
        })}
      </div>
      <SuggestionList
        title={provider.title}
        items={shown}
        getKey={provider.getKey}
        selectedIndex={selectedIndex}
        onHover={setSelectedIndex}
        onPick={(user) => onSelect(user.username)}
        renderItem={provider.renderItem}
        embedded
      />
    </div>
  );
}

export default MemberPicker;
