import { describe, expect, test } from "vitest";
import {
  decodeStoredPassword,
  encodeStoredPassword,
} from "../../../src/lib/sasl/storedPassword";

describe("stored passwords", () => {
  test.each(["secret", "pässwörd", "пароль€", "密码🔑", "pass word"])(
    "reads back %s as typed",
    (password) => {
      expect(decodeStoredPassword(encodeStoredPassword(password))).toBe(
        password,
      );
    },
  );

  test("keeps a leading byte order mark", () => {
    const password = "\uFEFFsecret";
    expect(decodeStoredPassword(encodeStoredPassword(password))).toBe(password);
  });

  test("reads back a Latin-1 password saved without the UTF-8 marker", () => {
    expect(decodeStoredPassword(btoa("pässwörd"))).toBe("pässwörd");
    expect(decodeStoredPassword("c2VjcmV0")).toBe("secret");
  });
});
