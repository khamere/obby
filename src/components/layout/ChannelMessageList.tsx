import { Trans } from "@lingui/react/macro";
import type * as React from "react";
import {
  Fragment,
  forwardRef,
  memo,
  useCallback,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { flushSync } from "react-dom";
import { NARROW_VIEW_QUERY } from "../../hooks/useMediaQuery";
import { useMessageJump } from "../../hooks/useMessageJump";
import {
  isScrolledToBottom,
  SCROLL_TOLERANCE,
  useScrollToBottom,
} from "../../hooks/useScrollToBottom";
import { buildMarkdownFromSelection } from "../../lib/chatMarkdownCopy";
import {
  type EventGroup,
  groupConsecutiveEvents,
} from "../../lib/eventGrouping";
import { followTarget, isPastUnreadLine } from "../../lib/followTarget";
import { findMessageRow } from "../../lib/highlightRow";
import { withoutRepeatedGapMarkers } from "../../lib/history/historyLines";
import ircClient from "../../lib/ircClient";
import { isJumping } from "../../lib/jumpToMessage";
import { shouldShowMessageHeader } from "../../lib/messageGrouping";
import useStore from "../../store";
import {
  loadNewerMessages,
  loadOlderMessages,
  showMessagesFromReadMarker,
  showPresent,
  showSavedHistory,
} from "../../store/handlers/history";
import {
  firstUnreadMessageId,
  isChatMessage,
  isOwnMessage,
  messageTime,
  serverTracksReadMarker,
} from "../../store/helpers";
import { markMentionsSeen, unseenMentions } from "../../store/mentionLog";
import type { Message as MessageType } from "../../types";
import {
  CollapsedEventMessage,
  EventFloodRow,
} from "../message/CollapsedEventMessage";
import { MessageItem } from "../message/MessageItem";
import { MentionJumpBar } from "../ui/MentionJumpBar";
import { ScrollToBottomButton } from "../ui/ScrollToBottomButton";
import { MessageSkeletons } from "../ui/SkeletonRow";

export const DEFAULT_VISIBLE_MESSAGE_COUNT = 100;
// How close to either end of the list we start loading the next page.
const LOAD_AHEAD_PX = 800;
// How long we wait for an older page before letting scrolling ask again.
const OLDER_PAGE_TIMEOUT_MS = 10_000;
// A server that keeps refusing a page gets at most one request per wait.
const REFUSED_PAGE_RETRY_WAIT_MS = 5_000;
// How long a chat may stay behind placeholders while it finds its unread line.
const UNREAD_POSITIONING_LIMIT_MS = 4000;
// How long a chat may wait for history at all before it opens without it.
const UNREAD_POSITIONING_GIVE_UP_MS = 20_000;
// How long a chat waits for its read marker before opening at the bottom.
const READ_MARKER_WAIT_MS = 3000;
// The room left above the "New messages" line when a chat opens on it.
const UNREAD_LINE_MARGIN_PX = 48;
// How long the "New messages" line stays once everything under it is read.
const READ_LINE_LINGER_MS = 4000;
// The read messages we show above the "New messages" line.
const UNREAD_CONTEXT_ROWS = 20;
// How many messages a chat never read loads to reach its first message.
const NEVER_READ_PAGE_BACK_ROWS = 500;
// How many missed messages a reconnect loads at most when history is not saved; the line then marks the oldest one we hold.
const MISSED_PAGE_BACK_ROWS = 500;

type Opening =
  | { step: "marker" }
  | {
      step: "placing" | "loading" | "open";
      after: number | null;
      hasFetched: boolean;
      isOverdue?: boolean;
      hasGivenUp?: boolean;
      isRejoin?: boolean;
      awaitsRejoinHistory?: boolean;
      // The newest message we held when the connection came back.
      missedAfterId?: string;
      // The missed message we last asked the page before.
      pagedBackAt?: string;
    };

// Stable empty array — prevents selector from returning a new [] on every render
// when the channel has no messages yet (undefined ?? [] would create a new ref each time).
const EMPTY_MESSAGES: import("../../types").Message[] = [];

export interface ChannelMessageListHandle {
  scrollToBottom: () => void;
  getScrollState: () => {
    scrollTop: number;
    isAtBottom: boolean;
    visibleCount: number;
  };
}

interface ChannelMessageListProps {
  channelKey: string;
  serverId: string;
  channelId: string | null;
  privateChatId: string | null;
  isActive: boolean;
  isMemberListVisible: boolean;
  onReply: (msg: MessageType | null) => void;
  onUsernameContextMenu: (
    e: React.MouseEvent,
    username: string,
    serverId: string,
    channelId: string,
    avatarEl?: Element | null,
  ) => void;
  onIrcLinkClick: (url: string) => void;
  onReactClick: (msg: MessageType, el: Element) => void;
  onReactionUnreact: (emoji: string, msg: MessageType) => void;
  onOpenReactionModal: (
    msg: MessageType,
    position: { x: number; y: number },
  ) => void;
  onDirectReaction: (emoji: string, msg: MessageType) => void;
  onRedactMessage: (msg: MessageType) => void;
  onOpenProfile: (username: string) => void;
  joinChannel: (serverId: string, channelName: string) => void;
  highlightedMessageId?: string;
  searchHitMessageId?: string;
  // undefined = first visit; null = was at bottom; object = restore to saved position
  initialScrollState?: { scrollTop: number; visibleCount: number } | null;
}

export const ChannelMessageList = forwardRef<
  ChannelMessageListHandle,
  ChannelMessageListProps
>(
  (
    {
      channelKey,
      serverId,
      channelId,
      privateChatId,
      isActive,
      isMemberListVisible,
      onReply,
      onUsernameContextMenu,
      onIrcLinkClick,
      onReactClick,
      onReactionUnreact,
      onOpenReactionModal,
      onDirectReaction,
      onRedactMessage,
      onOpenProfile,
      joinChannel,
      highlightedMessageId,
      searchHitMessageId,
      initialScrollState,
    },
    ref,
  ) => {
    const [visibleMessageCount, setVisibleMessageCount] = useState(
      initialScrollState?.visibleCount ?? DEFAULT_VISIBLE_MESSAGE_COUNT,
    );
    // Ref mirror so getScrollState closure always reads the current value without needing it as a dep.
    const visibleMessageCountRef = useRef(visibleMessageCount);
    visibleMessageCountRef.current = visibleMessageCount;
    // Distinguishes initial join (full-screen spinner) from subsequent "load more" (button spinner).
    const [isFetchingMore, setIsFetchingMore] = useState(false);
    const isFetchingMoreRef = useRef(false);
    const oldestAtFetchRef = useRef<string | null>(null);
    // We note the oldest message whose older page is on its way, so a load of the chat that ends while saved history is still read is not taken for that page.
    const olderPageSentAtRef = useRef<string | null | undefined>(undefined);
    // We remember the oldest row when an older page added nothing, so we ask
    // the server for each older page once.
    // The oldest message id (null for an empty chat) at which the server last
    // sent an empty older page; undefined until that happens.
    const emptyOlderPageAtRef = useRef<string | null | undefined>(undefined);
    // The oldest message id at which the server last refused an older page.
    const refusedOlderPageRef = useRef<{
      oldestId: string | null;
      at: number;
    } | null>(null);
    const messagesEndRef = useRef<HTMLDivElement>(null);
    const messagesContainerRef = useRef<HTMLDivElement>(null);
    const messagesInnerRef = useRef<HTMLDivElement>(null);
    // prev scrollHeight for prepend delta-correction.
    const prevScrollHeightRef = useRef(0);
    const prevFilteredLengthRef = useRef(0);
    const prevFirstMsgIdRef = useRef<string | null>(null);
    // Set when older messages are prepended, so the correction below knows a
    // changed first row came from a prepend; a bottom append also slides slice(-N).
    const pendingPrependRef = useRef(false);
    const droppedRowsAnchorRef = useRef<{ id: string; top: number } | null>(
      null,
    );
    // Shared scrollHeight baseline between the delta-correction layout effect and the inner
    // ResizeObserver. When scrollTop is corrected after a prepend, we update this so the RO's
    // "was at bottom" check is not fooled by the adjusted scrollTop vs its stale prevSH.
    const resizeObserverPrevSHRef = useRef(0);
    // The row at the top of the view and where it sits, so a preview that
    // grows or shrinks above the reader leaves what they are reading where it
    // is. Native scroll anchoring is off on the list (it fought the prepend
    // correction), so the list keeps its own.
    const viewAnchorRef = useRef<{ id: string; top: number } | null>(null);
    const captureViewAnchor = (container: HTMLElement) => {
      const box = container.getBoundingClientRect();
      // The first row that starts inside the view, found by bisection since
      // rows sit in order. A row cut by the top edge may itself be what
      // changes size, and its own top is no place to hold on to.
      const rows = container.querySelectorAll<HTMLElement>("[data-message-id]");
      let lo = 0;
      let hi = rows.length;
      while (lo < hi) {
        const mid = (lo + hi) >> 1;
        if (rows[mid].getBoundingClientRect().top >= box.top - 1) hi = mid;
        else lo = mid + 1;
      }
      const row = rows[lo] as HTMLElement | undefined;
      const id = row?.getAttribute("data-message-id");
      viewAnchorRef.current =
        row && id
          ? { id, top: row.getBoundingClientRect().top - box.top }
          : null;
    };
    const keepViewAnchor = (container: HTMLElement): boolean => {
      const anchor = viewAnchorRef.current;
      const row = anchor && findMessageRow(container, anchor.id);
      if (!row) return false;
      const top =
        row.getBoundingClientRect().top - container.getBoundingClientRect().top;
      if (Math.abs(top - anchor.top) > 1)
        container.scrollTop += top - anchor.top;
      return true;
    };

    const channelMessages = useStore(
      useCallback(
        (state) => state.messages[channelKey] ?? EMPTY_MESSAGES,
        [channelKey],
      ),
    );
    const servers = useStore((state) => state.servers);
    const mobileViewActiveColumn = useStore(
      (state) => state.ui.mobileViewActiveColumn,
    );

    const channel = useMemo(
      () =>
        channelId
          ? (servers
              .find((s) => s.id === serverId)
              ?.channels.find((c) => c.id === channelId) ?? null)
          : null,
      [servers, serverId, channelId],
    );
    const privateChat = useMemo(
      () =>
        privateChatId
          ? (servers
              .find((s) => s.id === serverId)
              ?.privateChats?.find((pc) => pc.id === privateChatId) ?? null)
          : null,
      [servers, serverId, privateChatId],
    );
    const historyTarget = channel?.name ?? privateChat?.username;
    const isDetached = useStore((state) => !!state.historyWindows[channelKey]);
    const isDetachedRef = useRef(isDetached);
    isDetachedRef.current = isDetached;
    const wasDetachedRef = useRef(isDetached);
    const windowJumpId = useStore(
      (state) => state.historyWindows[channelKey]?.jumpId,
    );
    // Leaving a window for the present shows this very list, while a window
    // that joins the present builds a new one around the rows on screen.
    const windowPresent = useStore(
      (state) => state.historyWindows[channelKey]?.present,
    );
    const windowPresentRef = useRef(windowPresent);
    if (windowPresent) windowPresentRef.current = windowPresent;
    const shownFirstIdRef = useRef<string | null>(null);
    const isLoadingNewerRef = useRef(false);
    // The newest message id when a newer page we asked the server for did not come.
    const missedNewerPageRef = useRef<{
      newestId: string | null;
      at: number;
    } | null>(null);

    useEffect(() => {
      if (historyTarget) showSavedHistory(useStore, serverId, historyTarget);
    }, [serverId, historyTarget]);

    const { isScrolledUp, wasAtBottomRef, scrollToBottom } = useScrollToBottom(
      messagesContainerRef,
      messagesEndRef,
      {
        channelId: `${channelId || privateChatId}-${isMemberListVisible}`,
        isInitiallyScrolledUp: !!initialScrollState,
      },
    );

    // Snapshot of the last known scroll position captured while the container was visible.
    // getScrollState() reads this instead of the live DOM because React commits display:none
    // before running cleanup effects, collapsing scrollTop/scrollHeight/clientHeight to 0.
    const lastScrollTopRef = useRef(initialScrollState?.scrollTop ?? 0);
    const hasReadPastLineRef = useRef(false);

    // biome-ignore lint/correctness/useExhaustiveDependencies: captureViewAnchor only reads refs, so the listener we attach once never goes stale
    useEffect(() => {
      const container = messagesContainerRef.current;
      if (!container) return;
      const onScroll = () => {
        if (container.clientHeight > 0) {
          lastScrollTopRef.current = container.scrollTop;
          captureViewAnchor(container);
          const line = container.querySelector("[data-unread-line]");
          hasReadPastLineRef.current = isPastUnreadLine(
            line
              ? line.getBoundingClientRect().top -
                  container.getBoundingClientRect().top
              : null,
            UNREAD_LINE_MARGIN_PX,
          );
        }
      };
      container.addEventListener("scroll", onScroll, { passive: true });
      return () => container.removeEventListener("scroll", onScroll);
    }, []);

    // Restore scroll position when a keep-alive channel transitions from hidden to visible.
    // display:none may reset scrollTop to 0; lastScrollTopRef was captured while visible.
    const prevActiveRef = useRef(isActive);
    useLayoutEffect(() => {
      if (isActive && !prevActiveRef.current) {
        const container = messagesContainerRef.current;
        if (container && lastScrollTopRef.current > 0) {
          container.scrollTop = lastScrollTopRef.current;
        }
      }
      prevActiveRef.current = isActive;
    }, [isActive]);

    useImperativeHandle(ref, () => ({
      // Sending a message or leaving a reply goes to the present, so it ends a hold on a jumped-to row.
      scrollToBottom: () => {
        releaseJump();
        wasAtBottomRef.current = true;
        scrollToBottom();
      },
      getScrollState: () => ({
        scrollTop: lastScrollTopRef.current,
        // A jump scrolls from the bottom toward its row, so the list is not at the bottom while it holds one.
        isAtBottom: wasAtBottomRef.current && !isHoldingRef.current,
        visibleCount: visibleMessageCountRef.current,
      }),
    }));

    // biome-ignore lint/correctness/useExhaustiveDependencies: runs when the reader returns to the bottom; isJumpTakingOver reads refs and the store
    useEffect(() => {
      // When the user returns to the bottom, shrink the window back to the base so
      // slice(-N) resumes trimming old messages from the top (memory optimization).
      // Only shrink if we grew above the base — preserves a sub-default saved visibleCount.
      // A pending or held jump has grown the window to reach its row, so we keep it.
      if (!isScrolledUp && !isDetachedRef.current && !isJumpTakingOver()) {
        setVisibleMessageCount((prev) =>
          prev > DEFAULT_VISIBLE_MESSAGE_COUNT
            ? DEFAULT_VISIBLE_MESSAGE_COUNT
            : prev,
        );
      }
    }, [isScrolledUp]);

    // Whether we moved the scroll to put the anchored row back where it was.
    const keepAnchoredRow = (): boolean => {
      const container = messagesContainerRef.current;
      const anchor = droppedRowsAnchorRef.current;
      droppedRowsAnchorRef.current = null;
      const anchorTop = anchor && rowTop(anchor.id);
      if (!container || !anchor || anchorTop == null) return false;
      container.scrollTop += anchorTop - anchor.top;
      return true;
    };

    const rowTop = (id: string): number | null => {
      const container = messagesContainerRef.current;
      const row = container && findMessageRow(container, id);
      return container && row
        ? row.getBoundingClientRect().top -
            container.getBoundingClientRect().top
        : null;
    };

    const [trackedList, setTrackedList] = useState({
      messages: channelMessages,
      jumpId: windowJumpId,
    });
    const displayedMessages = useMemo(
      () =>
        withoutRepeatedGapMarkers(channelMessages.slice(-visibleMessageCount)),
      [channelMessages, visibleMessageCount],
    );
    const {
      isHoldingRef,
      isHoldingRow,
      isHoldingShownRow,
      isHoldingJump,
      holdRow,
      releaseJump,
      keepHeldRowInPlace,
    } = useMessageJump({
      containerRef: messagesContainerRef,
      serverId,
      isActive,
      channelMessages,
      displayedMessages,
      visibleMessageCount,
      setVisibleMessageCount,
      windowJumpId,
      wasAtBottomRef,
    });

    // The present can reach further back than the window, so we start the
    // joined list on the row that was first on screen and add rows only below.
    const joinKeptIndex =
      wasDetachedRef.current &&
      !isDetached &&
      channelMessages !== windowPresentRef.current &&
      (isLoadingNewerRef.current || isHoldingRef.current)
        ? channelMessages.findIndex((m) => m.id === shownFirstIdRef.current)
        : -1;
    const hasKeptRowsAtJoin = joinKeptIndex >= 0;
    // A reader who pages down into the present reads on from the rows on screen.
    const isReadingOnAtJoin = hasKeptRowsAtJoin && isLoadingNewerRef.current;
    // The DOM still shows the window during this render, so we note where the rows on screen sit.
    if (isReadingOnAtJoin && messagesContainerRef.current)
      captureViewAnchor(messagesContainerRef.current);
    // We grow the window during render: grown one commit later, slice(-N)
    // would drop the top rows for a commit and remount them all.
    if (
      trackedList.messages !== channelMessages ||
      trackedList.jumpId !== windowJumpId
    ) {
      setTrackedList({ messages: channelMessages, jumpId: windowJumpId });
      const previous = trackedList.messages;
      const delta = channelMessages.length - previous.length;
      const isFirstChanged = channelMessages[0]?.id !== previous[0]?.id;
      const isSameWindow = trackedList.jumpId === windowJumpId;
      // A window that joins the present keeps its top row, so it is still the same list.
      const isSameList = isSameWindow || !isFirstChanged;
      // The DOM still shows the dropped rows during this render, so we measure
      // here. The first kept row gains a date header, so we anchor on the next.
      const anchorId = channelMessages[1]?.id;
      if (
        isSameWindow &&
        isDetached &&
        delta < 0 &&
        isFirstChanged &&
        anchorId
      ) {
        const top = rowTop(anchorId);
        if (top !== null) droppedRowsAnchorRef.current = { id: anchorId, top };
      }
      if (hasKeptRowsAtJoin)
        setVisibleMessageCount(channelMessages.length - joinKeptIndex);
      else if (
        isSameList &&
        previous.length > 0 &&
        delta > 0 &&
        (isFirstChanged || isScrolledUp || isDetached || isHoldingRef.current)
      )
        setVisibleMessageCount((prev) => prev + delta);
    }
    // A jump that lands while the chat opens, like a notification tap at launch, keeps its row.
    const isJumpTakingOver = () =>
      isJumping() || !!useStore.getState().ui.messageJump || isHoldingRow();

    const locallyHidden = channelMessages.length > visibleMessageCount;
    const serverHasMore =
      (channel?.hasMoreHistory ?? privateChat?.hasMoreHistory) === true;
    const hasMoreMessages = locallyHidden || serverHasMore;
    // The DOM still shows the top skeleton during this render, so we measure
    // the first row here to keep it in place once the skeleton goes.
    const [hadMoreMessages, setHadMoreMessages] = useState(hasMoreMessages);
    if (hadMoreMessages !== hasMoreMessages) {
      setHadMoreMessages(hasMoreMessages);
      const firstId = displayedMessages[0]?.id;
      const top = !hasMoreMessages && firstId ? rowTop(firstId) : null;
      if (firstId && top !== null)
        droppedRowsAnchorRef.current = { id: firstId, top };
    }

    // Our own rows and those of the people we talk to in private never fold into a flood.
    const ownNick = ircClient.getNick(serverId);
    const privateChats = servers.find((s) => s.id === serverId)?.privateChats;
    const keptNicks = useMemo(
      () =>
        new Set(
          [ownNick, ...(privateChats ?? []).map((pc) => pc.username)]
            .filter((n): n is string => !!n)
            .map((n) => n.toLowerCase()),
        ),
      [ownNick, privateChats],
    );
    // A flood counts the rows above the window too, so its numbers do not
    // depend on how many rows are mounted. Private chats never fold floods.
    const eventGroups = useMemo(
      () =>
        groupConsecutiveEvents(
          displayedMessages,
          channelId
            ? {
                earlier: channelMessages.slice(
                  0,
                  Math.max(0, channelMessages.length - visibleMessageCount),
                ),
                keptNicks,
              }
            : undefined,
        ),
      [
        displayedMessages,
        channelId,
        channelMessages,
        visibleMessageCount,
        keptNicks,
      ],
    );
    // The floods the reader expanded, by the id of one of their rows; view state only.
    const [expandedFloodIds, setExpandedFloodIds] = useState<
      ReadonlySet<string>
    >(() => new Set());
    const isFloodExpanded = (group: EventGroup) =>
      group.messages.some((m) => expandedFloodIds.has(m.id));
    // The clicked row stays where it is on screen, as after a jump.
    const toggleFlood = (group: EventGroup, row: HTMLButtonElement) => {
      holdRow(row, { keepsOffset: true });
      const isExpanded = isFloodExpanded(group);
      const container = messagesContainerRef.current;
      const floodRows = () =>
        container ? [...container.querySelectorAll("[data-event-flood]")] : [];
      const index = floodRows().indexOf(row);
      const hadFocus = document.activeElement === row;
      flushSync(() =>
        setExpandedFloodIds((prev) => {
          const next = new Set(prev);
          if (isExpanded) for (const m of group.messages) next.delete(m.id);
          else next.add(group.messages[group.messages.length - 1].id);
          return next;
        }),
      );
      // The row's key changes with its state, so we hold and focus the new button.
      const replacement = floodRows()[index];
      if (!row.isConnected && replacement instanceof HTMLButtonElement) {
        holdRow(replacement, { keepsOffset: true });
        if (hadFocus) replacement.focus({ preventScroll: true });
      }
      if (container && isScrolledToBottom(container)) {
        releaseJump();
        wasAtBottomRef.current = true;
      }
    };

    const isLoadingHistory =
      (channel?.isLoadingHistory ?? privateChat?.isLoadingHistory) === true;

    const readMarker = channel ? channel.readMarker : privateChat?.readMarker;
    const isServerConnected =
      servers.find((s) => s.id === serverId)?.isConnected === true;
    // A private chat gets no history load of its own after a reconnect, so we look for an edge in view once the server has welcomed us.
    const isPrivateChatReady =
      !!privateChat &&
      servers.find((s) => s.id === serverId)?.isRegistered === true;
    // An empty older page ends the history only until the chat offers more or reconnects, so we ask again then.
    const olderOfferRef = useRef({ serverHasMore, isServerConnected });
    useLayoutEffect(() => {
      const previous = olderOfferRef.current;
      olderOfferRef.current = { serverHasMore, isServerConnected };
      if (
        (serverHasMore && !previous.serverHasMore) ||
        (isServerConnected && !previous.isServerConnected)
      )
        emptyOlderPageAtRef.current = undefined;
    }, [serverHasMore, isServerConnected]);
    const isAppFocused = useStore((state) => state.ui.isAppFocused !== false);
    const isAppFocusedRef = useRef(isAppFocused);
    isAppFocusedRef.current = isAppFocused;
    // While the user is away we follow new messages only until the "New
    // messages" line reaches the top, so nothing unseen scrolls out of view.
    // biome-ignore lint/correctness/useExhaustiveDependencies: refs and scrollToBottom are stable
    const followNewMessages = useCallback(() => {
      const container = messagesContainerRef.current;
      const line = container?.querySelector<HTMLElement>("[data-unread-line]");
      if (!container || isAppFocusedRef.current || !line) {
        scrollToBottom();
        return;
      }
      const lineTop =
        line.getBoundingClientRect().top -
        container.getBoundingClientRect().top +
        container.scrollTop;
      container.scrollTop = followTarget(
        lineTop - UNREAD_LINE_MARGIN_PX,
        container.scrollHeight - container.clientHeight,
        hasReadPastLineRef.current,
      );
    }, []);
    const tracksReadMarker = useStore((state) =>
      serverTracksReadMarker(state, serverId),
    );
    const keepsHistory = useStore(
      (state) => state.globalSettings.keepHistory !== false,
    );
    // We keep the marker as it stood on arrival, so the "New messages" line
    // stays put while the chat is read. This also deliberately survives a
    // keep-alive tab switch: resetting it when a hidden list becomes visible
    // re-runs unread placement after scroll restoration and pulls the reader
    // down to the marker on their first return.
    const [opening, setOpening] = useState<Opening>({ step: "marker" });
    // A request owns this ref only while its result is safe to apply.
    const markerPageRequestRef = useRef<Opening | null>(null);
    const openingHasGivenUp = opening.step !== "marker" && opening.hasGivenUp;
    // If a read-marker page is still in flight while this kept-alive list is
    // hidden, its completion must not later take over the restored viewport.
    useLayoutEffect(() => {
      if (
        !isActive &&
        opening.step !== "marker" &&
        (opening.step === "placing" ||
          opening.step === "loading" ||
          openingHasGivenUp)
      ) {
        markerPageRequestRef.current = null;
        setOpening((o) =>
          o.step !== "marker" &&
          (o.step === "placing" || o.step === "loading" || o.hasGivenUp)
            ? { ...o, step: "open", hasGivenUp: false }
            : o,
        );
      }
    }, [isActive, opening.step, openingHasGivenUp]);
    // A server without read markers keeps no shared place, so its chats open
    // at the bottom.
    if (isActive && opening.step === "marker" && readMarker !== undefined)
      setOpening(
        tracksReadMarker
          ? {
              step: "placing",
              after: readMarker
                ? Date.parse(readMarker)
                : Number.NEGATIVE_INFINITY,
              hasFetched: false,
            }
          : { step: "open", after: null, hasFetched: false },
      );
    const unreadAfter = opening.step === "marker" ? null : opening.after;
    // A line placed anew has not been read past yet.
    // biome-ignore lint/correctness/useExhaustiveDependencies: we reset the flag whenever the line's place changes
    useEffect(() => {
      hasReadPastLineRef.current = false;
    }, [unreadAfter]);
    const isOverdue = opening.step !== "marker" && opening.isOverdue === true;
    const hasGivenUp = opening.step !== "marker" && opening.hasGivenUp === true;

    const firstUnreadId = useMemo(
      () =>
        unreadAfter == null
          ? undefined
          : firstUnreadMessageId(
              channelMessages,
              unreadAfter,
              ircClient.getNick(serverId),
            ),
      [channelMessages, unreadAfter, serverId],
    );
    // A page that lands after we opened without it can still bring unread
    // messages, so we place their line before the user reads past them.
    if (opening.step === "open" && hasGivenUp && firstUnreadId)
      setOpening({ ...opening, step: "placing" });
    const oldestLoaded = channelMessages[0];
    const needsMarkerPage =
      opening.step === "placing" &&
      !opening.hasFetched &&
      !hasGivenUp &&
      unreadAfter != null &&
      Number.isFinite(unreadAfter) &&
      !isDetached &&
      hasMoreMessages &&
      (!oldestLoaded || messageTime(oldestLoaded) > unreadAfter);
    const isPositioningOnUnread =
      isActive &&
      (opening.step === "placing" || opening.step === "loading") &&
      unreadAfter != null;

    // The rows that join below are unread until the scroll position is measured again.
    const isAwayFromPresent =
      isScrolledUp || isDetached || isPositioningOnUnread || isReadingOnAtJoin;
    // Messages that land while the user watches the bottom are read as they
    // arrive, so they never start a new line. We also clear the line when the
    // user sends a message, since sending means they have read the chat.
    const [watchedMessages, setWatchedMessages] = useState(channelMessages);
    if (watchedMessages !== channelMessages) {
      setWatchedMessages(channelMessages);
      const newest = channelMessages.at(-1);
      const ownNick = ircClient.getNick(serverId);
      const hasJustSent =
        !!newest &&
        newest.id !== watchedMessages.at(-1)?.id &&
        isChatMessage(newest) &&
        isOwnMessage(newest, ownNick);
      if (
        isActive &&
        opening.step === "open" &&
        opening.after != null &&
        newest &&
        (hasJustSent ||
          (!isAwayFromPresent &&
            isAppFocused &&
            !hasGivenUp &&
            !firstUnreadMessageId(watchedMessages, opening.after, ownNick)))
      )
        setOpening({
          ...opening,
          after: Math.max(opening.after, messageTime(newest)),
        });
    }
    // A reconnect brings what was said while we were offline, so we place the
    // line at the marker again and keep those messages unread.
    const [wasConnected, setWasConnected] = useState(isServerConnected);
    if (wasConnected !== isServerConnected) {
      setWasConnected(isServerConnected);
      if (
        isServerConnected &&
        isActive &&
        !isAwayFromPresent &&
        readMarker !== undefined
      )
        setOpening({
          step: "placing",
          after: readMarker ? Date.parse(readMarker) : Number.NEGATIVE_INFINITY,
          hasFetched: false,
          isRejoin: true,
          awaitsRejoinHistory: true,
          missedAfterId: channelMessages.at(-1)?.id,
        });
    }
    // The server sends its marker after we rejoin, and another client may
    // have read further while we were offline, so we follow it until we place
    // the line.
    if (
      (opening.step === "placing" || opening.step === "loading") &&
      opening.isRejoin
    ) {
      const marker = readMarker ? Date.parse(readMarker) : null;
      const after =
        marker !== null && (opening.after == null || marker > opening.after)
          ? marker
          : opening.after;
      // Private chats and servers without chathistory send no page after a
      // rejoin, so we stop waiting for one once the opening is overdue.
      const awaitsRejoinHistory =
        opening.awaitsRejoinHistory === true && !isLoadingHistory && !isOverdue;
      if (
        after !== opening.after ||
        awaitsRejoinHistory !== opening.awaitsRejoinHistory
      )
        setOpening({ ...opening, after, awaitsRejoinHistory });
    }
    useEffect(() => {
      if (!isActive) return;
      useStore.setState((state) =>
        state.ui.isChatAwayFromPresent === isAwayFromPresent
          ? {}
          : { ui: { ...state.ui, isChatAwayFromPresent: isAwayFromPresent } },
      );
    }, [isActive, isAwayFromPresent]);

    // Once the user has read past the line at the bottom, we keep it a moment
    // so a glance still shows where the new messages began, then drop it.
    const readUpTo = readMarker ? Date.parse(readMarker) : null;
    useEffect(() => {
      if (!isActive || opening.step !== "open" || isAwayFromPresent) return;
      if (!isAppFocused) return;
      if (readUpTo == null || unreadAfter == null || readUpTo <= unreadAfter)
        return;
      const timer = setTimeout(
        () =>
          setOpening((o) =>
            o.step === "open" ? { ...o, after: readUpTo } : o,
          ),
        READ_LINE_LINGER_MS,
      );
      return () => clearTimeout(timer);
    }, [
      isActive,
      opening.step,
      isAwayFromPresent,
      isAppFocused,
      readUpTo,
      unreadAfter,
    ]);

    // A chat restored at startup opens before we have logged in, so we wait
    // for its marker while the server could still send one.
    useEffect(() => {
      if (!isActive || opening.step !== "marker" || !isServerConnected) return;
      const timer = setTimeout(
        () => setOpening({ step: "open", after: null, hasFetched: false }),
        READ_MARKER_WAIT_MS,
      );
      return () => clearTimeout(timer);
    }, [isActive, opening.step, isServerConnected]);

    // Late history can hold the chat back, so after a while we place the
    // unread line with the rows that have arrived and keep unseen ones unread.
    useEffect(() => {
      if (!isActive || opening.step !== "placing" || isOverdue) return;
      const timer = setTimeout(
        () =>
          setOpening((o) =>
            o.step === "placing" ? { ...o, isOverdue: true } : o,
          ),
        UNREAD_POSITIONING_LIMIT_MS,
      );
      return () => clearTimeout(timer);
    }, [isActive, opening.step, isOverdue]);

    // A dropped connection or an unanswered request can leave history loading
    // for good, so we stop waiting and keep whatever arrives later unread.
    useEffect(() => {
      if (!isPositioningOnUnread || hasGivenUp) return;
      const timer = setTimeout(
        () =>
          setOpening((o) =>
            o.step === "placing" || o.step === "loading"
              ? { ...o, step: "placing", isOverdue: true, hasGivenUp: true }
              : o,
          ),
        UNREAD_POSITIONING_GIVE_UP_MS,
      );
      return () => clearTimeout(timer);
    }, [isPositioningOnUnread, hasGivenUp]);

    // We ask once per opening, also when React runs the effect twice, and drop
    // the page if the user has moved on before it arrives.
    // biome-ignore lint/correctness/useExhaustiveDependencies: the marker, the loaded rows and loading decide when to ask
    useEffect(() => {
      if (!needsMarkerPage || !historyTarget) return;
      if (opening.step !== "placing" || opening.after == null) return;
      if (isLoadingHistory && !isOverdue) return;
      if (isJumpTakingOver()) return;
      if (markerPageRequestRef.current === opening) return;
      const request = opening;
      markerPageRequestRef.current = request;
      setOpening({ ...opening, step: "loading", hasFetched: true });
      showMessagesFromReadMarker(
        useStore,
        serverId,
        historyTarget,
        opening.after,
        () => markerPageRequestRef.current === request && !isJumpTakingOver(),
      ).finally(() =>
        setOpening((o) =>
          o.step === "loading" ? { ...o, step: "placing" } : o,
        ),
      );
    }, [needsMarkerPage, isLoadingHistory, isOverdue]);

    // biome-ignore lint/correctness/useExhaustiveDependencies: refs are stable; the list and the opening step decide when to look
    useLayoutEffect(() => {
      if (!isActive || opening.step !== "placing") return;
      if (isJumpTakingOver()) {
        setOpening({ ...opening, step: "open", hasGivenUp: false });
        return;
      }
      const isWaitingForHistory =
        (isLoadingHistory || opening.awaitsRejoinHistory === true) &&
        !hasGivenUp;
      if ((isWaitingForHistory && !isOverdue) || needsMarkerPage) return;
      const container = messagesContainerRef.current;
      if (!container) return;
      // A chat never read starts at its first message, so we page back to it until the give-up wait ends while the backlog is short, and a longer one opens on the oldest message we hold with the rest left unread; a refused or empty page or a closed connection brings nothing, so we wait only while a page is on its way.
      if (
        opening.after === Number.NEGATIVE_INFINITY &&
        serverHasMore &&
        !hasGivenUp &&
        channelMessages.length < NEVER_READ_PAGE_BACK_ROWS &&
        (isFetchingMoreRef.current || isWaitingForHistory || loadOlder(false))
      )
        return;
      // Without saved history a reconnect brings only the newest page, so we page back from the first missed message until a page brings nothing new.
      const missedAt = opening.missedAfterId
        ? channelMessages.findIndex((m) => m.id === opening.missedAfterId)
        : -1;
      const firstMissed =
        missedAt >= 0 ? channelMessages[missedAt + 1] : undefined;
      const missedRows = channelMessages.length - missedAt - 1;
      if (
        !keepsHistory &&
        firstMissed &&
        firstMissed.id !== opening.pagedBackAt &&
        !isOverdue &&
        isServerConnected &&
        historyTarget &&
        missedRows >= ircClient.chathistoryPageSize(serverId) &&
        missedRows < MISSED_PAGE_BACK_ROWS
      ) {
        setOpening({ ...opening, pagedBackAt: firstMissed.id });
        ircClient.requestChathistoryBefore(
          serverId,
          historyTarget,
          new Date(messageTime(firstMissed)).toISOString(),
          { msgid: firstMissed.msgid },
        );
        return;
      }
      const index = channelMessages.findIndex((m) => m.id === firstUnreadId);
      if (index >= 0 && channelMessages.length - index > visibleMessageCount) {
        setVisibleMessageCount(
          channelMessages.length - index + UNREAD_CONTEXT_ROWS,
        );
        return;
      }
      const line = container.querySelector<HTMLElement>("[data-unread-line]");
      // The server page we wait for can still bring the unread messages.
      if (!line && isWaitingForHistory) return;
      const top = line
        ? line.getBoundingClientRect().top -
          container.getBoundingClientRect().top +
          container.scrollTop
        : 0;
      const isLineAtEnd =
        top >= container.scrollHeight - container.clientHeight;
      // The rows below a window's end bring the line or the messages after it, so we ask for them and wait.
      if ((!line || isLineAtEnd) && isDetached && !isOverdue) {
        loadNewer();
        return;
      }
      setOpening({
        ...opening,
        step: "open",
        hasGivenUp: hasGivenUp && !firstUnreadId,
      });
      if (!line || isLineAtEnd) return;
      // The line sets the view now, so a row we kept in place for an earlier change lets go.
      droppedRowsAnchorRef.current = null;
      // We measured the line with the rows that just landed above it, so the prepend correction skips them.
      resetWindowTracking();
      container.scrollTop = Math.max(0, top - UNREAD_LINE_MARGIN_PX);
      resizeObserverPrevSHRef.current = container.scrollHeight;
      holdRow(line, { keepsOffset: true });
      // The bottom detection can still deliver what it saw before we moved,
      // so we have it look again once those reports are out.
      requestAnimationFrame(() =>
        requestAnimationFrame(() =>
          container.dispatchEvent(new Event("scroll")),
        ),
      );
    }, [
      displayedMessages,
      opening,
      isActive,
      isLoadingHistory,
      needsMarkerPage,
      isFetchingMore,
      serverHasMore,
    ]);

    // Scroll to bottom on initial mount, unless a saved position was passed in.
    // A jump can mount the list, and its layout effect has already placed the row.
    // biome-ignore lint/correctness/useExhaustiveDependencies: run once on mount only
    useEffect(() => {
      const container = messagesContainerRef.current;
      if (!container) return;
      if (isHoldingRef.current) {
        wasAtBottomRef.current = false;
        lastScrollTopRef.current = container.scrollTop;
      } else if (initialScrollState) {
        container.scrollTop = initialScrollState.scrollTop;
        lastScrollTopRef.current = initialScrollState.scrollTop;
        wasAtBottomRef.current = false;
      } else {
        container.scrollTop = container.scrollHeight;
        lastScrollTopRef.current = container.scrollHeight;
        wasAtBottomRef.current = true;
      }
    }, []);

    const historyRefusedAt =
      channel?.historyRefusedAt ?? privateChat?.historyRefusedAt;
    const seenHistoryRefusedAtRef = useRef(historyRefusedAt);
    const [refusedOldestId, setRefusedOldestId] = useState<string | null>();
    // A refusal says nothing about what the server holds, so the page stays
    // open to another request and never counts as an empty one.
    // biome-ignore lint/correctness/useExhaustiveDependencies: runs once per refusal; the oldest message is read as it stands then
    useLayoutEffect(() => {
      if (historyRefusedAt === seenHistoryRefusedAtRef.current) return;
      seenHistoryRefusedAtRef.current = historyRefusedAt;
      if (historyRefusedAt === undefined) return;
      const oldestId = channelMessages[0]?.id ?? null;
      refusedOlderPageRef.current = { oldestId, at: historyRefusedAt };
      setRefusedOldestId(oldestId);
      if (emptyOlderPageAtRef.current === oldestId)
        emptyOlderPageAtRef.current = undefined;
    }, [historyRefusedAt]);
    // Nothing is on its way for a refused page until we ask again, so we keep its placeholders still.
    const isOlderPageRefused =
      !locallyHidden &&
      !isFetchingMore &&
      !isLoadingHistory &&
      refusedOldestId !== undefined &&
      refusedOldestId === (channelMessages[0]?.id ?? null);

    // Scroll to bottom after initial join history loads; clear fetch spinner at batch end.
    const wasLoadingHistoryRef = useRef(false);
    // biome-ignore lint/correctness/useExhaustiveDependencies: scrollToBottom is stable via useCallback; refs and setters are stable
    useLayoutEffect(() => {
      if (wasLoadingHistoryRef.current && !isLoadingHistory) {
        if (isFetchingMoreRef.current) {
          // A load that ends before our older page is on its way is another load of the chat, so we keep waiting for the page.
          if (olderPageSentAtRef.current === oldestAtFetchRef.current) {
            // delta correction for scroll position is handled by useLayoutEffect([displayedMessages])
            isFetchingMoreRef.current = false;
            setIsFetchingMore(false);
            if (
              (channelMessages[0]?.id ?? null) === oldestAtFetchRef.current &&
              refusedOlderPageRef.current?.oldestId !== oldestAtFetchRef.current
            )
              emptyOlderPageAtRef.current = oldestAtFetchRef.current;
          }
        } else if (
          !isDetachedRef.current &&
          !isHoldingRef.current &&
          wasAtBottomRef.current
        ) {
          scrollToBottom();
        }
      }
      wasLoadingHistoryRef.current = isLoadingHistory;
    }, [isLoadingHistory]);

    const [isLoadingNewer, setIsLoadingNewer] = useState(false);

    const resetWindowTracking = () => {
      prevFilteredLengthRef.current = channelMessages.length;
      prevFirstMsgIdRef.current = channelMessages[0]?.id ?? null;
      pendingPrependRef.current = false;
    };

    // We treat a jump's swap of every message as a new list, so we skip the prepend correction.
    // biome-ignore lint/correctness/useExhaustiveDependencies: runs when a jump replaces the window; refs are stable
    useLayoutEffect(() => {
      if (windowJumpId === undefined) return;
      resetWindowTracking();
    }, [windowJumpId]);

    // biome-ignore lint/correctness/useExhaustiveDependencies: runs when the chat returns to the present; refs and setters are stable
    useLayoutEffect(() => {
      const wasDetached = wasDetachedRef.current;
      wasDetachedRef.current = isDetached;
      if (isDetached || !wasDetached) return;
      resetWindowTracking();
      // A jump on its way to a row, or holding one of the rows shown, owns the scroll position.
      if (useStore.getState().ui.messageJump || isHoldingShownRow()) return;
      if (isReadingOnAtJoin) {
        const container = messagesContainerRef.current;
        if (!container) return;
        // The joined list can change the height of the rows above the reader, so we put the rows on screen back in place.
        droppedRowsAnchorRef.current = null;
        keepViewAnchor(container);
        resizeObserverPrevSHRef.current = container.scrollHeight;
        container.dispatchEvent(new Event("scroll"));
        return;
      }
      releaseJump();
      setVisibleMessageCount(DEFAULT_VISIBLE_MESSAGE_COUNT);
      wasAtBottomRef.current = true;
      scrollToBottom();
    }, [isDetached]);

    useLayoutEffect(() => {
      shownFirstIdRef.current = displayedMessages[0]?.id ?? null;
    }, [displayedMessages]);

    useLayoutEffect(() => {
      const newLength = channelMessages.length;
      const newFirstId = channelMessages[0]?.id ?? null;
      const delta = newLength - prevFilteredLengthRef.current;
      // A page at the message cap drops as many rows at the bottom as it adds at the top, so we also tell a prepend by the old first row moving down.
      if (
        prevFilteredLengthRef.current > 0 &&
        newFirstId !== prevFirstMsgIdRef.current &&
        (delta > 0 ||
          channelMessages.some((m) => m.id === prevFirstMsgIdRef.current))
      )
        pendingPrependRef.current = true;

      prevFilteredLengthRef.current = newLength;
      prevFirstMsgIdRef.current = newFirstId;
    }, [channelMessages]);

    // Compensate scrollTop when content is prepended above the viewport.
    // biome-ignore lint/correctness/useExhaustiveDependencies: runs on every displayedMessages render to capture the resulting scrollHeight; refs are stable
    useLayoutEffect(() => {
      const container = messagesContainerRef.current;
      if (!container) return;

      // Skip while container is display:none — scrollHeight collapses to 0 and would
      // poison prevScrollHeightRef, causing a huge spurious delta on the next visible render.
      if (container.clientHeight === 0) return;

      const prevHeight = prevScrollHeightRef.current;
      const newHeight = container.scrollHeight;

      const wasPrepend = pendingPrependRef.current;
      // We keep the flag until the height changes, since a render can commit the
      // prepend before the new rows have any height.
      if (wasPrepend && newHeight !== prevHeight) {
        pendingPrependRef.current = false;
      }

      // We read the position here because the scrolled-up state updates a
      // render late, after the first scroll that loads a page.
      const wasAboveBottom =
        container.scrollTop + container.clientHeight <
        prevHeight - SCROLL_TOLERANCE;
      // The jump has already put the row it holds back in place in this commit,
      // and the row last at the top of the view may be one its scroll was passing.
      if (wasPrepend && isHoldingShownRow()) pendingPrependRef.current = false;
      else if (wasAboveBottom && prevHeight > 0 && wasPrepend) {
        const grew = newHeight > prevHeight;
        if (grew) container.scrollTop += newHeight - prevHeight;
        // Rows can also leave the bottom in the same commit, so we then put
        // the row the reader was looking at back in place.
        const isAnchored = keepViewAnchor(container);
        if (isAnchored) pendingPrependRef.current = false;
        if (grew || isAnchored) resizeObserverPrevSHRef.current = newHeight;
      }

      if (keepAnchoredRow()) resizeObserverPrevSHRef.current = newHeight;

      prevScrollHeightRef.current = newHeight;
    }, [displayedMessages]);

    // biome-ignore lint/correctness/useExhaustiveDependencies: runs when the top skeleton goes; refs are stable
    useLayoutEffect(() => {
      keepAnchoredRow();
    }, [hasMoreMessages]);

    // Re-stick to bottom when inner message content grows (media/audio previews loading).
    // Uses prevScrollHeight instead of wasAtBottomRef to avoid stale-flag race where the
    // ref is true while the user is actively scrolling up.
    // When the container width changes (member list toggle, window resize), text reflows
    // and scrollHeight changes; preserve proportional scroll position for scrolled-up users.
    // biome-ignore lint/correctness/useExhaustiveDependencies: scrollToBottom is a stable ref
    useEffect(() => {
      const container = messagesContainerRef.current;
      const inner = messagesInnerRef.current;
      if (!inner || !container) return;
      let prevClientWidth = container.clientWidth;
      const observer = new ResizeObserver(() => {
        if (container.clientHeight === 0) return;
        // Effect may re-initialize while container is display:none (ref=0).
        // Re-seed with current dimensions and skip — no reliable "was at bottom" data.
        if (resizeObserverPrevSHRef.current === 0) {
          resizeObserverPrevSHRef.current = container.scrollHeight;
          prevClientWidth = container.clientWidth;
          return;
        }
        const currentClientWidth = container.clientWidth;
        const widthChanged = currentClientWidth !== prevClientWidth;
        prevClientWidth = currentClientWidth;
        const prevSH = resizeObserverPrevSHRef.current;
        // A list that shrank has already pulled the scroll back to its end.
        const wasAtPrevBottom =
          container.scrollTop + container.clientHeight >=
          Math.min(prevSH, container.scrollHeight) - SCROLL_TOLERANCE;
        resizeObserverPrevSHRef.current = container.scrollHeight;
        if (isHoldingRef.current) {
          keepHeldRowInPlace();
        } else if (wasAtPrevBottom && !isDetachedRef.current) {
          followNewMessages();
        } else if (!keepViewAnchor(container) && widthChanged && prevSH > 0) {
          const ratio = container.scrollTop / prevSH;
          container.scrollTop = Math.round(ratio * container.scrollHeight);
        }
        // Whatever moved, the next change is measured from where the view is now.
        captureViewAnchor(container);
      });
      observer.observe(inner);
      return () => observer.disconnect();
    }, [isLoadingHistory, channelId, privateChatId]);

    // The keyboard resizes the list without scrolling it: we keep the bottom in
    // view, and we pull back a scroll WebKit leaves past the end once it grows.
    // biome-ignore lint/correctness/useExhaustiveDependencies: refs and scrollToBottom are stable
    useEffect(() => {
      const container = messagesContainerRef.current;
      if (!container) return;
      let frame = 0;
      const keepPlace = () => {
        if (container.clientHeight === 0) return;
        if (isHoldingRef.current) {
          keepHeldRowInPlace();
          return;
        }
        if (wasAtBottomRef.current && !isDetachedRef.current) {
          scrollToBottom();
          return;
        }
        const end = container.scrollHeight - container.clientHeight;
        if (container.scrollTop > end) container.scrollTop = end;
      };
      let height = container.clientHeight;
      const observer = new ResizeObserver(() => {
        if (container.clientHeight === height) return;
        height = container.clientHeight;
        keepPlace();
        cancelAnimationFrame(frame);
        frame = requestAnimationFrame(keepPlace);
        // A list shown again after a page covered it fires no scroll event, so we look for an edge in view here.
        loadNearEdgesRef.current();
      });
      observer.observe(container);
      return () => {
        observer.disconnect();
        cancelAnimationFrame(frame);
      };
    }, []);

    const loadOlder = (isReaderScrolling: boolean): boolean => {
      if (!isActive || isLoadingHistory || isFetchingMoreRef.current)
        return false;
      const oldest = channelMessages[0];
      if (locallyHidden) {
        pendingPrependRef.current = true;
        setVisibleMessageCount((prev) => prev + DEFAULT_VISIBLE_MESSAGE_COUNT);
        return true;
      }
      if (!serverHasMore || !historyTarget) return false;
      // A closed connection answers nothing, so we ask on our own account only while connected.
      if (!isReaderScrolling && !isServerConnected) return false;
      // A server refuses history until it welcomes us and its refusal ends no load, so a private chat waits for the welcome and looks again then.
      if (privateChat && isServerConnected && !isPrivateChatReady) return false;
      // An empty chat has no oldest message, so the compare is on null: the
      // undefined-vs-null mismatch here used to ask again on every render.
      if ((oldest?.id ?? null) === emptyOlderPageAtRef.current) return false;
      // We ask for a refused page again only when the reader scrolls, so a
      // server that keeps refusing gets no requests on our own account.
      const refused = refusedOlderPageRef.current;
      if (
        refused?.oldestId === (oldest?.id ?? null) &&
        (!isReaderScrolling ||
          Date.now() - refused.at < REFUSED_PAGE_RETRY_WAIT_MS)
      )
        return false;
      refusedOlderPageRef.current = null;
      isFetchingMoreRef.current = true;
      oldestAtFetchRef.current = oldest?.id ?? null;
      // Without saved history the request goes out as we ask, while with it we read the saved rows first.
      olderPageSentAtRef.current = keepsHistory
        ? undefined
        : oldestAtFetchRef.current;
      setIsFetchingMore(true);
      const stopFetching = () => {
        isFetchingMoreRef.current = false;
        setIsFetchingMore(false);
      };
      // A page read from disk can start and end loading within one render,
      // which the loading watcher never sees, so we also stop after a while.
      setTimeout(() => {
        if (oldestAtFetchRef.current === (oldest?.id ?? null)) stopFetching();
      }, OLDER_PAGE_TIMEOUT_MS);
      loadOlderMessages(
        useStore,
        serverId,
        historyTarget,
        oldest?.timestamp ? new Date(oldest.timestamp).getTime() : Date.now(),
      )
        .then((isPageComing) => {
          if (isPageComing) olderPageSentAtRef.current = oldest?.id ?? null;
          else stopFetching();
        })
        .catch(stopFetching);
      return true;
    };

    useEffect(() => {
      if (!isFetchingMoreRef.current) return;
      if ((channelMessages[0]?.id ?? null) === oldestAtFetchRef.current) return;
      oldestAtFetchRef.current = null;
      isFetchingMoreRef.current = false;
      setIsFetchingMore(false);
    }, [channelMessages]);

    const loadNewer = (isReaderScrolling = false) => {
      if (!isDetached || !isActive || !historyTarget) return;
      if (isLoadingNewerRef.current) return;
      const newestId =
        useStore.getState().messages[channelKey]?.at(-1)?.id ?? null;
      // We ask for a newer page that did not come again only when the reader scrolls, so a server that keeps refusing gets no requests on our own account.
      const missed = missedNewerPageRef.current;
      if (
        missed?.newestId === newestId &&
        (!isReaderScrolling ||
          Date.now() - missed.at < REFUSED_PAGE_RETRY_WAIT_MS)
      )
        return;
      missedNewerPageRef.current = null;
      isLoadingNewerRef.current = true;
      setIsLoadingNewer(true);
      loadNewerMessages(useStore, serverId, historyTarget, () => {
        missedNewerPageRef.current = { newestId, at: Date.now() };
      }).finally(() => {
        isLoadingNewerRef.current = false;
        setIsLoadingNewer(false);
      });
    };

    const isTopSkeletonInView = (container: HTMLElement) => {
      const skeleton = hasMoreMessages
        ? messagesInnerRef.current?.firstElementChild
        : null;
      return (
        !!skeleton &&
        skeleton.getBoundingClientRect().bottom >
          container.getBoundingClientRect().top
      );
    };

    const loadNearEdgesRef = useRef((_isReaderScrolling = false) => {});
    loadNearEdgesRef.current = (isReaderScrolling = false) => {
      const container = messagesContainerRef.current;
      if (!container || container.clientHeight === 0) return;
      // Rows added below never move the held row, so we load newer ones while holding.
      if (isScrolledToBottom(container, LOAD_AHEAD_PX))
        loadNewer(isReaderScrolling);
      if (isHoldingRef.current) {
        // Rows landing above leave the held row in place, so we fill the placeholders in view.
        if (isTopSkeletonInView(container)) loadOlder(isReaderScrolling);
        return;
      }
      if (
        container.scrollTop < LOAD_AHEAD_PX &&
        (!isScrolledToBottom(container) ||
          container.scrollHeight <= container.clientHeight ||
          // A chat barely taller than the list shows its top placeholders at the bottom too, so we fill them.
          isTopSkeletonInView(container))
      )
        loadOlder(isReaderScrolling);
    };

    useEffect(() => {
      const container = messagesContainerRef.current;
      if (!container) return;
      let height = container.clientHeight;
      const onScroll = (event: Event) => {
        const hasShrunk = container.clientHeight < height;
        height = container.clientHeight;
        // A scroll event can land after the list shrank and before its resize
        // observer pins it to the bottom again, so we leave that event to the
        // observer, which looks for an edge in view once it has moved.
        if (hasShrunk && event.type === "scroll") return;
        loadNearEdgesRef.current(true);
      };
      container.addEventListener("scroll", onScroll, { passive: true });
      // A chat shorter than the list cannot scroll, so the wheel stands in.
      container.addEventListener("wheel", onScroll, { passive: true });
      return () => {
        container.removeEventListener("scroll", onScroll);
        container.removeEventListener("wheel", onScroll);
      };
    }, []);

    // A page can land with the edge still in view, which fires no scroll event.
    // biome-ignore lint/correctness/useExhaustiveDependencies: each listed change can leave an edge in view
    useEffect(() => {
      loadNearEdgesRef.current();
    }, [
      displayedMessages,
      isLoadingHistory,
      hasMoreMessages,
      isFetchingMore,
      isLoadingNewer,
      isActive,
      isHoldingJump,
      isPrivateChatReady,
    ]);

    // Auto-scroll on new messages — skip when this channel is hidden (display:none).
    // biome-ignore lint/correctness/useExhaustiveDependencies: only scroll when messages change, not when isActive changes
    useEffect(() => {
      if (!isActive || isDetachedRef.current || isHoldingRef.current) return;
      const isNarrowView = window.matchMedia(NARROW_VIEW_QUERY).matches;
      const isChatVisible =
        !isNarrowView || mobileViewActiveColumn === "chatView";
      if (wasAtBottomRef.current && isChatVisible) followNewMessages();
    }, [displayedMessages, mobileViewActiveColumn, isActive]);

    // A mention scrolled into view of a visible window no longer needs the
    // jump bar to find it.
    const mentionLog = useStore((state) => state.mentionLog);
    // biome-ignore lint/correctness/useExhaustiveDependencies: channelMessages is read fresh on every pass
    useEffect(() => {
      const container = messagesContainerRef.current;
      if (!container || !isActive || !channelId) return;
      let frame = 0;
      const check = () => {
        frame = 0;
        if (document.visibilityState !== "visible") return;
        const pending = unseenMentions(
          useStore.getState().mentionLog,
          channelKey,
        );
        const box = container.getBoundingClientRect();
        if (pending.length === 0 || box.height === 0) return;
        const elements = new Map<string, HTMLElement>();
        for (const el of container.querySelectorAll<HTMLElement>(
          "[data-message-id]",
        )) {
          if (el.dataset.messageId) elements.set(el.dataset.messageId, el);
        }
        const seen = new Set<string>();
        for (const mention of pending) {
          const message = channelMessages.find(
            (m) =>
              m.id === mention.messageId ||
              (!!mention.msgid && m.msgid === mention.msgid),
          );
          const rect =
            message && elements.get(message.id)?.getBoundingClientRect();
          if (rect && rect.bottom > box.top && rect.top < box.bottom) {
            seen.add(mention.messageId);
          }
        }
        if (seen.size === 0) return;
        useStore.setState((state) => ({
          mentionLog: markMentionsSeen(state.mentionLog, (m) =>
            seen.has(m.messageId),
          ),
        }));
      };
      const schedule = () => {
        if (!frame) frame = requestAnimationFrame(check);
      };
      schedule();
      container.addEventListener("scroll", schedule, { passive: true });
      document.addEventListener("visibilitychange", schedule);
      return () => {
        if (frame) cancelAnimationFrame(frame);
        container.removeEventListener("scroll", schedule);
        document.removeEventListener("visibilitychange", schedule);
      };
    }, [isActive, channelId, channelKey, displayedMessages, mentionLog]);

    const renderRow = (message: MessageType) => {
      const originalIndex = channelMessages.findIndex(
        (m) => m.id === message.id,
      );
      const previousMessage = channelMessages[originalIndex - 1];
      const showHeader = shouldShowMessageHeader(previousMessage, message);
      return (
        <Fragment key={message.id}>
          {message.id === firstUnreadId && (
            // We draw the line with no height of its own, so the messages stay put when it comes and goes.
            // A row with a header has a 16px gap above it, and the line sits in the middle of it.
            // Above the first row there is nothing to overlap, so there it takes its own height.
            <div
              data-unread-line
              className={`relative z-[5] pointer-events-none ${originalIndex === 0 ? "h-5" : "h-0"}`}
            >
              <div
                className={`absolute inset-x-4 -translate-y-1/2 flex items-center gap-2 text-xs font-semibold text-discord-red ${originalIndex === 0 ? "top-1/2" : showHeader ? "top-2" : "top-0"}`}
              >
                <span className="hairline flex-1 bg-discord-red/70" />
                <span className="px-1.5 h-4 leading-4 text-[10px] rounded-sm bg-discord-red text-white">
                  <Trans>New</Trans>
                </span>
              </div>
            </div>
          )}
          <MessageItem
            message={message}
            showDate={
              originalIndex === 0 ||
              new Date(message.timestamp).toDateString() !==
                new Date(
                  channelMessages[originalIndex - 1]?.timestamp,
                ).toDateString()
            }
            showHeader={showHeader}
            setReplyTo={onReply}
            isHighlighted={message.id === highlightedMessageId}
            isSearchHit={message.id === searchHitMessageId}
            onUsernameContextMenu={onUsernameContextMenu}
            onIrcLinkClick={onIrcLinkClick}
            onReactClick={onReactClick}
            joinChannel={joinChannel}
            onReactionUnreact={onReactionUnreact}
            onOpenReactionModal={onOpenReactionModal}
            onDirectReaction={onDirectReaction}
            serverId={serverId}
            channelId={channelId || undefined}
            privateChatId={privateChatId || undefined}
            onRedactMessage={onRedactMessage}
            onOpenProfile={onOpenProfile}
          />
        </Fragment>
      );
    };

    return (
      <>
        {channelId && isActive && <MentionJumpBar channelKey={channelKey} />}
        <div
          ref={messagesContainerRef}
          data-opening={opening.step}
          className="obby-chat-area flex-grow overflow-y-auto overflow-x-hidden flex flex-col bg-discord-dark-200 text-discord-text-normal relative"
          // Disable CSS scroll anchoring — it compounds with our useLayoutEffect delta correction causing double-jumps in browser.
          style={{ overflowAnchor: "none" }}
          onCopy={(e) => {
            const root = messagesContainerRef.current;
            if (!root) return;
            const markdown = buildMarkdownFromSelection(
              window.getSelection(),
              root,
            );
            if (markdown !== null) {
              e.preventDefault();
              e.clipboardData.setData("text/plain", markdown);
            }
          }}
        >
          {isPositioningOnUnread && (
            <div className="sticky top-0 z-20 h-0">
              <div className="h-screen flex flex-col bg-discord-dark-200">
                <MessageSkeletons isFilling />
              </div>
            </div>
          )}
          {isLoadingHistory &&
          !isFetchingMore &&
          channelMessages.length === 0 ? (
            <MessageSkeletons isFilling />
          ) : (
            <div ref={messagesInnerRef} className="flex-grow flex flex-col">
              {hasMoreMessages && (
                <MessageSkeletons isFilling isIdle={isOlderPageRefused} />
              )}
              {eventGroups.map((group) => {
                if (group.type === "eventFlood") {
                  const isExpanded = isFloodExpanded(group);
                  // An expanded flood is keyed by the row that keeps it expanded,
                  // which stays in it as the flood grows at either end, so an
                  // older page leaves its button, focus and hold in place.
                  const anchorId = isExpanded
                    ? group.messages.find((m) => expandedFloodIds.has(m.id))?.id
                    : undefined;
                  return (
                    <Fragment key={`flood-${anchorId ?? group.floodId}`}>
                      <EventFloodRow
                        group={group}
                        isExpanded={isExpanded}
                        onToggle={(row) => toggleFlood(group, row)}
                      />
                      {isExpanded && group.messages.map(renderRow)}
                    </Fragment>
                  );
                }
                if (group.type === "eventGroup") {
                  const firstId = group.messages[0]?.id || "";
                  const lastId =
                    group.messages[group.messages.length - 1]?.id || "";
                  const groupKey = `group-${firstId}-${lastId}`;
                  return (
                    <CollapsedEventMessage
                      key={groupKey}
                      eventGroup={group}
                      users={channel?.users || []}
                      onUsernameContextMenu={onUsernameContextMenu}
                    />
                  );
                }
                return renderRow(group.messages[0]);
              })}
              {isDetached && <MessageSkeletons />}
            </div>
          )}
          <div ref={messagesEndRef} className="h-px" />
        </div>
        <ScrollToBottomButton
          isVisible={isScrolledUp || isDetached}
          onClick={() => {
            releaseJump();
            markerPageRequestRef.current = null;
            setOpening((o) =>
              o.step === "placing" || o.step === "loading"
                ? { ...o, step: "open" }
                : o,
            );
            if (isDetached && historyTarget)
              showPresent(useStore, serverId, historyTarget);
            else scrollToBottom();
          }}
        />
      </>
    );
  },
);

ChannelMessageList.displayName = "ChannelMessageList";

// Wrap with memo so hidden keep-alive channels skip re-renders when their props
// haven't changed (e.g. when messageText changes in the input — the only thing
// that changes on typing is local state inside ChatArea, not the props we pass here).
export const MemoChannelMessageList = memo(ChannelMessageList);
