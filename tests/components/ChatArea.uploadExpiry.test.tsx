import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ChatArea } from "../../src/components/layout/ChatArea";
import { resetDraftsForTests } from "../../src/lib/drafts";
import ircClient from "../../src/lib/ircClient";
import { uploadFileTokenless } from "../../src/lib/mediaUpload";
import {
  setUserFilehost,
  type UploadExpiry,
  uploadToUserFilehost,
} from "../../src/lib/userFilehost";
import useStore from "../../src/store";
import type { Channel, Server } from "../../src/types";
import { defaultUIExtensions } from "../fixtures/uiState";

vi.mock("@tauri-apps/plugin-os", () => ({
  platform: vi.fn().mockResolvedValue("linux"),
}));

const input = vi.hoisted(() => ({ isTouch: false }));
vi.mock("../../src/hooks/useIsTouchInput", () => ({
  useIsTouchInput: () => input.isTouch,
}));

vi.mock("../../src/lib/userFilehost", async (original) => ({
  ...(await original<typeof import("../../src/lib/userFilehost")>()),
  uploadToUserFilehost: vi.fn(async () => "https://files.example/u/a.png"),
}));

const posture = vi.hoisted(() => ({
  value: "plain" as "plain" | "unencryptable",
}));
vi.mock("../../src/store/handlers/e2eeOutbound", async (original) => ({
  ...(await original<typeof import("../../src/store/handlers/e2eeOutbound")>()),
  pmEncryptionPosture: () => posture.value,
  routeOutgoingPM: () => "none",
}));

vi.mock("../../src/lib/mediaUpload", async (original) => ({
  ...(await original<typeof import("../../src/lib/mediaUpload")>()),
  fetchUploadInfo: vi.fn(async () => null),
  uploadFileTokenless: vi.fn(async () => "https://net.example/u/a.png"),
}));

const general = {
  id: "channel1",
  name: "#general",
  isPrivate: false,
  serverId: "server1",
  unreadCount: 0,
  isMentioned: false,
  messages: [],
  users: [],
} as Channel;
const random = { ...general, id: "channel2", name: "#random" } as Channel;

const server = {
  id: "server1",
  name: "Test Server",
  host: "irc.test.com",
  port: 6667,
  channels: [general, random],
  privateChats: [],
  isConnected: true,
  users: [],
} as Server;

const ownHost = (expiry: UploadExpiry, perUpload: boolean) =>
  setUserFilehost({
    url: "https://files.example",
    token: "",
    expiry,
    perUpload,
  });

const selectChannel = (id: string) =>
  act(() =>
    useStore.setState((state) => ({
      ui: {
        ...state.ui,
        perServerSelections: {
          server1: { selectedChannelId: id, selectedPrivateChatId: null },
        },
      },
    })),
  );

const box = () => screen.getByRole("textbox") as HTMLTextAreaElement;
const picker = () =>
  screen.getByRole("combobox", { name: "Expires" }) as HTMLSelectElement;
const queryPicker = () => screen.queryByRole("combobox", { name: "Expires" });

const attach = () =>
  fireEvent.paste(box(), {
    clipboardData: {
      files: [new File(["png"], "shot.png", { type: "image/png" })],
    },
  });
const pick = (value: UploadExpiry) =>
  fireEvent.change(picker(), { target: { value } });
const send = () => fireEvent.keyDown(box(), { key: "Enter", code: "Enter" });

const uploadedWith = (call: number) =>
  vi.mocked(uploadToUserFilehost).mock.calls[call][1].expiry;

describe("choosing the expiry beside the waiting files", () => {
  beforeEach(() => {
    vi.spyOn(ircClient, "sendRaw").mockImplementation(() => {});
    vi.mocked(uploadToUserFilehost).mockClear();
    vi.mocked(uploadFileTokenless).mockClear();
    useStore.setState((state) => ({
      servers: [server],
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
    setUserFilehost({ url: "", token: "", expiry: "" });
    resetDraftsForTests();
    input.isTouch = false;
    posture.value = "plain";
    vi.restoreAllMocks();
  });

  const renderChat = () =>
    render(<ChatArea onToggleChanList={() => {}} isChanListVisible={true} />);

  it("starts at the saved expiry and uploads with the one picked", async () => {
    ownHost("1d", true);
    renderChat();
    expect(queryPicker()).toBeNull();
    attach();
    expect(picker().value).toBe("1d");
    expect(picker().selectedOptions[0]?.textContent).toBe("24 hours");
    pick("1h");
    send();
    await waitFor(() => expect(uploadToUserFilehost).toHaveBeenCalledTimes(1));
    expect(uploadedWith(0)).toBe("1h");
  });

  it("starts the next message's files at the saved expiry again", async () => {
    ownHost("1d", true);
    renderChat();
    attach();
    pick("");
    send();
    await waitFor(() => expect(uploadToUserFilehost).toHaveBeenCalledTimes(1));
    expect(uploadedWith(0)).toBe("");
    await waitFor(() => expect(queryPicker()).toBeNull());
    attach();
    expect(picker().value).toBe("1d");
  });

  it("keeps each chat's own pick while files wait there", async () => {
    ownHost("1d", true);
    renderChat();
    attach();
    pick("1h");
    selectChannel("channel2");
    expect(queryPicker()).toBeNull();
    attach();
    expect(picker().value).toBe("1d");
    pick("7d");
    selectChannel("channel1");
    expect(picker().value).toBe("1h");
    send();
    await waitFor(() => expect(uploadToUserFilehost).toHaveBeenCalledTimes(1));
    expect(uploadedWith(0)).toBe("1h");
    selectChannel("channel2");
    expect(picker().value).toBe("7d");
  });

  it("goes back to the saved expiry when the files are cleared without sending", () => {
    ownHost("7d", true);
    renderChat();
    attach();
    pick("1h");
    fireEvent.keyDown(box(), { key: "Escape" });
    expect(queryPicker()).toBeNull();
    attach();
    expect(picker().value).toBe("7d");
    pick("1h");
    fireEvent.click(screen.getByRole("button", { name: "Remove attachment" }));
    attach();
    expect(picker().value).toBe("7d");
  });

  it("keeps the pick when a failed upload hands the files back", async () => {
    ownHost("1d", true);
    vi.mocked(uploadToUserFilehost).mockRejectedValueOnce("host said no");
    renderChat();
    attach();
    pick("1h");
    send();
    await waitFor(() => expect(uploadToUserFilehost).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(queryPicker()).not.toBeNull());
    expect(picker().value).toBe("1h");
    send();
    await waitFor(() => expect(uploadToUserFilehost).toHaveBeenCalledTimes(2));
    expect(uploadedWith(1)).toBe("1h");
  });

  it("leaves the pick of newer waiting files alone when a failed upload comes back", async () => {
    ownHost("1d", true);
    let fail: (reason: string) => void = () => {};
    vi.mocked(uploadToUserFilehost).mockImplementationOnce(
      () =>
        new Promise<string>((_, reject) => {
          fail = reject;
        }),
    );
    renderChat();
    attach();
    pick("7d");
    send();
    await waitFor(() => expect(uploadToUserFilehost).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(queryPicker()).toBeNull());
    attach();
    expect(picker().value).toBe("1d");
    await act(async () => fail("host said no"));
    await waitFor(() =>
      expect(
        screen.getAllByRole("button", { name: "Remove attachment" }),
      ).toHaveLength(2),
    );
    expect(picker().value).toBe("1d");
  });

  it("shows nothing new and uploads with the saved expiry when it is the same for every upload", async () => {
    ownHost("1d", false);
    renderChat();
    attach();
    expect(queryPicker()).toBeNull();
    send();
    await waitFor(() => expect(uploadToUserFilehost).toHaveBeenCalledTimes(1));
    expect(uploadedWith(0)).toBeUndefined();
    expect(vi.mocked(uploadToUserFilehost).mock.calls[0][1].host.expiry).toBe(
      "1d",
    );
  });

  it("hides the pick and sends to the network's host once the own host is removed", async () => {
    useStore.setState({
      servers: [{ ...server, fileHosts: ["https://net.example/upload"] }],
    });
    ownHost("1d", true);
    renderChat();
    attach();
    pick("1h");
    act(() => setUserFilehost({ url: "", token: "", expiry: "" }));
    expect(queryPicker()).toBeNull();
    send();
    await waitFor(() => expect(uploadFileTokenless).toHaveBeenCalledTimes(1));
    expect(uploadToUserFilehost).not.toHaveBeenCalled();
  });

  it("uploads files held for the unencrypted-upload confirm with the pick", async () => {
    const bob = {
      id: "pc1",
      username: "bob",
      serverId: "server1",
      unreadCount: 0,
      isMentioned: false,
      isOnline: true,
    };
    useStore.setState((state) => ({
      servers: [{ ...server, privateChats: [bob] } as Server],
      ui: {
        ...state.ui,
        perServerSelections: {
          server1: { selectedChannelId: null, selectedPrivateChatId: "pc1" },
        },
      },
    }));
    posture.value = "unencryptable";
    ownHost("1d", true);
    renderChat();
    attach();
    pick("1h");
    send();
    fireEvent.click(
      await screen.findByRole("button", { name: "Send unencrypted" }),
    );
    await waitFor(() => expect(uploadToUserFilehost).toHaveBeenCalledTimes(1));
    expect(uploadedWith(0)).toBe("1h");
  });

  it("gives the pick a full touch target on touch input", () => {
    input.isTouch = true;
    ownHost("", true);
    renderChat();
    attach();
    expect(picker()).toHaveClass("min-h-11");
  });
});
