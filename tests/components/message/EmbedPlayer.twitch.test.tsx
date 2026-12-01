import { act, render, waitFor } from "@testing-library/react";
import { StrictMode, Suspense } from "react";
import { afterEach, describe, expect, test, vi } from "vitest";
import { MediaErrorBoundary } from "../../../src/components/MediaErrorBoundary";
import { EmbedPlayer } from "../../../src/components/message/EmbedPlayer";

// These run the real react-player and twitch-video-element, so they cover
// the player's own timing rather than a mock of it.

const twitchFrame = (container: HTMLElement) =>
  container
    .querySelector("twitch-video")
    ?.shadowRoot?.querySelector("iframe") as HTMLIFrameElement | null;

const mount = (url: string, playing?: boolean) => {
  const onError = vi.fn();
  const view = render(
    <Suspense fallback={null}>
      <MediaErrorBoundary onError={onError}>
        <EmbedPlayer url={url} playing={playing} />
      </MediaErrorBoundary>
    </Suspense>,
  );
  return { ...view, onError };
};

describe("EmbedPlayer with a Twitch link", () => {
  afterEach(() => vi.restoreAllMocks());

  test("a second player mounted to play does not fail before its frame exists", async () => {
    const first = mount("https://www.twitch.tv/lofigirl", true);
    await waitFor(() => expect(twitchFrame(first.container)).not.toBeNull());
    first.unmount();

    const second = mount("https://www.twitch.tv/videos/895643425", true);
    await waitFor(() => expect(twitchFrame(second.container)).not.toBeNull());
    expect(first.onError).not.toHaveBeenCalled();
    expect(second.onError).not.toHaveBeenCalled();
    second.unmount();
  });

  test("play waits for the player to report ready, then reaches it", async () => {
    const view = mount("https://www.twitch.tv/lofigirl", true);
    await waitFor(() => expect(twitchFrame(view.container)).not.toBeNull());
    const element = view.container.querySelector(
      "twitch-video",
    ) as HTMLVideoElement;
    const play = vi.spyOn(element, "play");
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 20));
    });
    expect(play).not.toHaveBeenCalled();

    // The element reports ready this way once Twitch's player says so.
    await act(async () => {
      element.dispatchEvent(new Event("loadedmetadata"));
    });
    await waitFor(() => expect(play).toHaveBeenCalled());
    expect(view.onError).not.toHaveBeenCalled();
    view.unmount();
  });

  test("the player gets the link it recognises", async () => {
    const view = mount("https://m.twitch.tv/videos/895643425?t=1h2m3s");
    await waitFor(() => expect(twitchFrame(view.container)).not.toBeNull());
    const src = new URL(twitchFrame(view.container)?.src ?? "");
    expect(src.origin).toBe("https://player.twitch.tv");
    expect(src.searchParams.get("video")).toBe("v895643425");
    expect(src.searchParams.get("parent")).toBe(window.location.hostname);
    view.unmount();
  });

  test("a player mounted to play starts itself", async () => {
    const view = mount("https://www.twitch.tv/lofigirl", true);
    await waitFor(() => expect(twitchFrame(view.container)).not.toBeNull());
    const src = new URL(twitchFrame(view.container)?.src ?? "");
    // Twitch starts on its own unless the frame says autoplay=false.
    expect(src.searchParams.has("autoplay")).toBe(false);
    view.unmount();
  });

  test("a player in StrictMode keeps its source through the extra effect run", async () => {
    const view = render(
      <StrictMode>
        <Suspense fallback={null}>
          <EmbedPlayer url="https://www.twitch.tv/lofigirl" />
        </Suspense>
      </StrictMode>,
    );
    await waitFor(() => expect(twitchFrame(view.container)).not.toBeNull());
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 20));
    });
    expect(
      view.container.querySelector("twitch-video")?.getAttribute("src"),
    ).toBe("https://www.twitch.tv/lofigirl");
    expect(twitchFrame(view.container)).not.toBeNull();
    view.unmount();
  });

  test("a player left to the user's clicks gets the channel name and does not start itself", async () => {
    const view = mount("https://twitch.tv/LofiGirl/");
    await waitFor(() => expect(twitchFrame(view.container)).not.toBeNull());
    const src = new URL(twitchFrame(view.container)?.src ?? "");
    expect(src.searchParams.get("channel")).toBe("lofigirl");
    expect(src.searchParams.get("autoplay")).toBe("false");
    view.unmount();
  });

  test("an unmounted player stops listening on the window", async () => {
    const added = vi.spyOn(window, "addEventListener");
    const removed = vi.spyOn(window, "removeEventListener");
    const view = mount("https://www.twitch.tv/lofigirl");
    await waitFor(() => expect(twitchFrame(view.container)).not.toBeNull());
    const listener = added.mock.calls.find(([type]) => type === "message")?.[1];
    expect(listener).toBeDefined();
    view.unmount();
    await waitFor(() =>
      expect(removed).toHaveBeenCalledWith("message", listener),
    );
  });
});
