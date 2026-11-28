import { useEffect } from "react";
import { createDesktopTray, showUnreadState } from "../lib/desktopTray";
import { subscribeMutes } from "../lib/mutes";
import { isTauriDesktop } from "../lib/platformUtils";
import { unreadLevel, unreadTotals } from "../lib/unreadMentions";
import useStore, { type AppState } from "../store";

export function useDesktopTray(): void {
  useEffect(() => {
    if (!isTauriDesktop()) return;
    let shownKey = "";
    const update = (state: AppState) => {
      const { unread, mentions } = unreadTotals(state.servers);
      const level = unreadLevel(unread, mentions);
      const key = `${level}:${mentions}`;
      if (key === shownKey) return;
      shownKey = key;
      void showUnreadState(level, mentions);
    };
    void createDesktopTray().then(() => update(useStore.getState()));
    const unsubscribe = useStore.subscribe(update);
    const unsubscribeMutes = subscribeMutes(() => update(useStore.getState()));
    return () => {
      unsubscribe();
      unsubscribeMutes();
    };
  }, []);
}
