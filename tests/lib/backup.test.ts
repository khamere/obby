import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  BackupFailure,
  backupFileName,
  decryptBackup,
  encryptBackup,
  restoreStorage,
  snapshotStorage,
} from "../../src/lib/backup";
import {
  getUserFilehost,
  resetUserFilehostForTests,
  setUserFilehost,
} from "../../src/lib/userFilehost";

const entries = {
  savedServers: JSON.stringify([{ host: "irc.example", password: "hunter2" }]),
  globalSettings: JSON.stringify({ theme: "dark" }),
};

// The shared test setup stubs localStorage with bare spies, so the snapshot
// and restore checks get a real key-value store.
class MemoryStorage {
  private map = new Map<string, string>();
  get length() {
    return this.map.size;
  }
  key(i: number) {
    return [...this.map.keys()][i] ?? null;
  }
  getItem(k: string) {
    return this.map.get(k) ?? null;
  }
  setItem(k: string, v: string) {
    this.map.set(k, String(v));
  }
  removeItem(k: string) {
    this.map.delete(k);
  }
  clear() {
    this.map.clear();
  }
}

describe("encrypted backup", () => {
  beforeEach(() => vi.stubGlobal("localStorage", new MemoryStorage()));
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("round-trips every entry under the right password", async () => {
    const text = await encryptBackup(entries, "correct horse battery");
    const payload = await decryptBackup(text, "correct horse battery");
    expect(payload.entries).toEqual(entries);
  });

  it("keeps the secrets out of the file", async () => {
    const text = await encryptBackup(entries, "correct horse battery");
    expect(text).not.toContain("hunter2");
    expect(text).not.toContain("irc.example");
    expect(text).not.toContain("savedServers");
  });

  it("refuses the wrong password", async () => {
    const text = await encryptBackup(entries, "correct horse battery");
    await expect(decryptBackup(text, "wrong")).rejects.toMatchObject({
      code: "wrong-password",
    });
  });

  it("refuses a changed file", async () => {
    const file = JSON.parse(await encryptBackup(entries, "pw-long-enough"));
    const bytes = Buffer.from(file.data, "base64");
    bytes[0] ^= 0xff;
    file.data = bytes.toString("base64");
    await expect(
      decryptBackup(JSON.stringify(file), "pw-long-enough"),
    ).rejects.toMatchObject({ code: "wrong-password" });
  });

  it("refuses files that are not backups", async () => {
    for (const text of ["", "{}", "not json", '{"format":"other"}']) {
      await expect(decryptBackup(text, "pw")).rejects.toBeInstanceOf(
        BackupFailure,
      );
      await expect(decryptBackup(text, "pw")).rejects.toMatchObject({
        code: "not-a-backup",
      });
    }
  });

  it.each([0, -1, 1.5, 150_000.5, 99_999, 10_000_001, 2_000_000_000])(
    "refuses a file with a key cost of %d before deriving a key",
    async (iterations) => {
      const file = JSON.parse(await encryptBackup(entries, "pw-long-enough"));
      file.kdf.iterations = iterations;
      const derive = vi.spyOn(crypto.subtle, "deriveKey");
      await expect(
        decryptBackup(JSON.stringify(file), "pw-long-enough"),
      ).rejects.toMatchObject({ code: "not-a-backup" });
      expect(derive).not.toHaveBeenCalled();
    },
  );

  it.each([100_000, 10_000_000])(
    "derives a key for a file with a key cost of %d",
    async (iterations) => {
      const file = JSON.parse(await encryptBackup(entries, "pw-long-enough"));
      file.kdf.iterations = iterations;
      const derive = vi
        .spyOn(crypto.subtle, "deriveKey")
        .mockRejectedValue(new Error("derived"));
      await expect(
        decryptBackup(JSON.stringify(file), "pw-long-enough"),
      ).rejects.toThrow("derived");
      expect(derive.mock.calls[0][0]).toMatchObject({ iterations });
    },
  );

  it("refuses a newer format", async () => {
    const file = JSON.parse(await encryptBackup(entries, "pw-long-enough"));
    file.version = 99;
    await expect(
      decryptBackup(JSON.stringify(file), "pw-long-enough"),
    ).rejects.toMatchObject({ code: "unsupported" });
  });

  it("snapshots and restores local storage as a whole", () => {
    localStorage.setItem("stale", "x");
    restoreStorage(entries);
    expect(localStorage.getItem("stale")).toBeNull();
    expect(snapshotStorage()).toEqual(entries);
  });

  it("carries the own file host's expiry choice through a restore", () => {
    setUserFilehost({
      url: "https://img.example.com",
      token: "tok",
      expiry: "1d",
      perUpload: true,
    });
    const saved = snapshotStorage();
    localStorage.clear();
    restoreStorage(saved);
    resetUserFilehostForTests();
    expect(getUserFilehost()).toMatchObject({ expiry: "1d", perUpload: true });
    resetUserFilehostForTests();
  });

  it("leaves the device as it was when the backup does not fit", () => {
    localStorage.setItem("savedServers", '["mine"]');
    localStorage.setItem("drafts", "{}");
    const setItem = localStorage.setItem.bind(localStorage);
    vi.spyOn(localStorage, "setItem").mockImplementation((k, v) => {
      if (k === "huge") throw new DOMException("full", "QuotaExceededError");
      setItem(k, v);
    });

    expect(() =>
      restoreStorage({ first: "x", huge: "y", savedServers: "[]" }),
    ).toThrow("full");
    expect(localStorage.getItem("savedServers")).toBe('["mine"]');
    expect(localStorage.getItem("drafts")).toBe("{}");
    expect(localStorage.getItem("first")).toBeNull();
  });

  it("leaves the unsent drafts out of the snapshot", () => {
    localStorage.setItem("savedServers", entries.savedServers);
    localStorage.setItem(
      "drafts",
      JSON.stringify({ s1: { "#chan": { text: "private words", at: 1 } } }),
    );
    expect(snapshotStorage()).toEqual({ savedServers: entries.savedServers });
  });

  it("names the file by the day it was made", () => {
    expect(backupFileName(new Date("2026-11-03T10:00:00Z"))).toBe(
      "obby-backup-2026-11-03.json",
    );
  });
});
