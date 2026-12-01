import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { TRUSTED_EMBED_DOMAINS } from "../../src/lib/mediaUtils";

const read = (path: string) => readFileSync(path, "utf8");

function directives(policy: string): Map<string, string[]> {
  return new Map(
    policy
      .split(";")
      .map((part) => part.trim().split(/\s+/))
      .filter(([name]) => name)
      .map(([name, ...sources]) => [name, sources]),
  );
}

const nginx = directives(
  read("docker/nginx.conf").match(
    /add_header Content-Security-Policy "([^"]+)"/,
  )?.[1] ?? "",
);
const headersFile = directives(
  read("public/_headers").match(/Content-Security-Policy: (.+)/)?.[1] ?? "",
);
const tauri = directives(
  JSON.parse(read("src-tauri/tauri.conf.json")).app.security.csp,
);

// The player each trusted embed site plays through, as EmbedPlayer and
// MediaPreview load it.
const PLAYER_ORIGINS: Record<string, { frame: string; scripts: string[] }> = {
  "youtube.com": {
    frame: "https://www.youtube.com",
    scripts: ["https://www.youtube.com"],
  },
  "youtu.be": {
    frame: "https://www.youtube.com",
    scripts: ["https://www.youtube.com"],
  },
  "vimeo.com": { frame: "https://player.vimeo.com", scripts: [] },
  "soundcloud.com": { frame: "https://w.soundcloud.com", scripts: [] },
  "open.spotify.com": { frame: "https://open.spotify.com", scripts: [] },
  "twitch.tv": { frame: "https://player.twitch.tv", scripts: [] },
};

// The native apps never frame Twitch's player (Twitch refuses their pages),
// and the app window may navigate to any frame-src source, so the app policy
// leaves it out.
const WEB_ONLY_FRAMES = ["https://player.twitch.tv"];

const embedSites = Object.entries(TRUSTED_EMBED_DOMAINS)
  .filter(([, type]) => type === "embed")
  .map(([site]) => site);

describe("content security policy", () => {
  it("is the same in the Docker image and the static hosting headers", () => {
    expect(nginx.size).toBeGreaterThan(5);
    expect([...headersFile]).toEqual([...nginx]);
  });

  it("is the same in the native app apart from IPC, loopback and framing", () => {
    for (const [name, sources] of nginx) {
      if (name === "frame-ancestors") continue;
      const native = tauri.get(name) ?? [];
      if (name === "frame-src")
        expect(native).toEqual(
          expect.arrayContaining(
            sources.filter((source) => !WEB_ONLY_FRAMES.includes(source)),
          ),
        );
      else if (name === "connect-src")
        expect(native).toEqual(expect.arrayContaining(sources));
      else expect(native).toEqual(sources);
    }
  });

  it.each(embedSites)("lets the %s player load everywhere", (site) => {
    const player = PLAYER_ORIGINS[site];
    expect(player).toBeDefined();
    const native = WEB_ONLY_FRAMES.includes(player.frame) ? [] : [tauri];
    for (const policy of [nginx, headersFile, ...native]) {
      expect(policy.get("frame-src")).toContain(player.frame);
      expect(policy.get("script-src")).toEqual(
        expect.arrayContaining(player.scripts),
      );
    }
  });

  it("keeps the web-only players out of the native app", () => {
    for (const frame of WEB_ONLY_FRAMES)
      expect(tauri.get("frame-src")).not.toContain(frame);
  });

  it("lets the native app frame its loopback YouTube page", () => {
    expect(tauri.get("frame-src")).toContain("http://localhost:*");
  });
});
