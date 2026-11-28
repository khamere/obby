import { execFileSync } from "node:child_process";
import {
  cpSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import vm from "node:vm";
import { afterEach, beforeEach, describe, expect, test } from "vitest";

const script = readFileSync("docker/40-obby-config.sh", "utf8");

let dir: string;

beforeEach(() => {
  dir = mkdtempSync(path.join(tmpdir(), "obby-config-"));
  mkdirSync(path.join(dir, "html"));
  cpSync("docker/pwa", path.join(dir, "pwa"), { recursive: true });
  writeFileSync(
    path.join(dir, "html", "index.html"),
    "<html><head>\n</head><body></body></html>\n",
  );
});

afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

// Runs the container start script against a scratch copy of the web root.
function runScript(env: Record<string, string>) {
  const local = script
    .replaceAll("/tmp/obby-", `${dir}/obby-`)
    .replace("html=/usr/share/nginx/html", `html=${dir}/html`)
    .replace("templates=/etc/obby/pwa", `templates=${dir}/pwa`);
  const file = path.join(dir, "40-obby-config.sh");
  writeFileSync(file, local);
  execFileSync("sh", [file], { env: { PATH: process.env.PATH ?? "", ...env } });
}

function readConfig(): Record<string, unknown> {
  const context: { __OBBY_CONFIG__?: Record<string, unknown> } = {};
  vm.runInNewContext(
    readFileSync(path.join(dir, "html", "config.js"), "utf8"),
    vm.createContext({ globalThis: context }),
  );
  return context.__OBBY_CONFIG__ ?? {};
}

describe("container start script", () => {
  test.each([
    ['"#lobby,#bots,#test"'],
    ["'#lobby,#bots,#test'"],
    ["#lobby, #bots ,#test"],
  ])("splits the channel list %s into channel names", (channels) => {
    runScript({ VITE_DEFAULT_IRC_CHANNELS: channels });
    expect(readConfig().VITE_DEFAULT_IRC_CHANNELS).toEqual([
      "#lobby",
      "#bots",
      "#test",
    ]);
  });

  test("keeps quotes inside channel names", () => {
    runScript({ VITE_DEFAULT_IRC_CHANNELS: `#release"notes,#it's` });
    expect(readConfig().VITE_DEFAULT_IRC_CHANNELS).toEqual([
      '#release"notes',
      "#it's",
    ]);
  });

  test.each([
    ["#lobby,#it'", ["#lobby", "#it'"]],
    ['"#lobby,#it', ['"#lobby', "#it"]],
    [`"#lobby,#it'`, ['"#lobby', "#it'"]],
  ])("keeps the unpaired quote in the channel list %s", (channels, names) => {
    runScript({ VITE_DEFAULT_IRC_CHANNELS: channels });
    expect(readConfig().VITE_DEFAULT_IRC_CHANNELS).toEqual(names);
  });

  test.each([['Say "hi" net'], ["Back\\slash & co"], ["a|b\\\\c"]])(
    "writes a valid manifest for the network name %s",
    (name) => {
      runScript({
        VITE_HIDE_SERVER_LIST: "true",
        VITE_DEFAULT_IRC_SERVER_NAME: name,
      });
      const manifest = JSON.parse(
        readFileSync(path.join(dir, "html", "manifest.webmanifest"), "utf8"),
      );
      expect(manifest.name).toBe(name);
      expect(manifest.short_name).toBe(name.slice(0, 12));
      expect(readConfig().VITE_DEFAULT_IRC_SERVER_NAME).toBe(name);
      const html = readFileSync(path.join(dir, "html", "index.html"), "utf8");
      expect(html).toContain(
        `content="${name.slice(0, 12).replaceAll('"', "&quot;")}"`,
      );
    },
  );
});
