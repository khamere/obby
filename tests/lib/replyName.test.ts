import { describe, expect, it } from "vitest";
import { replyNameFor, withReplyName } from "../../src/lib/replyName";
import type { Message } from "../../src/types";

const line = (fields: Partial<Message>) => fields as Message;

const mara = line({ userId: "mara", bridgedVia: "Bot", msgid: "m1" });
const bob = line({ userId: "bob", msgid: "m2" });
const tobias = line({
  userId: "(Tobias)",
  displayNick: "Tobias",
  bridgedVia: "web",
  msgid: "m3",
});

describe("the name a reply starts with", () => {
  it("is none without a reply target", () => {
    expect(replyNameFor(null, "me")).toBeNull();
  });

  it("is the site name of a bridged person, with or without a message id", () => {
    expect(replyNameFor(mara, "me")).toBe("mara");
    expect(
      replyNameFor(line({ userId: "mara", bridgedVia: "Bot" }), "me"),
    ).toBe("mara");
  });

  it("is none for an IRC user whose line has a message id, and the nick without one", () => {
    expect(replyNameFor(bob, "me")).toBeNull();
    expect(replyNameFor(line({ userId: "bob" }), "me")).toBe("bob");
  });

  it("is the real nick of a web user who joined under a wrapped nick", () => {
    expect(replyNameFor(tobias, "me")).toBe("(Tobias)");
  });

  it.each(["+channel-context", "+draft/channel-context"])(
    "is none for a whisper tagged %s",
    (tag) => {
      expect(
        replyNameFor(line({ userId: "bob", tags: { [tag]: "#lobby" } }), "me"),
      ).toBeNull();
    },
  );

  it("is none for our own nick in any case", () => {
    expect(replyNameFor(line({ userId: "Me" }), "me")).toBeNull();
    expect(
      replyNameFor(
        line({ userId: "ME", bridgedVia: "Bot", msgid: "m4" }),
        "me",
      ),
    ).toBeNull();
  });

  it("is the nick when our own nick is unknown", () => {
    expect(replyNameFor(line({ userId: "me" }))).toBe("me");
  });

  it("leaves out control characters, and is none when nothing else is left", () => {
    expect(
      replyNameFor(line({ userId: "\u0001DCC", bridgedVia: "Bot" }), "me"),
    ).toBe("DCC");
    expect(
      replyNameFor(line({ userId: "ma\u0000ra", bridgedVia: "Bot" }), "me"),
    ).toBe("mara");
    expect(
      replyNameFor(line({ userId: "\u0001", bridgedVia: "Bot" }), "me"),
    ).toBeNull();
  });

  it("is none for a line that names no sender", () => {
    expect(replyNameFor(line({ msgid: "m5" }), "me")).toBeNull();
    expect(replyNameFor(line({ bridgedVia: "Bot" }), "me")).toBeNull();
  });
});

describe("the text of a reply to a bridged person", () => {
  it.each(["thanks", "  thanks", "\nthanks"])(
    "starts %j with the name",
    (text) => {
      expect(withReplyName(text, mara, "me")).toBe("mara: thanks");
    },
  );

  it("names the person on the first line only", () => {
    expect(withReplyName("one\ntwo", mara, "me")).toBe("mara: one\ntwo");
  });

  it.each([
    "mara: thanks",
    "Mara, thanks",
    "@mara thanks",
    "MARA thanks",
    "mara's right",
    "  mara: thanks",
    "\u000304m\u000307a\u000308r\u000309a\u0003 hi",
  ])("stays as typed when it opens with the name: %j", (text) => {
    expect(withReplyName(text, mara, "me")).toBe(text);
  });

  it("gets the name when the text opens with a longer word", () => {
    expect(withReplyName("maran is here", mara, "me")).toBe(
      "mara: maran is here",
    );
  });

  it("gets the name when the text opens with a longer word in any script", () => {
    const ann = line({ userId: "Ann", bridgedVia: "Bot", msgid: "m6" });
    expect(withReplyName("Année prochaine", ann, "me")).toBe(
      "Ann: Année prochaine",
    );
    expect(withReplyName("@Ann merci", ann, "me")).toBe("@Ann merci");
    expect(withReplyName("Ann: merci", ann, "me")).toBe("Ann: merci");
  });

  it("gets the name when the name only comes later in the text", () => {
    expect(withReplyName("thanks mara", mara, "me")).toBe("mara: thanks mara");
  });

  it.each(["```js\nconst a = 1;\n```", "~~~\nconst a = 1;\n~~~"])(
    "puts the name on a line of its own above a code block: %j",
    (text) => {
      expect(withReplyName(text, mara, "me")).toBe(`mara:\n${text}`);
    },
  );

  it("keeps a one-line code span on the line with the name", () => {
    expect(withReplyName("```code```", mara, "me")).toBe("mara: ```code```");
  });

  it("stays as typed without a target and for an IRC user's line with a message id", () => {
    expect(withReplyName("thanks", null, "me")).toBe("thanks");
    expect(withReplyName("thanks", bob, "me")).toBe("thanks");
  });
});

describe("the text of a reply to a web user under a wrapped nick", () => {
  it("starts with the real nick", () => {
    expect(withReplyName("hi", tobias, "me")).toBe("(Tobias): hi");
  });

  it.each(["(Tobias): hi", "Tobias: hi"])(
    "stays as typed when it opens with the real nick or the shown name: %j",
    (text) => {
      expect(withReplyName(text, tobias, "me")).toBe(text);
    },
  );
});
