import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MessageItem } from "../../src/components/message/MessageItem";
import { probeMediaUrl } from "../../src/lib/mediaProbe";
import type { MediaVisibilityLevel } from "../../src/lib/mediaUtils";
import useStore from "../../src/store";
import type { Channel, Message, Server } from "../../src/types";

vi.mock("../../src/lib/ircClient", () => ({
  default: {
    getCurrentUser: vi.fn(() => ({
      id: "u1",
      username: "mattf",
      isOnline: true,
    })),
    getNick: vi.fn(() => "mattf"),
    hasCapability: vi.fn(() => true),
    on: vi.fn(),
    sendRaw: vi.fn(),
  },
}));

// A call to the probe stands for a request to that host.
vi.mock("../../src/lib/mediaProbe", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../src/lib/mediaProbe")>()),
  probeMediaUrl: vi.fn(async () => ({
    type: "image",
    streamable: false,
    skipped: false,
  })),
}));

const channel: Channel = {
  id: "channel1",
  name: "#general",
  topic: "",
  isPrivate: false,
  serverId: "server1",
  unreadCount: 0,
  isMentioned: false,
  messages: [],
  users: [],
};

const server: Server = {
  id: "server1",
  name: "Test Server",
  host: "irc.test.com",
  port: 6667,
  channels: [channel],
  privateChats: [],
  isConnected: true,
  users: [],
};

const baseProps = {
  showDate: false,
  showHeader: true,
  setReplyTo: vi.fn(),
  onUsernameContextMenu: vi.fn(),
  onReactClick: vi.fn(),
  onReactionUnreact: vi.fn(),
  onOpenReactionModal: vi.fn(),
  onDirectReaction: vi.fn(),
  onRedactMessage: vi.fn(),
  serverId: "server1",
  channelId: "channel1",
};

function makeMessage(overrides: Partial<Message> = {}): Message {
  return {
    id: "m1",
    msgid: "m1",
    type: "message",
    content: "some words",
    timestamp: new Date(),
    userId: "mattf",
    channelId: "channel1",
    serverId: "server1",
    reactions: [],
    replyMessage: null,
    mentioned: [],
    ...overrides,
  };
}

beforeEach(() => {
  useStore.setState({ servers: [server] });
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("a bridged line", () => {
  it("is never styled as our own message, even under our nick", () => {
    const own = render(<MessageItem message={makeMessage()} {...baseProps} />);
    expect(
      own.container.querySelector(".flex-1.min-w-0.relative")?.className,
    ).toContain("text-discord-text-strong");
    own.unmount();

    const bridged = render(
      <MessageItem
        message={makeMessage({
          bridgedVia: "Bot",
          bridgedOriginal: "[mattf] some words",
        })}
        {...baseProps}
      />,
    );
    expect(
      bridged.container.querySelector(".flex-1.min-w-0.relative")?.className,
    ).toContain("text-discord-text-normal");
    expect(
      bridged.container.querySelector("[data-bridged='true']"),
    ).not.toBeNull();
  });

  it("shows the original line on hover without IRC formatting codes", () => {
    const { container } = render(
      <MessageItem
        message={makeMessage({
          userId: "mara",
          bridgedVia: "ChatRelay",
          bridgedOriginal: "\x0304[Chatbox]\x03 mara: some words",
        })}
        {...baseProps}
      />,
    );
    const nick = container.querySelector("span[title]");
    expect(nick?.getAttribute("title")).toBe("[Chatbox] mara: some words");
  });
});

describe("the nick hooks for scripts", () => {
  const nicks = (container: HTMLElement) =>
    [...container.querySelectorAll(".obby-message-avatar, [data-nick]")].map(
      (el) => el.getAttribute("data-nick"),
    );

  it("mark the author and the avatar with the IRC nick", () => {
    const { container } = render(
      <MessageItem message={makeMessage({ userId: "alice" })} {...baseProps} />,
    );
    expect(new Set(nicks(container))).toEqual(new Set(["alice"]));
  });

  it("mark a relayed line with the person, not the bot", () => {
    const { container } = render(
      <MessageItem
        message={makeMessage({
          userId: "mara",
          bridgedVia: "Bot",
          bridgedOriginal: "[mara] some words",
        })}
        {...baseProps}
      />,
    );
    expect(new Set(nicks(container))).toEqual(new Set(["mara"]));
  });

  it("mark a web user's line with the unwrapped name", () => {
    const { container } = render(
      <MessageItem
        message={makeMessage({
          userId: "(Tobias)",
          displayNick: "Tobias",
          bridgedVia: "web",
        })}
        {...baseProps}
      />,
    );
    expect(new Set(nicks(container))).toEqual(new Set(["Tobias"]));
  });
});

describe("a bridged line converted from BBCode", () => {
  const bridged = (content: string, original = "[mara] raw") =>
    makeMessage({
      userId: "mara",
      content,
      bridgedVia: "Bot",
      bridgedOriginal: original,
    });

  it("copies as plain text with the address visible", () => {
    const { container } = render(
      <MessageItem
        message={bridged(
          "\x0304\x02\x02hot\x03\x02\x02 page (https://example.com/a)",
        )}
        {...baseProps}
      />,
    );
    const source =
      container
        .querySelector("[data-md-source]")
        ?.getAttribute("data-md-source") ?? "";
    expect(source).toBe("hot page (https://example.com/a)");
    expect([...source].some((c) => c.charCodeAt(0) < 0x20)).toBe(false);
  });

  it("leaves the copy source of a line that is not bridged alone", () => {
    const content =
      "\x0304\x02\x02hot\x03\x02\x02 page (https://example.com/a)";
    const { container } = render(
      <MessageItem message={makeMessage({ content })} {...baseProps} />,
    );
    expect(
      container
        .querySelector("[data-md-source]")
        ?.getAttribute("data-md-source"),
    ).toBe(content);
  });

  it("opens a converted address only through the warning", () => {
    render(
      <MessageItem
        message={bridged("the page (https://example.com/a)")}
        {...baseProps}
      />,
    );
    fireEvent.click(screen.getByText("example.com/a"));
    const dialog = screen.getByRole("dialog");
    expect(dialog.textContent).toContain("https://example.com/a");
  });

  describe("media from an image tag", () => {
    const IMAGE = "https://media.example/cat.png";
    const realObserver = global.IntersectionObserver;
    const setMedia = (level: MediaVisibilityLevel, hosts: string[]) =>
      useStore.setState((state) => ({
        globalSettings: {
          ...state.globalSettings,
          mediaVisibilityLevel: level,
          mediaAllowedHosts: hosts,
        },
      }));

    beforeEach(() => {
      global.IntersectionObserver = class {
        constructor(private readonly cb: IntersectionObserverCallback) {}
        observe() {
          this.cb(
            [{ isIntersecting: true } as IntersectionObserverEntry],
            this as unknown as IntersectionObserver,
          );
        }
        disconnect() {}
        unobserve() {}
        takeRecords() {
          return [];
        }
      } as unknown as typeof IntersectionObserver;
    });

    afterEach(() => {
      global.IntersectionObserver = realObserver;
    });

    it("asks nothing of a site the user has not allowed", async () => {
      setMedia(1, []);
      const { container } = render(
        <MessageItem message={bridged(IMAGE)} {...baseProps} />,
      );
      await act(async () => {});
      expect(probeMediaUrl).not.toHaveBeenCalled();
      expect(container.querySelector("img[src^='https://media']")).toBeNull();
    });

    it("previews it once the user allows the site", async () => {
      setMedia(1, ["media.example"]);
      render(<MessageItem message={bridged(IMAGE)} {...baseProps} />);
      await waitFor(() => expect(probeMediaUrl).toHaveBeenCalledTimes(1));
      expect(vi.mocked(probeMediaUrl).mock.calls[0][0]).toBe(IMAGE);
    });

    it("asks nothing with previews off", async () => {
      setMedia(0, ["media.example"]);
      render(<MessageItem message={bridged(IMAGE)} {...baseProps} />);
      await act(async () => {});
      expect(probeMediaUrl).not.toHaveBeenCalled();
    });
  });
});
