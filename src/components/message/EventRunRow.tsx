import { Trans, useLingui } from "@lingui/react/macro";
import type React from "react";
import { FaChevronDown, FaChevronRight } from "react-icons/fa";
import { useIsTouchInput } from "../../hooks/useIsTouchInput";
import { type EventGroup, getEventRunSummary } from "../../lib/eventGrouping";

interface EventRunRowProps {
  group: EventGroup;
  isExpanded: boolean;
  onToggle: (row: HTMLButtonElement) => void;
}

// One line for a run of joins, parts, quits, nick changes, kicks and mode
// changes; it expands to the single rows. The button is the row's outermost
// element, so its offsetTop is measured against the message list, which
// holding the row in place relies on.
export const EventRunRow: React.FC<EventRunRowProps> = ({
  group,
  isExpanded,
  onToggle,
}) => {
  const { i18n } = useLingui();
  const isTouchInput = useIsTouchInput();
  const time = new Intl.DateTimeFormat(i18n.locale, {
    hour: "2-digit",
    minute: "2-digit",
  }).format(group.timestamp);
  const Chevron = isExpanded ? FaChevronDown : FaChevronRight;
  const summary = getEventRunSummary(group.runParts ?? []);
  return (
    <button
      type="button"
      data-event-run
      aria-expanded={isExpanded}
      onClick={(e) => onToggle(e.currentTarget)}
      className={`flex w-full items-center px-4 py-1 mt-2 text-left hover:bg-discord-dark-500 transition-colors duration-75 ${isTouchInput ? "min-h-11" : ""}`}
    >
      <span className="flex-shrink-0 mr-3 w-3 flex items-center justify-center text-discord-text-muted">
        <Chevron className="w-3 h-3" aria-hidden />
      </span>
      <span
        className="flex-1 min-w-0 truncate text-sm italic text-discord-text-muted"
        title={summary}
      >
        {summary}
      </span>
      <span className="hidden sm:inline flex-shrink-0 whitespace-nowrap ml-2 text-sm text-discord-text-link">
        {isExpanded ? <Trans>Show less</Trans> : <Trans>Show more</Trans>}
      </span>
      <span className="flex-shrink-0 whitespace-nowrap opacity-70 text-xs text-discord-text-muted ml-2">
        {time}
      </span>
    </button>
  );
};
