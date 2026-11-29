import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ChatArea } from "../../src/components/layout/ChatArea";
import { waitForAuthToken } from "../../src/lib/authToken";
import { getDraft, resetDraftsForTests } from "../../src/lib/drafts";
import ircClient from "../../src/lib/ircClient";
import { parseMessageTags } from "../../src/lib/ircUtils";
import { fetchUploadInfo, uploadFile } from "../../src/lib/mediaUpload";
import {
  setUserFilehost,
  uploadToUserFilehost,
} from "../../src/lib/userFilehost";
import useStore from "../../src/store";
import type { Channel, Message, Server } from "../../src/types";
import { defaultUIExtensions } from "../fixtures/uiState";

vi.mock("@tauri-apps/plugin-os", () => ({
  platform: vi.fn().mockResolvedValue("linux"),
}));

const link = "https://files.example/u/note.txt";

vi.mock("../../src/lib/userFilehost", async (original) => ({
  ...(await original<typeof import("../../src/lib/userFilehost")>()),
  uploadToUserFilehost: vi.fn(async () => link),
}));

vi.mock("../../src/lib/authToken", () => ({ waitForAuthToken: vi.fn() }));
vi.mock("../../src/lib/mediaUpload", async (original) => ({
  ...(await original<typeof import("../../src/lib/mediaUpload")>()),
  fetchUploadInfo: vi.fn(async () => null),
  uploadFile: vi.fn(async () => "https://files.example/uploads/note.txt"),
}));

// Drafts outlive the component, so each test starts without the last one's text.
afterEach(resetDraftsForTests);

const channel = {
  id: "channel1",
  name: "#general",
  isPrivate: false,
  serverId: "server1",
  unreadCount: 0,
  isMentioned: false,
  messages: [],
  users: [],
} as Channel;

const server = {
  id: "server1",
  name: "Test Server",
  host: "irc.test.com",
  port: 6667,
  channels: [channel],
  privateChats: [],
  isConnected: true,
  users: [],
} as Server;

const replied = {
  id: "m1",
  msgid: "id;1 x",
  type: "message",
  content: "the message we answer",
  timestamp: new Date(),
  userId: "alice",
  channelId: "channel1",
  serverId: "server1",
  reactions: [],
  replyMessage: null,
  mentioned: [],
} as Message;

// The link exists only once the host has answered, so the caption and the link
// leave together after the upload, on a path of their own.
describe("a file sent from the composer", () => {
  let sent: string[];

  beforeEach(() => {
    sent = [];
    setUserFilehost({ url: "https://files.example", token: "", expiry: "" });
    vi.spyOn(ircClient, "sendRaw").mockImplementation((_, line) => {
      if (!/^@\+typing=\S+ TAGMSG /.test(line)) sent.push(line);
    });
    useStore.setState((state) => ({
      servers: [server],
      currentUser: { id: "user1", username: "tester", isOnline: true },
      replyTargets: {},
      messages: { "server1-channel1": [replied] },
      typingUsers: {},
      ui: {
        ...state.ui,
        ...defaultUIExtensions,
        selectedServerId: "server1",
        perServerSelections: {
          server1: {
            selectedChannelId: "channel1",
            selectedPrivateChatId: null,
          },
        },
      },
    }));
  });

  afterEach(() => {
    setUserFilehost({ url: "", token: "", expiry: "" });
    vi.restoreAllMocks();
  });

  async function sendFile(
    caption: string,
    capabilities: string[],
    onReplyPicked?: () => void,
  ) {
    vi.spyOn(ircClient, "hasCapability").mockImplementation((_, cap) =>
      capabilities.includes(cap),
    );
    render(<ChatArea onToggleChanList={() => {}} isChanListVisible={true} />);
    const input = screen.getByPlaceholderText(/Message #general/i);
    fireEvent.paste(input, {
      clipboardData: {
        files: [new File(["hello"], "note.txt", { type: "text/plain" })],
      },
    });
    fireEvent.keyDown(input, { key: "ArrowUp", ctrlKey: true });
    onReplyPicked?.();
    fireEvent.change(input, { target: { value: caption } });
    fireEvent.keyDown(input, { key: "Enter", code: "Enter" });
    await waitFor(() => expect(sent.length).toBeGreaterThan(0));
  }

  const replyTags = (line: string) =>
    parseMessageTags(line.slice(0, line.indexOf(" ")));
  const answersTheMessage = { "+reply": "id;1 x", "+draft/reply": "id;1 x" };

  it("posts a one-line caption and the link as one tagged message", async () => {
    await sendFile("see this", []);

    expect(sent).toHaveLength(1);
    expect(replyTags(sent[0])).toEqual(answersTheMessage);
    expect(sent[0].endsWith(` PRIVMSG #general :see this ${link}`)).toBe(true);
  });

  it("posts every line of a caption and the link in one batch", async () => {
    await sendFile("see this\nand that", ["draft/multiline"]);

    expect(sent).toHaveLength(4);
    const batch = /BATCH \+(\S+) draft\/multiline #general$/.exec(sent[0])?.[1];
    expect(replyTags(sent[0])).toEqual(answersTheMessage);
    expect(sent.slice(1)).toEqual([
      `@batch=${batch} PRIVMSG #general :see this`,
      `@batch=${batch} PRIVMSG #general :and that ${link}`,
      `BATCH -${batch}`,
    ]);
  });

  it("posts every line of a caption and the link without batches", async () => {
    useStore.setState((state) => ({
      globalSettings: {
        ...state.globalSettings,
        autoFallbackToSingleLine: false,
      },
    }));

    await sendFile("see this\nand that", []);

    expect(sent.map((line) => line.slice(line.indexOf(" ") + 1))).toEqual([
      "PRIVMSG #general :see this",
      `PRIVMSG #general :and that ${link}`,
    ]);
    for (const line of sent) expect(replyTags(line)).toEqual(answersTheMessage);
    useStore.setState((state) => ({
      globalSettings: {
        ...state.globalSettings,
        autoFallbackToSingleLine: true,
      },
    }));
  });

  it("uploads with the expiry saved for the user's own host", async () => {
    setUserFilehost({ url: "https://files.example", token: "", expiry: "1d" });
    vi.mocked(uploadToUserFilehost).mockClear();
    await sendFile("see this", []);

    expect(uploadToUserFilehost).toHaveBeenCalledTimes(1);
    expect(vi.mocked(uploadToUserFilehost).mock.calls[0][1].host.expiry).toBe(
      "1d",
    );
  });

  describe("in reply to a bridged person", () => {
    const sentAs = () => document.querySelector("[data-reply-sent-as]");
    const withNames = (nameInReplies: boolean) =>
      useStore.setState((state) => ({
        globalSettings: { ...state.globalSettings, nameInReplies },
      }));

    beforeEach(() => {
      useStore.setState({
        messages: {
          "server1-channel1": [
            { ...replied, userId: "mara", bridgedVia: "Bot" },
          ],
        },
      });
    });

    afterEach(() => withNames(true));

    it("says so above the message box and starts the caption with the name", async () => {
      await sendFile("look", [], () =>
        expect(sentAs()).toHaveTextContent("Sent as mara: …"),
      );

      expect(sent).toHaveLength(1);
      expect(replyTags(sent[0])).toEqual(answersTheMessage);
      expect(sent[0].endsWith(` PRIVMSG #general :mara: look ${link}`)).toBe(
        true,
      );
    });

    it("posts the caption as typed when the setting is off", async () => {
      withNames(false);
      await sendFile("look", [], () => expect(sentAs()).toBeNull());

      expect(sent).toHaveLength(1);
      expect(replyTags(sent[0])).toEqual(answersTheMessage);
      expect(sent[0].endsWith(` PRIVMSG #general :look ${link}`)).toBe(true);
    });
  });

  it("runs a typed command on its text alone and keeps the file attached", () => {
    vi.spyOn(ircClient, "isSocketOpen").mockReturnValue(true);
    vi.mocked(uploadToUserFilehost).mockClear();
    render(<ChatArea onToggleChanList={() => {}} isChanListVisible={true} />);
    const input = screen.getByPlaceholderText(/Message #general/i);
    fireEvent.paste(input, {
      clipboardData: {
        files: [new File(["hello"], "note.txt", { type: "text/plain" })],
      },
    });
    fireEvent.change(input, { target: { value: "/raw PING x" } });
    fireEvent.keyDown(input, { key: "Enter", code: "Enter" });

    expect(sent).toEqual(["PING x"]);
    expect(uploadToUserFilehost).not.toHaveBeenCalled();
    expect(screen.getByTestId("attachment-tray")).toBeInTheDocument();
    expect(input).toHaveValue("");
  });
});

// The server's file host hands out a token per upload, and without one the
// upload never starts.
describe("a file whose upload never starts", () => {
  const other = { ...channel, id: "channel2", name: "#random" } as Channel;
  let refuseToken: () => void;

  const selectChannel = (id: string) =>
    useStore.setState((state) => ({
      ui: {
        ...state.ui,
        perServerSelections: {
          server1: { selectedChannelId: id, selectedPrivateChatId: null },
        },
      },
    }));

  beforeEach(() => {
    setUserFilehost({ url: "", token: "", expiry: "" });
    vi.spyOn(ircClient, "sendRaw").mockImplementation(() => {});
    vi.spyOn(ircClient, "requestToken").mockImplementation(() => {});
    vi.mocked(waitForAuthToken).mockImplementation(
      () =>
        new Promise((resolve) => {
          refuseToken = () => resolve(null);
        }),
    );
    useStore.setState((state) => ({
      servers: [
        {
          ...server,
          filehost: "https://files.example",
          channels: [channel, other],
        },
      ],
      currentUser: { id: "user1", username: "tester", isOnline: true },
      messages: {},
      typingUsers: {},
      replyTargets: {},
      ui: {
        ...state.ui,
        ...defaultUIExtensions,
        selectedServerId: "server1",
        perServerSelections: {
          server1: {
            selectedChannelId: "channel1",
            selectedPrivateChatId: null,
          },
        },
      },
    }));
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  async function sendFileWithCaption() {
    render(<ChatArea onToggleChanList={() => {}} isChanListVisible={true} />);
    const input = screen.getByPlaceholderText(/Message #general/i);
    fireEvent.paste(input, {
      clipboardData: {
        files: [new File(["hello"], "note.txt", { type: "text/plain" })],
      },
    });
    fireEvent.change(input, { target: { value: "see this" } });
    fireEvent.keyDown(input, { key: "Enter", code: "Enter" });
    expect(input).toHaveValue("");
    expect(getDraft("server1", "#general")).toBe("");
    await waitFor(() => expect(waitForAuthToken).toHaveBeenCalled());
  }

  it("hands the caption back to the message box when its chat is still open", async () => {
    await sendFileWithCaption();
    await act(async () => refuseToken());
    expect(screen.getByPlaceholderText(/Message #general/i)).toHaveValue(
      "see this",
    );
    expect(getDraft("server1", "#general")).toBe("see this");
  });

  it("hands the caption back to the chat it was written in after another chat was opened", async () => {
    await sendFileWithCaption();
    act(() => selectChannel("channel2"));
    await act(async () => refuseToken());

    expect(screen.getByPlaceholderText(/Message #random/i)).toHaveValue("");
    expect(getDraft("server1", "#random")).toBe("");
    expect(getDraft("server1", "#general")).toBe("see this");

    act(() => selectChannel("channel1"));
    expect(screen.getByPlaceholderText(/Message #general/i)).toHaveValue(
      "see this",
    );
  });

  it("hands its reply back to the chat it was written in, not the chat opened meanwhile", async () => {
    useStore.setState({
      messages: {
        "server1-channel1": [{ ...replied, userId: "mara", bridgedVia: "Bot" }],
      },
    });
    render(<ChatArea onToggleChanList={() => {}} isChanListVisible={true} />);
    const input = screen.getByPlaceholderText(/Message #general/i);
    fireEvent.paste(input, {
      clipboardData: {
        files: [new File(["hello"], "note.txt", { type: "text/plain" })],
      },
    });
    fireEvent.keyDown(input, { key: "ArrowUp", ctrlKey: true });
    expect(document.querySelector("[data-reply-sent-as]")).not.toBeNull();
    fireEvent.change(input, { target: { value: "see this" } });
    fireEvent.keyDown(input, { key: "Enter", code: "Enter" });
    await waitFor(() => expect(waitForAuthToken).toHaveBeenCalled());

    act(() => selectChannel("channel2"));
    await act(async () => refuseToken());

    expect(screen.getByPlaceholderText(/Message #random/i)).toBeInTheDocument();
    expect(document.querySelector("[data-reply-sent-as]")).toBeNull();
    expect(screen.queryByLabelText("Cancel reply")).toBeNull();

    act(() => selectChannel("channel1"));
    expect(screen.getByLabelText("Cancel reply")).toBeInTheDocument();
  });
});

// Without a host there is nowhere to send a file, so the user is told where to
// add one instead of the file vanishing.
describe("a file pasted or dropped with no file host", () => {
  beforeEach(() => {
    setUserFilehost({ url: "", token: "", expiry: "" });
    vi.spyOn(ircClient, "sendRaw").mockImplementation(() => {});
    useStore.setState((state) => ({
      servers: [server],
      currentUser: { id: "user1", username: "tester", isOnline: true },
      messages: {},
      typingUsers: {},
      ui: {
        ...state.ui,
        ...defaultUIExtensions,
        selectedServerId: "server1",
        perServerSelections: {
          server1: {
            selectedChannelId: "channel1",
            selectedPrivateChatId: null,
          },
        },
      },
    }));
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  const noHostNotice = /This network has no file host/;

  it("says where to add a host when a file is pasted into the message box", () => {
    render(<ChatArea onToggleChanList={() => {}} isChanListVisible={true} />);
    const input = screen.getByPlaceholderText(/Message #general/i);
    fireEvent.paste(input, {
      clipboardData: {
        files: [new File(["x"], "shot.png", { type: "image/png" })],
      },
    });

    expect(screen.getByText(noHostNotice)).toBeInTheDocument();
    expect(screen.getByText("shot.png")).toBeInTheDocument();
    expect(screen.queryByTestId("attachment-tray")).toBeNull();
  });

  // Office apps put a picture of copied cells or text beside the text itself.
  const pasteWithText = (text: string) => {
    render(<ChatArea onToggleChanList={() => {}} isChanListVisible={true} />);
    const input = screen.getByPlaceholderText(/Message #general/i);
    return fireEvent.paste(input, {
      clipboardData: {
        files: [new File(["x"], "shot.png", { type: "image/png" })],
        types: ["text/plain", "Files"],
        getData: (type: string) => (type === "text/plain" ? text : ""),
      },
    });
  };

  it("pastes the text when the clipboard also carries it", () => {
    expect(pasteWithText("cell A1\tcell B1")).toBe(true);
    expect(screen.queryByText(noHostNotice)).toBeNull();
  });

  // A file manager puts the copied file's path beside the file.
  it("says where to add a host when the text is only the file's path", () => {
    expect(pasteWithText("/media/pictures/shot.png")).toBe(false);
    expect(screen.getByText(noHostNotice)).toBeInTheDocument();
  });

  it("keeps a dropped file from replacing the app and says where to add a host", () => {
    render(<ChatArea onToggleChanList={() => {}} isChanListVisible={true} />);
    const drop = new Event("drop", { bubbles: true, cancelable: true });
    Object.defineProperty(drop, "dataTransfer", {
      value: {
        files: [new File(["x"], "shot.png", { type: "image/png" })],
        types: ["Files"],
      },
    });
    act(() => {
      window.dispatchEvent(drop);
    });

    expect(drop.defaultPrevented).toBe(true);
    expect(screen.getByText(noHostNotice)).toBeInTheDocument();
    expect(screen.queryByTestId("attachment-tray")).toBeNull();
  });

  it("says where to add a host when several files are dropped at once", () => {
    render(<ChatArea onToggleChanList={() => {}} isChanListVisible={true} />);
    const drop = new Event("drop", { bubbles: true, cancelable: true });
    Object.defineProperty(drop, "dataTransfer", {
      value: {
        files: [
          new File(["x"], "a.png", { type: "image/png" }),
          new File(["y"], "b.png", { type: "image/png" }),
        ],
        types: ["Files"],
      },
    });
    act(() => {
      window.dispatchEvent(drop);
    });

    expect(screen.getAllByText(noHostNotice)).toHaveLength(1);
  });

  it("does not offer to attach a dragged file", () => {
    render(<ChatArea onToggleChanList={() => {}} isChanListVisible={true} />);
    const enter = new Event("dragenter", { bubbles: true, cancelable: true });
    Object.defineProperty(enter, "dataTransfer", {
      value: { files: [], types: ["Files"] },
    });
    act(() => {
      window.dispatchEvent(enter);
    });

    expect(screen.queryByText("Drop files to attach")).toBeNull();
  });
});

// The upload form depends on whether the host published its policy, so the
// policy fetched for the batch travels with each file.
describe("a file sent to the network's token file host", () => {
  const policy = {
    max_size: 0,
    allowed_extensions: [],
    scanning_enabled: false,
  };

  beforeEach(() => {
    setUserFilehost({ url: "", token: "", expiry: "" });
    vi.spyOn(ircClient, "sendRaw").mockImplementation(() => {});
    vi.spyOn(ircClient, "requestToken").mockImplementation(() => {});
    vi.mocked(waitForAuthToken).mockResolvedValue("token");
    vi.mocked(fetchUploadInfo).mockResolvedValue(policy);
    useStore.setState((state) => ({
      servers: [{ ...server, filehost: "https://files.example" }],
      currentUser: { id: "user1", username: "tester", isOnline: true },
      messages: {},
      typingUsers: {},
      ui: {
        ...state.ui,
        ...defaultUIExtensions,
        selectedServerId: "server1",
        perServerSelections: {
          server1: {
            selectedChannelId: "channel1",
            selectedPrivateChatId: null,
          },
        },
      },
    }));
  });

  afterEach(() => {
    vi.mocked(fetchUploadInfo).mockResolvedValue(null);
    vi.mocked(uploadFile).mockClear();
    vi.restoreAllMocks();
  });

  it("uploads with the host's published policy", async () => {
    render(<ChatArea onToggleChanList={() => {}} isChanListVisible={true} />);
    const input = screen.getByPlaceholderText(/Message #general/i);
    fireEvent.paste(input, {
      clipboardData: {
        files: [new File(["hello"], "note.txt", { type: "text/plain" })],
      },
    });
    fireEvent.keyDown(input, { key: "Enter", code: "Enter" });

    await waitFor(() => expect(uploadFile).toHaveBeenCalled());
    expect(vi.mocked(uploadFile).mock.calls[0][1].info).toEqual(policy);
  });

  it("uploads with the policy it re-checked a refused file against", async () => {
    vi.mocked(fetchUploadInfo).mockImplementation(async (_, options) =>
      options?.refresh ? null : { ...policy, allowed_extensions: [".png"] },
    );
    render(<ChatArea onToggleChanList={() => {}} isChanListVisible={true} />);
    const input = screen.getByPlaceholderText(/Message #general/i);
    fireEvent.paste(input, {
      clipboardData: {
        files: [new File(["hello"], "note.txt", { type: "text/plain" })],
      },
    });
    fireEvent.keyDown(input, { key: "Enter", code: "Enter" });

    await waitFor(() => expect(uploadFile).toHaveBeenCalled());
    expect(vi.mocked(uploadFile).mock.calls[0][1].info).toBeNull();
  });
});
