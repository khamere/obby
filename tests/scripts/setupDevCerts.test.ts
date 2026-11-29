import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

const script = path.resolve("scripts/setup-dev-certs.sh");

// A Windows shell has no bash on the PATH to run the script with, so we test it on Unix only.
describe.skipIf(process.platform === "win32")("setup-dev-certs.sh", () => {
  let root: string;

  beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), "obby-certs-"));
    fs.mkdirSync(path.join(root, "scripts"));
    fs.copyFileSync(script, path.join(root, "scripts/setup-dev-certs.sh"));
    // A stand-in mkcert, so the test touches no real trust store.
    fs.mkdirSync(path.join(root, "bin"));
    fs.writeFileSync(
      path.join(root, "bin/mkcert"),
      '#!/bin/sh\n[ "$1" = "-CAROOT" ] && echo /ca/root\nexit 0\n',
      { mode: 0o755 },
    );
  });

  afterEach(() => {
    fs.rmSync(root, { recursive: true, force: true });
  });

  const run = () =>
    execFileSync("bash", [path.join(root, "scripts/setup-dev-certs.sh")], {
      env: {
        ...process.env,
        PATH: `${path.join(root, "bin")}${path.delimiter}${process.env.PATH}`,
      },
      stdio: "pipe",
    });
  const envFile = () => path.join(root, ".env");

  it("creates .env with the CA root when there is none", () => {
    run();
    expect(fs.readFileSync(envFile(), "utf8")).toBe("MKCERT_CAROOT=/ca/root\n");
  });

  it("keeps the other settings in an existing .env", () => {
    fs.writeFileSync(
      envFile(),
      "VITE_DEFAULT_IRC_SERVER=wss://irc.example:443\nIOS_DEV_HOST=192.0.2.1",
    );
    run();
    expect(fs.readFileSync(envFile(), "utf8")).toBe(
      "VITE_DEFAULT_IRC_SERVER=wss://irc.example:443\nIOS_DEV_HOST=192.0.2.1\nMKCERT_CAROOT=/ca/root\n",
    );
  });

  it("replaces an earlier CA root instead of adding a second one", () => {
    fs.writeFileSync(
      envFile(),
      "MKCERT_CAROOT=/old/root\nVITE_HIDE_SERVER_LIST=true\n",
    );
    run();
    expect(fs.readFileSync(envFile(), "utf8")).toBe(
      "VITE_HIDE_SERVER_LIST=true\nMKCERT_CAROOT=/ca/root\n",
    );
  });

  it("writes .env in place without a side file that would not keep its mode", () => {
    fs.writeFileSync(envFile(), "VITE_HIDE_SERVER_LIST=true\n", {
      mode: 0o600,
    });
    // A directory where a side file would go makes any such write fail.
    fs.mkdirSync(`${envFile()}.tmp`);
    run();
    expect(fs.readFileSync(envFile(), "utf8")).toBe(
      "VITE_HIDE_SERVER_LIST=true\nMKCERT_CAROOT=/ca/root\n",
    );
    expect(fs.statSync(envFile()).mode & 0o777).toBe(0o600);
  });

  it("leaves .env untouched when it cannot be read", () => {
    fs.writeFileSync(envFile(), "VITE_HIDE_SERVER_LIST=true\n");
    // A stand-in grep with a read error, since file modes do not stop root.
    fs.writeFileSync(
      path.join(root, "bin/grep"),
      "#!/bin/sh\necho 'grep: .env: Permission denied' >&2\nexit 2\n",
      { mode: 0o755 },
    );
    expect(run).toThrow();
    expect(fs.readFileSync(envFile(), "utf8")).toBe(
      "VITE_HIDE_SERVER_LIST=true\n",
    );
  });
});
