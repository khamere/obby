import { afterEach, describe, expect, test } from "vitest";
import { canShowImageUrl } from "../../src/lib/imageUtils";
import { serverFilehosts } from "../../src/lib/ircUtils";
import {
  canEmbedTwitch,
  canShowAvatarUrl,
  canShowMedia,
  detectMediaType,
  extractMediaFromMessage,
  extractMediaFromText,
  getEmbedFallbackLabel,
  getEmbedPlayerUrl,
  getEmbedThumbnailUrl,
  isAllowedSiteOnly,
  isSoundCloudUrl,
  isSpotifyUrl,
  type MediaSettings,
  type MediaVisibilityLevel,
  mediaLevelToSettings,
  needsTrustedSources,
  TRUSTED_EMBED_DOMAINS,
  withoutAllowedSites,
} from "../../src/lib/mediaUtils";
import {
  resetUserFilehostForTests,
  setUserFilehost,
} from "../../src/lib/userFilehost";
import type { Message } from "../../src/types/index";

function makeMessage(content: string): Message {
  return {
    id: "test-id",
    content,
    userId: "user",
    channelId: "channel",
    serverId: "server",
    timestamp: new Date(),
    type: "message",
    reactions: [],
    replyMessage: null,
    mentioned: [],
  };
}

describe("detectMediaType", () => {
  test("returns 'video' for .mp4 URLs", () => {
    expect(detectMediaType("https://example.com/video.mp4")).toBe("video");
  });
  test("returns 'video' for .webm, .mov, .ogv", () => {
    expect(detectMediaType("https://example.com/video.webm")).toBe("video");
    expect(detectMediaType("https://example.com/video.mov")).toBe("video");
    expect(detectMediaType("https://example.com/video.ogv")).toBe("video");
  });
  test("returns 'audio' for .mp3, .ogg, .wav, .flac, .aac, .m4a", () => {
    expect(detectMediaType("https://example.com/audio.mp3")).toBe("audio");
    expect(detectMediaType("https://example.com/audio.ogg")).toBe("audio");
    expect(detectMediaType("https://example.com/audio.wav")).toBe("audio");
    expect(detectMediaType("https://example.com/audio.flac")).toBe("audio");
    expect(detectMediaType("https://example.com/audio.aac")).toBe("audio");
    expect(detectMediaType("https://example.com/audio.m4a")).toBe("audio");
  });
  test("returns 'pdf' for .pdf URLs", () => {
    expect(detectMediaType("https://example.com/doc.pdf")).toBe("pdf");
  });
  test("returns 'embed' for youtube.com watch URLs", () => {
    expect(detectMediaType("https://www.youtube.com/watch?v=abc")).toBe(
      "embed",
    );
    expect(detectMediaType("https://www.youtube.com/shorts/abc123")).toBe(
      "embed",
    );
    expect(detectMediaType("https://www.youtube.com/live/abc123")).toBe(
      "embed",
    );
  });
  test("returns null for youtube.com channel/user pages", () => {
    expect(
      detectMediaType("https://www.youtube.com/@programmingchaos8957"),
    ).toBeNull();
    expect(
      detectMediaType("https://www.youtube.com/channel/UCxxxxxx"),
    ).toBeNull();
    expect(detectMediaType("https://www.youtube.com/user/username")).toBeNull();
    expect(detectMediaType("https://www.youtube.com/c/channelname")).toBeNull();
    expect(detectMediaType("https://www.youtube.com/watch")).toBeNull();
  });
  test("returns 'embed' for youtu.be", () => {
    expect(detectMediaType("https://youtu.be/abc")).toBe("embed");
  });
  test("returns 'embed' for vimeo.com video URLs", () => {
    expect(detectMediaType("https://vimeo.com/123456")).toBe("embed");
  });
  test("returns null for vimeo.com non-video pages", () => {
    expect(detectMediaType("https://vimeo.com/channels/mychannel")).toBeNull();
    expect(detectMediaType("https://vimeo.com/groups/mygroup")).toBeNull();
  });
  test("returns 'embed' for soundcloud.com track URLs", () => {
    expect(detectMediaType("https://soundcloud.com/artist/track")).toBe(
      "embed",
    );
  });
  test("returns null for soundcloud.com artist pages", () => {
    expect(detectMediaType("https://soundcloud.com/artist")).toBeNull();
  });
  test("returns 'image' for imgur.com image URLs", () => {
    expect(detectMediaType("https://imgur.com/abc.jpg")).toBe("image");
  });
  test("returns 'image' for tenor.com URLs", () => {
    expect(detectMediaType("https://media.tenor.com/abc.gif")).toBe("image");
  });
  test("returns 'image' for standard image extensions", () => {
    expect(detectMediaType("https://example.com/photo.jpg")).toBe("image");
    expect(detectMediaType("https://example.com/photo.png")).toBe("image");
    expect(detectMediaType("https://example.com/photo.webp")).toBe("image");
  });
  test("returns null for unrecognised URLs", () => {
    expect(detectMediaType("https://example.com/page")).toBeNull();
    expect(detectMediaType("not-a-url")).toBeNull();
  });
  test("strips query string before extension check", () => {
    expect(detectMediaType("https://example.com/video.mp4?t=10")).toBe("video");
  });
  test("returns 'map' for an OpenStreetMap location link", () => {
    expect(
      detectMediaType(
        "https://www.openstreetmap.org/?mlat=51.5&mlon=-0.12#map=14/51.5/-0.12",
      ),
    ).toBe("map");
  });
  test("returns null for an openstreetmap.org link with no position", () => {
    expect(detectMediaType("https://www.openstreetmap.org/about")).toBeNull();
  });
});

describe("extractMediaFromMessage", () => {
  // Extension-based URLs now return type:null — they are HEAD-probed at render
  // time so the server's Content-Type takes precedence over the URL hint.
  // Only trusted-domain URLs (YouTube, Tenor, etc.) get a pre-set type.

  test("extension-based image URL gets type:null (HEAD-probed)", () => {
    const entries = extractMediaFromMessage(
      makeMessage("https://example.com/photo.jpg"),
    );
    expect(entries).toHaveLength(1);
    expect(entries[0]).toEqual({
      url: "https://example.com/photo.jpg",
      type: null,
    });
  });
  test("extension-based video URL gets type:null (HEAD-probed)", () => {
    const entries = extractMediaFromMessage(
      makeMessage("https://example.com/clip.mp4"),
    );
    expect(entries).toHaveLength(1);
    expect(entries[0].type).toBeNull();
  });
  test("trusted domain URL gets pre-set type (no HEAD needed)", () => {
    const entries = extractMediaFromMessage(
      makeMessage("https://www.youtube.com/watch?v=abc"),
    );
    expect(entries).toHaveLength(1);
    expect(entries[0].type).toBe("embed");
  });
  test("tenor.com URL gets pre-set image type", () => {
    const entries = extractMediaFromMessage(
      makeMessage("https://media.tenor.com/abc.gif"),
    );
    expect(entries).toHaveLength(1);
    expect(entries[0].type).toBe("image");
  });
  test("extracts multiple URLs from text — all non-trusted get null", () => {
    const entries = extractMediaFromMessage(
      makeMessage(
        "Check this https://example.com/a.jpg and https://example.com/b.mp4",
      ),
    );
    expect(entries).toHaveLength(2);
    expect(entries[0].type).toBeNull();
    expect(entries[1].type).toBeNull();
  });
  test("deduplicates identical URLs", () => {
    const entries = extractMediaFromMessage(
      makeMessage("https://example.com/a.jpg https://example.com/a.jpg"),
    );
    expect(entries).toHaveLength(1);
  });
  test("returns null-type entry for URLs with no detectable extension", () => {
    const entries = extractMediaFromMessage(
      makeMessage("https://example.com/page"),
    );
    expect(entries).toHaveLength(1);
    expect(entries[0]).toEqual({ url: "https://example.com/page", type: null });
  });
  test("strips IRC formatting codes", () => {
    const entries = extractMediaFromMessage(
      makeMessage("\x02https://example.com/photo.jpg\x02"),
    );
    expect(entries).toHaveLength(1);
  });
  test("strips trailing punctuation from URLs", () => {
    const entries = extractMediaFromMessage(
      makeMessage("See https://example.com/photo.jpg."),
    );
    expect(entries).toHaveLength(1);
    expect(entries[0].url).toBe("https://example.com/photo.jpg");
  });
  test("strips trailing asterisks from markdown-bold URLs", () => {
    const entries = extractMediaFromMessage(
      makeMessage("look **https://example.com/video.mp4** nice"),
    );
    expect(entries).toHaveLength(1);
    expect(entries[0].url).toBe("https://example.com/video.mp4");
    expect(entries[0].type).toBeNull();
  });
  test("handles URL with fragment/hash", () => {
    const entries = extractMediaFromMessage(
      makeMessage("https://example.com/photo.jpg#section"),
    );
    expect(entries).toHaveLength(1);
    expect(entries[0].type).toBeNull();
  });
  test("handles URL with both query and extension", () => {
    const entries = extractMediaFromMessage(
      makeMessage("https://example.com/video.mp4?token=abc123"),
    );
    expect(entries).toHaveLength(1);
    expect(entries[0].type).toBeNull();
  });
  test("grouped path (.png,file.png) sent alone: extracted whole, gets null type", () => {
    // Single-token path: no whitespace, full URL including commas preserved.
    // HEAD probe will return text/html → no preview shown.
    const entries = extractMediaFromMessage(
      makeMessage("https://s.h4ks.com/group/F7d.png,F7e.png,F7f.png"),
    );
    expect(entries).toHaveLength(1);
    expect(entries[0].url).toBe(
      "https://s.h4ks.com/group/F7d.png,F7e.png,F7f.png",
    );
    expect(entries[0].type).toBeNull();
  });
  test("grouped path in multi-word message: comma stops URL extraction", () => {
    // Multi-token path uses [^\s,]+ regex — stops at comma.
    // The truncated URL (before comma) also gets type:null → HEAD-probed.
    const entries = extractMediaFromMessage(
      makeMessage("see https://s.h4ks.com/group/F7d.png,F7e.png here"),
    );
    expect(entries).toHaveLength(1);
    expect(entries[0].url).toBe("https://s.h4ks.com/group/F7d.png");
    expect(entries[0].type).toBeNull();
  });
});

describe("extractMediaFromText — bracketed IPv6 hosts", () => {
  const filehost = "http://[2001:db8::1]:8080";
  const settings = {
    showSafeMedia: true,
    showTrustedSourcesMedia: false,
    showExternalContent: false,
  };

  test.each([
    "http://[2001:db8::1]:8080/photo.png",
    "look http://[2001:db8::1]:8080/photo.png here",
  ])(
    "a photo on a trusted IPv6 file host is a preview candidate in %s",
    (text) => {
      const entries = extractMediaFromText(text);
      expect(entries).toEqual([
        { url: "http://[2001:db8::1]:8080/photo.png", type: null },
      ]);
      expect(canShowMedia(entries[0].url, settings, filehost)).toBe(true);
    },
  );
});

describe("extractMediaFromText — map links", () => {
  test("a map link with a usable position is a map entry", () => {
    const url =
      "https://www.openstreetmap.org/?mlat=-16.5&mlon=187.438#map=5/-16.5/187.438";
    expect(extractMediaFromText(url)).toEqual([{ url, type: "map" }]);
  });

  test("a map link with an unusable position is no media entry at all", () => {
    const rejected =
      "https://www.openstreetmap.org/?mlat=91&mlon=0#map=14/91/0";
    expect(extractMediaFromText(rejected)).toEqual([]);
    expect(
      extractMediaFromText(`here ${rejected} and https://example.com/a.png`),
    ).toEqual([{ url: "https://example.com/a.png", type: null }]);
  });

  test("a map page that names no position is still an ordinary link entry", () => {
    const url = "https://www.openstreetmap.org/about";
    expect(extractMediaFromText(url)).toEqual([{ url, type: null }]);
  });
});

describe("canShowMedia", () => {
  // isUrlFromFilehost expects filehost to be a full URL
  const filehost = "https://files.example.com";

  test("returns true when showExternalContent is true", () => {
    expect(
      canShowMedia(
        "https://anything.com/x.jpg",
        {
          showSafeMedia: false,
          showTrustedSourcesMedia: false,
          showExternalContent: true,
        },
        null,
      ),
    ).toBe(true);
  });
  test("returns true for filehost URL when showSafeMedia is true", () => {
    expect(
      canShowMedia(
        `${filehost}/image.jpg`,
        {
          showSafeMedia: true,
          showTrustedSourcesMedia: false,
          showExternalContent: false,
        },
        filehost,
      ),
    ).toBe(true);
  });
  test("returns false for filehost URL when showSafeMedia is false", () => {
    expect(
      canShowMedia(
        `${filehost}/image.jpg`,
        {
          showSafeMedia: false,
          showTrustedSourcesMedia: false,
          showExternalContent: false,
        },
        filehost,
      ),
    ).toBe(false);
  });
  test("returns true for trusted domain when showTrustedSourcesMedia is true", () => {
    expect(
      canShowMedia(
        "https://youtube.com/watch?v=x",
        {
          showSafeMedia: false,
          showTrustedSourcesMedia: true,
          showExternalContent: false,
        },
        null,
      ),
    ).toBe(true);
  });
  test("returns false for trusted domain when showTrustedSourcesMedia is false", () => {
    expect(
      canShowMedia(
        "https://youtube.com/watch?v=x",
        {
          showSafeMedia: false,
          showTrustedSourcesMedia: false,
          showExternalContent: false,
        },
        null,
      ),
    ).toBe(false);
  });
  test("returns false for unknown domain with all settings off", () => {
    expect(
      canShowMedia(
        "https://unknown.example.com/x.jpg",
        {
          showSafeMedia: false,
          showTrustedSourcesMedia: false,
          showExternalContent: false,
        },
        null,
      ),
    ).toBe(false);
  });
  test("returns false for external URL when only showSafeMedia is true (no filehost)", () => {
    expect(
      canShowMedia(
        "https://evil.com/tracker.jpg",
        {
          showSafeMedia: true,
          showTrustedSourcesMedia: false,
          showExternalContent: false,
        },
        null,
      ),
    ).toBe(false);
  });
  test("returns false for external URL when only showSafeMedia is true (with filehost)", () => {
    expect(
      canShowMedia(
        "https://evil.com/tracker.jpg",
        {
          showSafeMedia: true,
          showTrustedSourcesMedia: false,
          showExternalContent: false,
        },
        "https://files.example.com",
      ),
    ).toBe(false);
  });
  test("subdomain of trusted domain is allowed", () => {
    expect(
      canShowMedia(
        "https://cdn.youtube.com/watch?v=x",
        {
          showSafeMedia: false,
          showTrustedSourcesMedia: true,
          showExternalContent: false,
        },
        null,
      ),
    ).toBe(true);
  });
  test("an OpenStreetMap location link previews under trusted sources, not external content", () => {
    const url =
      "https://www.openstreetmap.org/?mlat=51.5&mlon=-0.12#map=14/51.5/-0.12";
    expect(
      canShowMedia(
        url,
        {
          showSafeMedia: true,
          showTrustedSourcesMedia: false,
          showExternalContent: false,
        },
        null,
      ),
    ).toBe(false);
    expect(
      canShowMedia(
        url,
        {
          showSafeMedia: false,
          showTrustedSourcesMedia: true,
          showExternalContent: false,
        },
        null,
      ),
    ).toBe(true);
  });
  test("similar but non-matching domain is denied", () => {
    expect(
      canShowMedia(
        "https://notyoutube.com/watch?v=x",
        {
          showSafeMedia: false,
          showTrustedSourcesMedia: true,
          showExternalContent: false,
        },
        null,
      ),
    ).toBe(false);
  });
});

describe("canShowMedia — filehost trust is origin-based", () => {
  const settings = {
    showSafeMedia: true,
    showTrustedSourcesMedia: false,
    showExternalContent: false,
  };

  // girafiles: the upload endpoint is https://host/api/ but files are served
  // from the host root, so trust must ignore the filehost's path.
  test("trusts a root file when the filehost endpoint has a path", () => {
    expect(
      canShowMedia(
        "https://s.h4ks.com/HrE.txt",
        settings,
        "https://s.h4ks.com/api/",
      ),
    ).toBe(true);
  });

  test("still denies a different origin when the filehost has a path", () => {
    expect(
      canShowMedia(
        "https://evil.com/x.jpg",
        settings,
        "https://s.h4ks.com/api/",
      ),
    ).toBe(false);
  });

  test("accepts a list of filehosts (vendor + tokenless)", () => {
    expect(
      canShowMedia("https://s.h4ks.com/HrE.txt", settings, [
        "https://obby.t3ks.com",
        "https://s.h4ks.com/api/",
      ]),
    ).toBe(true);
  });

  test("an empty filehost list trusts nothing under safe-media", () => {
    expect(canShowMedia("https://s.h4ks.com/x.txt", settings, [])).toBe(false);
  });
});

describe("serverFilehosts", () => {
  test("combines the vendor filehost and the tokenless fileHosts", () => {
    expect(
      serverFilehosts({
        filehost: "https://obby.t3ks.com",
        fileHosts: ["https://s.h4ks.com/api/", "https://x.example/"],
      }),
    ).toEqual([
      "https://obby.t3ks.com",
      "https://s.h4ks.com/api/",
      "https://x.example/",
    ]);
  });

  test("tolerates missing fields and no server", () => {
    expect(serverFilehosts({ fileHosts: ["https://b"] })).toEqual([
      "https://b",
    ]);
    expect(serverFilehosts({ filehost: "https://a" })).toEqual(["https://a"]);
    expect(serverFilehosts({})).toEqual([]);
    expect(serverFilehosts(undefined)).toEqual([]);
  });
});

describe("mediaLevelToSettings", () => {
  test("level 0 disables all media", () => {
    expect(mediaLevelToSettings(0)).toEqual({
      showSafeMedia: false,
      showTrustedSourcesMedia: false,
      showExternalContent: false,
    });
  });

  test("level 1 enables only safe media", () => {
    expect(mediaLevelToSettings(1)).toEqual({
      showSafeMedia: true,
      showTrustedSourcesMedia: false,
      showExternalContent: false,
      ownUploadHost: true,
    });
  });

  test("level 2 enables safe and trusted sources", () => {
    expect(mediaLevelToSettings(2)).toEqual({
      showSafeMedia: true,
      showTrustedSourcesMedia: true,
      showExternalContent: false,
      ownUploadHost: true,
    });
  });

  test("level 3 enables all media", () => {
    expect(mediaLevelToSettings(3)).toEqual({
      showSafeMedia: true,
      showTrustedSourcesMedia: true,
      showExternalContent: true,
    });
  });

  test("level 1 allows filehost URL via canShowMedia", () => {
    const filehost = "https://files.example.com";
    expect(
      canShowMedia(`${filehost}/img.jpg`, mediaLevelToSettings(1), filehost),
    ).toBe(true);
  });

  test("level 1 blocks external URL via canShowMedia", () => {
    expect(
      canShowMedia(
        "https://external.example.com/img.jpg",
        mediaLevelToSettings(1),
        null,
      ),
    ).toBe(false);
  });

  test("level 2 allows YouTube URL via canShowMedia", () => {
    expect(
      canShowMedia(
        "https://youtube.com/watch?v=abc",
        mediaLevelToSettings(2),
        null,
      ),
    ).toBe(true);
  });

  test("level 2 blocks arbitrary external URL via canShowMedia", () => {
    expect(
      canShowMedia(
        "https://external.example.com/img.jpg",
        mediaLevelToSettings(2),
        null,
      ),
    ).toBe(false);
  });

  test("level 3 allows all URLs via canShowMedia", () => {
    expect(
      canShowMedia(
        "https://unknown.example.com/img.jpg",
        mediaLevelToSettings(3),
        null,
      ),
    ).toBe(true);
  });
});

describe("canShowAvatarUrl", () => {
  const filehost = "https://files.example.com";

  // Non-absolute URLs must be blocked at every level — this is the invariant
  // that prevents `<img src=":https://...">` and `<img src="/relative">` from
  // resolving against the app origin and leaking the user's IP.
  test.each([
    [":https://attacker.com/pixel.png"],
    ["/relative/path.png"],
    ["//protocol-relative.example.com/x.png"],
    ["\u00A0https://attacker.com/pixel.png"],
    ["\uFEFFhttps://../../api/logout"],
    ["\u2028https://attacker.com/pixel.png"],
    ["data:image/png;base64,AAAA"],
    ["javascript:alert(1)"],
    [""],
  ])("blocks non-absolute URL %s at level 3", (url) => {
    expect(canShowAvatarUrl(url, filehost, mediaLevelToSettings(3))).toBe(
      false,
    );
  });

  test("blocks null/undefined URL at any level", () => {
    expect(canShowAvatarUrl(null, filehost, mediaLevelToSettings(3))).toBe(
      false,
    );
    expect(canShowAvatarUrl(undefined, filehost, mediaLevelToSettings(3))).toBe(
      false,
    );
  });

  test("level 0 blocks all URLs", () => {
    expect(
      canShowAvatarUrl(`${filehost}/a.png`, filehost, mediaLevelToSettings(0)),
    ).toBe(false);
  });

  test("level 1 allows filehost URL", () => {
    expect(
      canShowAvatarUrl(`${filehost}/a.png`, filehost, mediaLevelToSettings(1)),
    ).toBe(true);
  });

  test("level 1 blocks arbitrary external URL", () => {
    expect(
      canShowAvatarUrl(
        "https://evil.com/track.png",
        filehost,
        mediaLevelToSettings(1),
      ),
    ).toBe(false);
  });

  test("level 2 allows URL from known embed domain", () => {
    expect(
      canShowAvatarUrl(
        "https://i.imgur.com/avatar.jpg",
        filehost,
        mediaLevelToSettings(2),
      ),
    ).toBe(true);
  });

  // Regression: prior implementation treated `showTrustedSourcesMedia` as
  // unconditional permission, admitting any HTTPS host at level 2.
  test("level 2 blocks arbitrary external URL", () => {
    expect(
      canShowAvatarUrl(
        "https://evil.com/track.png",
        filehost,
        mediaLevelToSettings(2),
      ),
    ).toBe(false);
  });

  test("level 3 allows arbitrary external URL", () => {
    expect(
      canShowAvatarUrl(
        "https://anywhere.example.com/a.png",
        filehost,
        mediaLevelToSettings(3),
      ),
    ).toBe(true);
  });

  // Browsers normalize scheme case and strip leading whitespace before fetching.
  test.each([["HTTPS://evil.com/x.png"], [" \thttps://evil.com/x.png"]])(
    "level 1 blocks normalized-but-untrusted URL %s",
    (url) => {
      expect(canShowAvatarUrl(url, filehost, mediaLevelToSettings(1))).toBe(
        false,
      );
    },
  );
});

describe("TRUSTED_EMBED_DOMAINS", () => {
  test("contains youtube.com as embed", () => {
    expect(TRUSTED_EMBED_DOMAINS["youtube.com"]).toBe("embed");
  });
  test("contains vimeo.com as embed", () => {
    expect(TRUSTED_EMBED_DOMAINS["vimeo.com"]).toBe("embed");
  });
  test("contains tenor.com as image", () => {
    expect(TRUSTED_EMBED_DOMAINS["tenor.com"]).toBe("image");
  });
  test("contains giphy.com as image", () => {
    expect(TRUSTED_EMBED_DOMAINS["giphy.com"]).toBe("image");
  });
});

describe("getEmbedThumbnailUrl", () => {
  test("returns YouTube thumbnail for standard URL", () => {
    expect(getEmbedThumbnailUrl("https://www.youtube.com/watch?v=abc123")).toBe(
      "https://img.youtube.com/vi/abc123/hqdefault.jpg",
    );
  });
  test("returns YouTube thumbnail for youtu.be short URL", () => {
    expect(getEmbedThumbnailUrl("https://youtu.be/abc123")).toBe(
      "https://img.youtube.com/vi/abc123/hqdefault.jpg",
    );
  });
  test("returns YouTube thumbnail for /embed/ URL", () => {
    expect(getEmbedThumbnailUrl("https://www.youtube.com/embed/abc123")).toBe(
      "https://img.youtube.com/vi/abc123/hqdefault.jpg",
    );
  });
  test("returns YouTube thumbnail for /shorts/ URL", () => {
    expect(getEmbedThumbnailUrl("https://www.youtube.com/shorts/abc123")).toBe(
      "https://img.youtube.com/vi/abc123/hqdefault.jpg",
    );
  });
  test("returns null for non-YouTube URL", () => {
    expect(getEmbedThumbnailUrl("https://vimeo.com/123456")).toBeNull();
  });
  test("returns null for invalid URL", () => {
    expect(getEmbedThumbnailUrl("not-a-url")).toBeNull();
  });
});

describe("mediaLevelToSettings with allowed sites", () => {
  const hosts = ["img.example"];

  test.each([0, 3] as MediaVisibilityLevel[])(
    "level %i carries no list",
    (level) => {
      expect("allowedHosts" in mediaLevelToSettings(level, hosts)).toBe(false);
    },
  );

  test.each([1, 2] as MediaVisibilityLevel[])(
    "level %i carries the list",
    (level) => {
      expect(mediaLevelToSettings(level, hosts).allowedHosts).toBe(hosts);
    },
  );

  test("an empty list or a non-array adds no key", () => {
    expect("allowedHosts" in mediaLevelToSettings(1, [])).toBe(false);
    expect(
      "allowedHosts" in
        mediaLevelToSettings(1, "img.example" as unknown as string[]),
    ).toBe(false);
    expect("allowedHosts" in mediaLevelToSettings(1, undefined)).toBe(false);
  });

  test("withoutAllowedSites drops the list and keeps the level", () => {
    expect(withoutAllowedSites(mediaLevelToSettings(2, hosts))).toEqual({
      showSafeMedia: true,
      showTrustedSourcesMedia: true,
      showExternalContent: false,
    });
  });
});

describe("canShowMedia with allowed sites", () => {
  const hosts = ["img.example"];
  const at = (level: MediaVisibilityLevel) =>
    mediaLevelToSettings(level, hosts);

  test("a listed host shows at Safe and Trusted Sources, and stays off at Off", () => {
    expect(canShowMedia("https://img.example/a.png", at(1))).toBe(true);
    expect(canShowMedia("https://img.example/a.png", at(2))).toBe(true);
    expect(canShowMedia("https://img.example/a.png", at(0))).toBe(false);
  });

  test("the list is ignored when safe media is off, whatever the object holds", () => {
    const handBuilt: MediaSettings = {
      showSafeMedia: false,
      showTrustedSourcesMedia: false,
      showExternalContent: false,
      allowedHosts: hosts,
    };
    expect(canShowMedia("https://img.example/a.png", handBuilt)).toBe(false);
  });

  test.each([
    "http://img.example/a.png",
    "https://img.example:8443/a.png",
    "//img.example/a.png",
    "/a.png",
    "a.png",
    "https://other.example/a.png",
    "https://other.example/?u=https://img.example/a.png",
  ])("%j stays refused at Safe", (url) => {
    expect(canShowMedia(url, at(1))).toBe(false);
  });

  test("All Content still admits an unlisted host", () => {
    expect(canShowMedia("https://other.example/a.png", at(3))).toBe(true);
  });

  test("without a list the levels behave as before", () => {
    expect(
      canShowMedia("https://img.example/a.png", mediaLevelToSettings(1)),
    ).toBe(false);
    expect(
      canShowMedia("https://img.example/a.png", mediaLevelToSettings(2)),
    ).toBe(false);
  });

  test("a listed player service is not enabled at Safe", () => {
    expect(
      canShowMedia(
        "https://www.youtube.com/watch?v=abc",
        mediaLevelToSettings(1, ["youtube.com", "www.youtube.com"]),
      ),
    ).toBe(false);
  });

  test("a Tenor wildcard reaches the image host and not the share pages", () => {
    const settings = mediaLevelToSettings(1, ["*.tenor.com"]);
    expect(canShowMedia("https://tenor.com/view/x-gif-1", settings)).toBe(
      false,
    );
    expect(canShowMedia("https://media.tenor.com/a.gif", settings)).toBe(true);
  });

  test("a built-in image host can be listed at Safe", () => {
    expect(
      canShowMedia(
        "https://i.imgur.com/a.png",
        mediaLevelToSettings(1, ["i.imgur.com"]),
      ),
    ).toBe(true);
  });
});

describe("needsTrustedSources", () => {
  test.each([
    "youtube.com",
    "www.youtube.com",
    "m.youtube.com",
    "open.spotify.com",
    "openstreetmap.org",
    "tenor.com",
    "c.tenor.com",
  ])("%s loads from other hosts", (host) => {
    expect(needsTrustedSources(host)).toBe(true);
  });

  test.each([
    "i.imgur.com",
    "media.tenor.com",
    "media.giphy.com",
    "example.com",
    "notyoutube.com",
  ])("%s can be listed", (host) => {
    expect(needsTrustedSources(host)).toBe(false);
  });
});

describe("isAllowedSiteOnly", () => {
  const url = "https://img.example/a.png";

  test("true for a listed host at Safe", () => {
    expect(
      isAllowedSiteOnly(url, mediaLevelToSettings(1, ["img.example"])),
    ).toBe(true);
  });

  test("false when the server's file host serves the URL too", () => {
    expect(
      isAllowedSiteOnly(
        url,
        mediaLevelToSettings(1, ["img.example"]),
        "https://img.example",
      ),
    ).toBe(false);
  });

  test("false at Off and at All Content", () => {
    expect(
      isAllowedSiteOnly(url, mediaLevelToSettings(0, ["img.example"])),
    ).toBe(false);
    expect(
      isAllowedSiteOnly(url, mediaLevelToSettings(3, ["img.example"])),
    ).toBe(false);
  });

  test("false at Trusted Sources for a listed built-in image host", () => {
    const settings = mediaLevelToSettings(2, ["i.imgur.com"]);
    expect(isAllowedSiteOnly("https://i.imgur.com/a.png", settings)).toBe(
      false,
    );
    expect(
      isAllowedSiteOnly(
        "https://i.imgur.com/a.png",
        mediaLevelToSettings(1, ["i.imgur.com"]),
      ),
    ).toBe(true);
  });

  test("false for an unlisted host", () => {
    expect(
      isAllowedSiteOnly(
        "https://other.example/a.png",
        mediaLevelToSettings(1, ["img.example"]),
      ),
    ).toBe(false);
  });
});

describe("canShowAvatarUrl ignores allowed sites", () => {
  test.each([1, 2] as MediaVisibilityLevel[])(
    "a listed host is refused at level %i",
    (level) => {
      expect(
        canShowAvatarUrl(
          "https://img.example/avatar.png",
          "https://files.example.com",
          mediaLevelToSettings(level, ["img.example"]),
        ),
      ).toBe(false);
    },
  );
});

describe("canShowMedia — the user's own upload host", () => {
  const OWN = "https://img.mine.example";

  afterEach(() => {
    setUserFilehost({ url: "", token: "", expiry: "" });
    resetUserFilehostForTests();
  });

  test("its files show at Safe and Trusted Sources, and stay off at Off", () => {
    setUserFilehost({ url: `${OWN}/zipline/`, token: "t", expiry: "" });
    const url = `${OWN}/u/abc.png`;
    expect(canShowMedia(url, mediaLevelToSettings(1))).toBe(true);
    expect(canShowMedia(url, mediaLevelToSettings(2))).toBe(true);
    expect(canShowMedia(url, mediaLevelToSettings(0))).toBe(false);
  });

  test("its links get the guarded probe of an allowed site", () => {
    setUserFilehost({ url: OWN, token: "t", expiry: "" });
    const url = `${OWN}/go/abc`;
    expect(isAllowedSiteOnly(url, mediaLevelToSettings(1))).toBe(true);
    expect(isAllowedSiteOnly(url, mediaLevelToSettings(2))).toBe(true);
    expect(isAllowedSiteOnly(url, mediaLevelToSettings(3))).toBe(false);
    expect(
      isAllowedSiteOnly(url, mediaLevelToSettings(1), "https://files.example"),
    ).toBe(true);
  });

  test("it unlocks nothing that allowed sites cannot", () => {
    setUserFilehost({ url: OWN, token: "t", expiry: "" });
    const url = `${OWN}/u/abc.png`;
    expect(
      canShowMedia(url, withoutAllowedSites(mediaLevelToSettings(1))),
    ).toBe(false);
    expect(canShowImageUrl(url, 1)).toBe(false);
  });

  test("files on its link domain show the same way", () => {
    setUserFilehost({
      url: OWN,
      token: "t",
      expiry: "",
      linkDomain: "links.mine.example",
    });
    const url = "https://links.mine.example/u/abc.png";
    expect(canShowMedia(url, mediaLevelToSettings(1))).toBe(true);
    expect(canShowMedia(`${OWN}/u/abc.png`, mediaLevelToSettings(1))).toBe(
      true,
    );
    expect(canShowMedia(url, mediaLevelToSettings(0))).toBe(false);
    expect(
      canShowMedia(
        "http://links.mine.example/u/abc.png",
        mediaLevelToSettings(1),
      ),
    ).toBe(false);
  });

  test("another origin stays refused at Safe", () => {
    setUserFilehost({ url: OWN, token: "t", expiry: "" });
    for (const url of [
      "https://other.example/u/abc.png",
      "http://img.mine.example/u/abc.png",
      "https://img.mine.example:8443/u/abc.png",
    ])
      expect(canShowMedia(url, mediaLevelToSettings(1))).toBe(false);
  });

  test("with no host set, nothing more shows", () => {
    expect(canShowMedia(`${OWN}/u/abc.png`, mediaLevelToSettings(1))).toBe(
      false,
    );
  });
});

describe("Twitch", () => {
  const trusted = mediaLevelToSettings(2);
  const setNative = (on: boolean) => {
    if (on) (window as { __TAURI__?: unknown }).__TAURI__ = {};
    else delete (window as { __TAURI__?: unknown }).__TAURI__;
  };
  afterEach(() => setNative(false));

  test("channels and past broadcasts are embeds", () => {
    for (const url of [
      "https://www.twitch.tv/lofigirl",
      "https://twitch.tv/LofiGirl/",
      "https://m.twitch.tv/lofigirl?sr=a",
      "https://go.twitch.tv/lofigirl",
      "https://www.twitch.tv/videos/2300000000",
    ])
      expect(detectMediaType(url), url).toBe("embed");
  });

  test("other Twitch pages stay plain links", () => {
    for (const url of [
      "https://www.twitch.tv/",
      "https://www.twitch.tv/directory",
      "https://www.twitch.tv/settings",
      "https://www.twitch.tv/videos",
      "https://www.twitch.tv/lofigirl/clip/SomeClipSlug",
      "https://www.twitch.tv/lofigirl/videos",
      "https://clips.twitch.tv/SomeClipSlug",
      "https://www.twitch.tv/ab",
      "https://www.twitch.tv/videos/12ab",
    ])
      expect(detectMediaType(url), url).toBeNull();
  });

  test("a look-alike host is not Twitch", () => {
    expect(detectMediaType("https://nottwitch.tv/lofigirl")).toBeNull();
    expect(
      canShowMedia("https://twitch.tv.example.com/lofigirl", trusted),
    ).toBe(false);
  });

  test("previews at Trusted Sources, not at Safe", () => {
    const url = "https://www.twitch.tv/lofigirl";
    expect(canShowMedia(url, trusted)).toBe(true);
    expect(canShowMedia(url, mediaLevelToSettings(1))).toBe(false);
  });

  test("runs only in a page Twitch frames: https on its default port or localhost, never the native apps", () => {
    const page = (protocol: string, hostname: string, port = "") => ({
      protocol,
      hostname,
      port,
    });
    expect(canEmbedTwitch(page("https:", "chat.example.com"))).toBe(true);
    expect(canEmbedTwitch(page("https:", "chat.example.com", "8443"))).toBe(
      false,
    );
    expect(canEmbedTwitch(page("http:", "localhost", "4731"))).toBe(true);
    expect(canEmbedTwitch(page("http:", "127.0.0.1"))).toBe(true);
    expect(canEmbedTwitch(page("http:", "chat.example.com"))).toBe(false);
    expect(canEmbedTwitch(page("http:", "tauri.localhost"))).toBe(false);
    setNative(true);
    expect(canEmbedTwitch(page("https:", "tauri.localhost"))).toBe(false);
  });

  test("a Twitch page that is not a player is never requested", () => {
    for (const url of [
      "https://www.twitch.tv/directory",
      "https://clips.twitch.tv/SomeClipSlug",
      "https://www.twitch.tv/lofigirl/videos",
      "https://player.twitch.tv/?channel=lofigirl",
      "https://www.twitch.tv/SEARCH",
    ]) {
      expect(canShowMedia(url, trusted), url).toBe(false);
      expect(isAllowedSiteOnly(url, trusted), url).toBe(false);
    }
  });

  test("a Twitch address is never shown as an avatar", () => {
    expect(
      canShowAvatarUrl("https://www.twitch.tv/lofigirl", null, trusted),
    ).toBe(false);
    expect(
      canShowAvatarUrl("https://static-cdn.jtvnw.net/a.png", null, trusted),
    ).toBe(false);
  });

  test("in the native apps a Twitch link is a plain link and is never requested", () => {
    setNative(true);
    const url = "https://www.twitch.tv/lofigirl";
    expect(extractMediaFromText(url)).toEqual([{ url, type: null }]);
    expect(canShowMedia(url, trusted)).toBe(false);
    expect(needsTrustedSources("www.twitch.tv")).toBe(false);
    // The other embed services are untouched.
    expect(detectMediaType("https://youtu.be/abcdefghijk")).toBe("embed");
  });

  test("the player gets the link in the form it recognises", () => {
    expect(getEmbedPlayerUrl("https://m.twitch.tv/LofiGirl/?sr=a")).toBe(
      "https://www.twitch.tv/lofigirl",
    );
    expect(getEmbedPlayerUrl("https://twitch.tv/videos/2300000000?t=1h")).toBe(
      "https://www.twitch.tv/videos/2300000000",
    );
    const other = "https://youtu.be/abcdefghijk";
    expect(getEmbedPlayerUrl(other)).toBe(other);
  });

  test("a channel card shows the stream preview, a past broadcast none", () => {
    expect(getEmbedThumbnailUrl("https://www.twitch.tv/LofiGirl")).toBe(
      "https://static-cdn.jtvnw.net/previews-ttv/live_user_lofigirl-640x360.jpg",
    );
    expect(
      getEmbedThumbnailUrl("https://www.twitch.tv/videos/2300000000"),
    ).toBeNull();
  });

  test("the mini player names the channel, or Twitch for a past broadcast", () => {
    expect(getEmbedFallbackLabel("https://www.twitch.tv/LofiGirl")).toBe(
      "lofigirl",
    );
    expect(
      getEmbedFallbackLabel("https://www.twitch.tv/videos/2300000000"),
    ).toBe("Twitch");
  });
});

describe("provider checks look at the host", () => {
  test("a provider named in the query or path does not count", () => {
    expect(isSoundCloudUrl("https://soundcloud.com/forss/flickermood")).toBe(
      true,
    );
    expect(isSoundCloudUrl("https://m.soundcloud.com/forss/flickermood")).toBe(
      true,
    );
    expect(
      isSoundCloudUrl("https://www.twitch.tv/lofigirl?ref=soundcloud.com"),
    ).toBe(false);
    expect(isSoundCloudUrl("https://evil.example/soundcloud.com/x")).toBe(
      false,
    );
    expect(isSpotifyUrl("https://open.spotify.com/track/abc")).toBe(true);
    expect(isSpotifyUrl("https://youtu.be/x?u=open.spotify.com")).toBe(false);
  });
});
