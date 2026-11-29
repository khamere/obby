import { fireEvent, render, waitFor, within } from "@testing-library/react";
import pdfWorkerUrl from "pdfjs-dist/build/pdf.worker.min.mjs?url";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { MediaPreview } from "../../src/components/message/MediaPreview";
import type { MediaEntry } from "../../src/lib/mediaUtils";
import { setVideoPosition } from "../../src/lib/videoPositionCache";

type ActiveMedia = {
  url: string;
  type: string;
  isPlaying: boolean;
  isInlineVisible: boolean;
} | null;

const mockState = {
  ui: {
    activeMedia: null as ActiveMedia,
    openedMedia: null as { url: string } | null,
  },
  openMedia: vi.fn(),
  playMedia: vi.fn(),
  pauseActiveMedia: vi.fn(),
  stopActiveMedia: vi.fn(),
  setMediaInlineVisible: vi.fn(),
  setActiveMediaThumbnail: vi.fn(),
};

vi.mock("../../src/store", () => ({
  default: Object.assign(
    vi.fn((selector: (state: unknown) => unknown) =>
      typeof selector === "function" ? selector(mockState) : null,
    ),
    { getState: () => mockState },
  ),
}));

vi.mock("../../src/lib/ircClient", () => ({
  default: { getCurrentUser: vi.fn(() => null) },
}));

vi.mock("react-pdf", () => ({
  Document: ({ children }: { children: React.ReactNode }) => (
    <div data-testid="pdf-document">{children}</div>
  ),
  Page: () => <div data-testid="pdf-page" />,
  pdfjs: { GlobalWorkerOptions: { workerSrc: "" } },
}));

vi.mock("react-player", () => ({
  default: ({
    src,
    playing,
    config,
  }: {
    src: string;
    playing?: boolean;
    config?: { youtube?: { start?: number } };
  }) => (
    <div
      data-testid="react-player"
      data-src={src}
      data-playing={String(playing)}
      data-start={String(config?.youtube?.start)}
    />
  ),
}));

vi.mock("exifr", () => ({ default: { parse: vi.fn(() => null) } }));

const EMBED_URL = "https://www.youtube.com/watch?v=dQw4w9WgXcQ";

describe("MediaPreview", () => {
  beforeEach(() => {
    mockState.ui.activeMedia = null;
    mockState.ui.openedMedia = null;
  });

  const makeEntry = (
    type: MediaEntry["type"],
    url = "https://example.com/media",
  ): MediaEntry => ({
    url,
    type,
  });

  test("renders img for image entry", () => {
    const { container } = render(
      <MediaPreview
        entry={makeEntry("image", "https://example.com/photo.jpg")}
      />,
    );
    const img = container.querySelector("img");
    expect(img).toBeTruthy();
  });

  // A lazy image that is not rendered never loads, so `onLoad` never arrives
  // and the image stays invisible forever. It must be hidden with opacity
  // while it loads, never with `display: none`.
  test("a loading image is lazy but still rendered", () => {
    const { container } = render(
      <MediaPreview
        entry={makeEntry("image", "https://example.com/photo.jpg")}
      />,
    );
    const img = container.querySelector("img");
    expect(img?.getAttribute("loading")).toBe("lazy");
    expect(img?.className).not.toContain("hidden");
    expect(img?.className).toContain("opacity-0");
  });

  test("renders video for video entry", () => {
    const { container } = render(
      <MediaPreview
        entry={makeEntry("video", "https://example.com/video.mp4")}
      />,
    );
    const video = container.querySelector("video");
    expect(video).toBeTruthy();
    expect(video?.src).toContain("video.mp4");
  });

  test("video uses preload=metadata", () => {
    const { container } = render(
      <MediaPreview
        entry={makeEntry("video", "https://example.com/video.mp4")}
      />,
    );
    const video = container.querySelector("video");
    expect(video?.getAttribute("preload")).toBe("metadata");
  });

  test("a video file with no picture plays as audio", async () => {
    const { container } = render(
      <MediaPreview
        entry={makeEntry("video", "https://example.com/voice-message.webm")}
      />,
    );
    const video = container.querySelector("video");
    expect(video).toBeTruthy();
    fireEvent(video as HTMLVideoElement, new Event("loadedmetadata"));

    await waitFor(() => expect(container.querySelector("video")).toBeNull());
  });

  test("a video that fails to load reveals bidi controls in its file name", async () => {
    const { container, findByText } = render(
      <MediaPreview
        entry={makeEntry(
          "video",
          "https://example.com/files/\u{202e}4pm.exe?x=1",
        )}
      />,
    );
    fireEvent(
      container.querySelector("video") as HTMLVideoElement,
      new Event("error"),
    );

    expect(await findByText("%E2%80%AE4pm.exe")).toBeTruthy();
  });

  // The worker comes from the installed pdfjs-dist so it always matches the library that loads it.
  test("an inline PDF preview loads the pdf.js worker bundled with pdfjs-dist", async () => {
    const { findByTestId } = render(
      <MediaPreview entry={makeEntry("pdf", "https://example.com/doc.pdf")} />,
    );
    await findByTestId("pdf-document");
    const { pdfjs } = await import("react-pdf");
    expect(pdfjs.GlobalWorkerOptions.workerSrc).toBe(pdfWorkerUrl);
  });

  test("audio entry renders play button, not audio element", () => {
    const { container, getByLabelText } = render(
      <MediaPreview
        entry={makeEntry("audio", "https://example.com/audio.mp3")}
      />,
    );
    // No audio element — dispatch-only control
    expect(container.querySelector("audio")).toBeNull();
    // Play button should be present
    expect(getByLabelText("Play")).toBeTruthy();
  });

  test("a non-filehost image that fails to load reports onRenderFailed and renders nothing", async () => {
    const onRenderFailed = vi.fn();
    const url = "https://example.com/photo.jpg";
    const { container } = render(
      <MediaPreview
        entry={makeEntry("image", url)}
        onRenderFailed={onRenderFailed}
      />,
    );
    const img = container.querySelector("img");
    expect(img).toBeTruthy();
    // biome-ignore lint/style/noNonNullAssertion: asserted truthy above
    fireEvent.error(img!);

    await waitFor(() => expect(onRenderFailed).toHaveBeenCalledWith(url));
    expect(container.querySelector("img")).toBeNull();
  });

  test("a working image never reports onRenderFailed", () => {
    const onRenderFailed = vi.fn();
    render(
      <MediaPreview
        entry={makeEntry("image", "https://example.com/photo.jpg")}
        onRenderFailed={onRenderFailed}
      />,
    );
    expect(onRenderFailed).not.toHaveBeenCalled();
  });
});

describe("EmbedPreview — Now Playing Bar stop behaviour", () => {
  beforeEach(() => {
    mockState.ui.activeMedia = null;
    mockState.ui.openedMedia = null;
  });

  const embedEntry = (): MediaEntry => ({ url: EMBED_URL, type: "embed" });

  // A provider iframe is the most expensive thing a message can mount, so an
  // idle embed must stay a thumbnail until someone asks for playback.
  test("no player until the embed is activated", () => {
    const { queryByTestId, getByLabelText } = render(
      <MediaPreview entry={embedEntry()} />,
    );
    expect(queryByTestId("react-player")).toBeNull();
    expect(getByLabelText("Play")).toBeTruthy();
  });

  test("pressing the thumbnail starts playback", async () => {
    mockState.playMedia.mockClear();
    const { findByTestId, getByLabelText } = render(
      <MediaPreview entry={embedEntry()} />,
    );
    fireEvent.click(getByLabelText("Play"));
    await findByTestId("react-player");
    expect(mockState.playMedia).toHaveBeenCalledWith(
      EMBED_URL,
      "embed",
      expect.anything(),
      undefined,
      undefined,
      undefined,
    );
  });

  // ReactPlayer is lazy-loaded; findByTestId waits for Suspense to resolve.
  test("playing=undefined when no active media — iframe is uncontrolled", async () => {
    const { findByTestId, getByLabelText } = render(
      <MediaPreview entry={embedEntry()} />,
    );
    fireEvent.click(getByLabelText("Play"));
    const player = await findByTestId("react-player");
    // undefined = don't interfere; user can click play inside YouTube natively.
    // Passing false would force-pause the iframe and break playback initiation.
    expect(player.dataset.playing).toBe("undefined");
  });

  test("playing=true when this embed is active and playing", async () => {
    mockState.ui.activeMedia = {
      url: EMBED_URL,
      type: "embed",
      isPlaying: true,
      isInlineVisible: true,
    };
    const { findByTestId } = render(<MediaPreview entry={embedEntry()} />);
    const player = await findByTestId("react-player");
    expect(player.dataset.playing).toBe("true");
  });

  test("playing=false when active but paused", async () => {
    mockState.ui.activeMedia = {
      url: EMBED_URL,
      type: "embed",
      isPlaying: false,
      isInlineVisible: true,
    };
    const { findByTestId } = render(<MediaPreview entry={embedEntry()} />);
    const player = await findByTestId("react-player");
    expect(player.dataset.playing).toBe("false");
  });

  test("playing=false when media viewer modal is open", async () => {
    mockState.ui.activeMedia = {
      url: EMBED_URL,
      type: "embed",
      isPlaying: true,
      isInlineVisible: true,
    };
    mockState.ui.openedMedia = { url: EMBED_URL };
    const { findByTestId } = render(<MediaPreview entry={embedEntry()} />);
    const player = await findByTestId("react-player");
    expect(player.dataset.playing).toBe("false");
  });

  test("ReactPlayer remounts when stopped — embed resets to beginning", async () => {
    mockState.ui.activeMedia = {
      url: EMBED_URL,
      type: "embed",
      isPlaying: true,
      isInlineVisible: true,
    };
    const { findByTestId, rerender } = render(
      <MediaPreview entry={embedEntry()} />,
    );
    const nodeBeforeStop = await findByTestId("react-player");

    // Simulate user clicking Stop in the Now Playing Bar
    mockState.ui.activeMedia = null;
    rerender(<MediaPreview entry={embedEntry()} />);

    // A new DOM node means ReactPlayer was remounted (playerKey incremented).
    // Without the remount, the embed stays paused mid-video instead of resetting.
    const nodeAfterStop = await findByTestId("react-player");
    expect(nodeAfterStop).not.toBe(nodeBeforeStop);
  });

  test("playing=undefined after stop — remounted iframe is uncontrolled again", async () => {
    mockState.ui.activeMedia = {
      url: EMBED_URL,
      type: "embed",
      isPlaying: true,
      isInlineVisible: true,
    };
    const { findByTestId, rerender } = render(
      <MediaPreview entry={embedEntry()} />,
    );
    await findByTestId("react-player");

    mockState.ui.activeMedia = null;
    rerender(<MediaPreview entry={embedEntry()} />);

    const player = await findByTestId("react-player");
    expect(player.dataset.playing).toBe("undefined");
  });

  // YouTube starts playing whenever it seeks an unstarted video, so a stopped
  // embed that resumed mid-video would take playback back from the new one.
  test("an embed another one takes over from restarts at the beginning", async () => {
    mockState.ui.activeMedia = {
      url: EMBED_URL,
      type: "embed",
      isPlaying: true,
      isInlineVisible: true,
    };
    setVideoPosition(EMBED_URL, 16);
    const { findByTestId, rerender } = render(
      <MediaPreview entry={embedEntry()} />,
    );
    const playing = await findByTestId("react-player");
    expect(playing.dataset.start).toBe("16");

    mockState.ui.activeMedia = {
      url: "https://www.youtube.com/watch?v=wmin5WkOuPw",
      type: "embed",
      isPlaying: true,
      isInlineVisible: true,
    };
    rerender(<MediaPreview entry={embedEntry()} />);

    await waitFor(async () =>
      expect(await findByTestId("react-player")).not.toBe(playing),
    );
    expect((await findByTestId("react-player")).dataset.start).toBe("0");
  });
});

describe("ImagePreview — Tenor lookup is tied to the link's own host", () => {
  const tenorCalls = (fetchMock: ReturnType<typeof vi.fn>) =>
    fetchMock.mock.calls
      .map(([input]) => String(input))
      .filter((u) => u.includes("tenor.googleapis.com"));

  function renderImage(url: string) {
    const fetchMock = vi.fn(async () => ({
      ok: true,
      json: async () => ({ results: [] }),
    }));
    vi.stubGlobal("fetch", fetchMock);
    vi.stubEnv("VITE_TENOR_API_KEY", "test-key");
    render(<MediaPreview entry={{ url, type: "image" }} />);
    return fetchMock;
  }

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  test.each([
    "https://img.example/a.png?tenor.com/view/x-gif-123",
    "https://img.example/tenor.com/view/x-gif-123",
    "https://nottenor.com/view/x-gif-123",
    "https://tenor.com.img.example/view/x-gif-123",
  ])("%s makes no lookup", async (url) => {
    const fetchMock = renderImage(url);
    await waitFor(() =>
      expect(document.querySelector(`img[src="${url}"]`)).toBeTruthy(),
    );
    expect(tenorCalls(fetchMock)).toEqual([]);
  });

  test.each([
    "https://tenor.com/view/x-gif-123",
    "https://www.tenor.com/view/x-gif-123",
  ])("%s is looked up by its id", async (url) => {
    const fetchMock = renderImage(url);
    await waitFor(() =>
      expect(tenorCalls(fetchMock)).toEqual([
        "https://tenor.googleapis.com/v2/posts?ids=123&key=test-key",
      ]),
    );
  });
});

describe("FilehostImageBanner — uploader metadata", () => {
  let fileCounter = 0;

  async function renderFilehostImage(comment: string) {
    const exifr = (await import("exifr")).default;
    vi.mocked(exifr.parse).mockResolvedValueOnce({ Comment: comment });
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => ({ ok: true, blob: async () => new Blob(["x"]) })),
    );
    const ircClient = (await import("../../src/lib/ircClient")).default;
    vi.mocked(ircClient.getCurrentUser).mockReturnValue({
      account: "alice",
    } as ReturnType<typeof ircClient.getCurrentUser>);
    const view = render(
      <MediaPreview
        entry={{
          url: `https://files.example.com/u/meta${++fileCounter}.jpg`,
          type: "image",
        }}
        isFilehostImage
        serverId="srv"
      />,
    );
    await waitFor(() => expect(exifr.parse).toHaveBeenCalled());
    const img = view.container.querySelector("img");
    if (!img) throw new Error("no image");
    fireEvent.load(img);
    return view;
  }

  afterEach(async () => {
    vi.unstubAllGlobals();
    const ircClient = (await import("../../src/lib/ircClient")).default;
    vi.mocked(ircClient.getCurrentUser).mockReturnValue(null);
  });

  test("an author with no account part shows the nick, unverified", async () => {
    const { findByText, container } = await renderFilehostImage(
      JSON.stringify({ author: "bob" }),
    );
    expect(await findByText("bob")).toBeTruthy();
    expect(container.querySelector("svg.text-green-400")).toBeNull();
  });

  test("an author whose account matches ours is verified", async () => {
    const { findByText, container } = await renderFilehostImage(
      JSON.stringify({ author: "alice:Alice" }),
    );
    expect(await findByText("alice")).toBeTruthy();
    expect(container.querySelector("svg.text-green-400")).toBeTruthy();
  });

  test.each([42, { nick: "bob" }, ["bob:bob"], null])(
    "an author of %j shows the image with no banner",
    async (author) => {
      const { container } = await renderFilehostImage(
        JSON.stringify({ author }),
      );
      await waitFor(() =>
        expect(container.querySelector("img")?.className).toContain(
          "opacity-100",
        ),
      );
      expect(container.querySelector(".bg-black")).toBeNull();
    },
  );
});

describe("SoundCloudEmbed — widget events reach only their own tile", () => {
  const PLAYING = "https://soundcloud.com/artist/playing-track";
  const IDLE = "https://soundcloud.com/artist/idle-track";

  beforeEach(() => {
    mockState.playMedia.mockClear();
    mockState.pauseActiveMedia.mockClear();
  });

  function widgetEvent(source: Window | null, method: string) {
    window.dispatchEvent(
      new MessageEvent("message", {
        origin: "https://w.soundcloud.com",
        source,
        data: JSON.stringify({ method }),
      }),
    );
  }

  test("an idle tile ignores the playing widget's play and pause", async () => {
    const { container } = render(
      <>
        <MediaPreview entry={{ url: PLAYING, type: "embed" }} />
        <MediaPreview entry={{ url: IDLE, type: "embed" }} />
      </>,
    );
    const [first] = container.querySelectorAll("button");
    fireEvent.click(first);
    const iframe = await waitFor(() => {
      const el = container.querySelector("iframe");
      if (!el) throw new Error("no widget yet");
      return el;
    });

    widgetEvent(iframe.contentWindow, "play");
    expect(mockState.playMedia).toHaveBeenCalledTimes(1);
    expect(mockState.playMedia.mock.calls[0][0]).toBe(PLAYING);

    widgetEvent(iframe.contentWindow, "pause");
    expect(mockState.pauseActiveMedia).toHaveBeenCalledTimes(1);
  });
});

describe("ImagePreview — file host metadata is read once per image", () => {
  let fileCounter = 0;
  const nextUrl = () => `https://files.example.com/u/once${++fileCounter}.jpg`;

  function stubFetch(impl?: (input: unknown, init?: RequestInit) => unknown) {
    const fetchMock = vi.fn(
      impl ?? (async () => ({ ok: true, blob: async () => new Blob(["x"]) })),
    );
    vi.stubGlobal("fetch", fetchMock);
    return fetchMock;
  }

  const renderImage = (url: string) =>
    render(
      <MediaPreview
        entry={{ url, type: "image" }}
        isFilehostImage
        serverId="srv"
      />,
    );

  afterEach(async () => {
    vi.unstubAllGlobals();
    const exifr = (await import("exifr")).default;
    vi.mocked(exifr.parse).mockReset();
  });

  test("showing the image again reuses what its metadata said", async () => {
    const exifr = (await import("exifr")).default;
    vi.mocked(exifr.parse).mockResolvedValue({
      Comment: JSON.stringify({ author: "bob:bob" }),
    });
    const fetchMock = stubFetch();
    const url = nextUrl();

    const first = renderImage(url);
    await waitFor(() => expect(exifr.parse).toHaveBeenCalled());
    first.unmount();

    const second = renderImage(url);
    const img = second.container.querySelector("img");
    if (!img) throw new Error("no image");
    fireEvent.load(img);
    expect(await second.findByText("bob")).toBeTruthy();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  test("leaving before the download ends cancels it", async () => {
    const fetchMock = stubFetch(() => new Promise(() => {}));
    const view = renderImage(nextUrl());
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    const init = fetchMock.mock.calls[0][1] as RequestInit | undefined;
    expect(init?.signal?.aborted).toBe(false);
    view.unmount();
    expect(init?.signal?.aborted).toBe(true);
  });

  test("a download that failed is tried again next time", async () => {
    const fetchMock = stubFetch(async () => {
      throw new TypeError("Failed to fetch");
    });
    const url = nextUrl();
    const first = renderImage(url);
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    first.unmount();
    renderImage(url);
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
  });

  test("the same image shown twice at once is downloaded once", async () => {
    const exifr = (await import("exifr")).default;
    vi.mocked(exifr.parse).mockResolvedValue({
      Comment: JSON.stringify({ author: "bob:bob" }),
    });
    let finish: () => void = () => {};
    const fetchMock = stubFetch(
      () =>
        new Promise((resolve) => {
          finish = () =>
            resolve({ ok: true, blob: async () => new Blob(["x"]) });
        }),
    );
    const url = nextUrl();
    const first = renderImage(url);
    const second = renderImage(url);
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    finish();
    for (const view of [first, second]) {
      const img = view.container.querySelector("img");
      if (!img) throw new Error("no image");
      fireEvent.load(img);
      expect(await within(view.container).findByText("bob")).toBeTruthy();
    }
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  test("a shared download is cancelled only when its last preview leaves", async () => {
    const fetchMock = stubFetch(() => new Promise(() => {}));
    const url = nextUrl();
    const first = renderImage(url);
    const second = renderImage(url);
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    const init = fetchMock.mock.calls[0][1] as RequestInit | undefined;
    first.unmount();
    expect(init?.signal?.aborted).toBe(false);
    second.unmount();
    expect(init?.signal?.aborted).toBe(true);
  });
});
