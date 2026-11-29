import { beforeEach, describe, expect, it } from "vitest";
import useStore from "../../src/store";

const item = {
  url: "https://files.example/song.mp3",
  type: "audio" as const,
  thumbnailUrl: "https://files.example/cover.jpg",
  isPlaying: false,
  isInlineVisible: false,
  currentTime: 42,
  msgid: "msg-1",
  serverId: "s1",
  channelId: "c1",
};

describe("resumeActiveMedia", () => {
  beforeEach(() => {
    useStore.setState((state) => ({
      ui: { ...state.ui, activeMedia: { ...item } },
    }));
  });

  it("plays the paused item again and keeps its source message", () => {
    useStore.getState().resumeActiveMedia();
    expect(useStore.getState().ui.activeMedia).toEqual({
      ...item,
      isPlaying: true,
    });
  });

  it("does nothing when no item is active", () => {
    useStore.setState((state) => ({ ui: { ...state.ui, activeMedia: null } }));
    useStore.getState().resumeActiveMedia();
    expect(useStore.getState().ui.activeMedia).toBeNull();
  });
});
