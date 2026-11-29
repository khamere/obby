/**
 * Hook for managing typing notifications
 * Consolidates typing notification logic and throttling
 */
import { useCallback, useRef } from "react";
import ircClient from "../lib/ircClient";

interface UseTypingNotificationOptions {
  serverId: string | null;
  enabled: boolean;
}

interface UseTypingNotificationReturn {
  notifyTyping: (target: string, text: string) => void;
  notifyTypingDone: (target: string) => void;
}

const ACTIVE_INTERVAL_MS = 3000;

/**
 * Manages typing notifications with throttling
 */
export function useTypingNotification({
  serverId,
  enabled,
}: UseTypingNotificationOptions): UseTypingNotificationReturn {
  // When we last told each chat that we type, for the chats not yet told we stopped.
  const activeSinceRef = useRef(new Map<string, number>());

  const notifyTypingDone = useCallback(
    (target: string) => {
      if (!enabled || !serverId || !target) return;
      if (!activeSinceRef.current.delete(`${serverId} ${target}`)) return;
      ircClient.sendTyping(serverId, target, false);
    },
    [serverId, enabled],
  );

  /**
   * Send typing notification based on text input
   */
  const notifyTyping = useCallback(
    (target: string, text: string) => {
      if (!enabled || !serverId || !target) return;

      // Commands reach no one in the chat, so text that becomes one ends our typing there.
      if (text.length === 0 || text[0] === "/") {
        notifyTypingDone(target);
        return;
      }

      const key = `${serverId} ${target}`;
      const now = Date.now();
      const since = activeSinceRef.current.get(key);
      if (since !== undefined && now - since < ACTIVE_INTERVAL_MS) return;
      activeSinceRef.current.set(key, now);
      ircClient.sendTyping(serverId, target, true);
    },
    [serverId, enabled, notifyTypingDone],
  );

  return {
    notifyTyping,
    notifyTypingDone,
  };
}
