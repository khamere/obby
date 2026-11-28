// Websocket compatible TCP socket implementation for tauri

import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { isTauri } from "./platformUtils";

export interface ISocket {
  onopen: (() => void) | null;
  onmessage: ((event: { data: string }) => void) | null;
  onerror: ((error: Error) => void) | null;
  onclose: (() => void) | null;

  send(data: string): void;
  close(): void;
  readyState: number;
}

// Errors from the native side arrive as strings, Error objects or plain
// objects; a plain object would otherwise print as "[object Object]".
function describe(error: unknown): string {
  if (error instanceof Error) return error.message;
  if (typeof error === "string") return error;
  try {
    return JSON.stringify(error);
  } catch {
    return String(error);
  }
}

export class TCPSocket implements ISocket {
  private clientId: string;
  private isConnected = false;
  private _readyState = 0; // 0: CONNECTING, 1: OPEN, 2: CLOSING, 3: CLOSED
  private unlisten?: () => void;

  public onopen: (() => void) | null = null;
  public onmessage: ((event: { data: string }) => void) | null = null;
  public onerror: ((error: Error) => void) | null = null;
  public onclose: (() => void) | null = null;

  constructor(address: string) {
    this.clientId = Math.random().toString(36).substring(2, 15);
    this._readyState = 0; // CONNECTING

    // Set up event listener for incoming messages
    listen("tcp-message", (event) => {
      const payload = event.payload as {
        id: string;
        event: {
          message?: { data: number[] };
          error?: string;
          connected?: boolean;
        };
      };

      // Only handle messages for this client
      if (payload.id !== this.clientId) return;

      if (payload.event.message) {
        // Convert byte array to string
        const data = new TextDecoder().decode(
          new Uint8Array(payload.event.message.data),
        );
        this.onmessage?.({ data });
      }

      if (payload.event.error) {
        this.onerror?.(new Error(payload.event.error));
      }

      if (payload.event.connected === false) {
        // A server that turns us away can hang up before the connect returns,
        // and a caller waiting to open hears only about a failed connect.
        if (this._readyState === 0 && !payload.event.error) {
          this.onerror?.(
            new Error("The server closed the connection before it opened"),
          );
        }
        this.isConnected = false;
        this._readyState = 3; // CLOSED
        this.onclose?.();
        this.unlisten?.();
        this.unlisten = undefined;
      }
    })
      .then((unlistenFn) => {
        this.unlisten = unlistenFn;
      })
      .catch((error: unknown) => {
        this.onerror?.(
          new Error(
            `Failed to register tcp-message listener: ${describe(error)}`,
          ),
        );
      });

    invoke("connect", { clientId: this.clientId, address })
      .then(() => {
        // The native connect runs to the end even when the socket was closed
        // or dropped meanwhile, so we close what it opened instead of opening.
        if (this._readyState !== 0) {
          if (this._readyState === 2) this.disconnectNative();
          return;
        }
        this.isConnected = true;
        this._readyState = 1; // OPEN
        // Start listening for messages
        invoke("listen", {});
        // Fire onopen AFTER isConnected is set
        this.onopen?.();
      })
      .catch((error: unknown) => {
        this._readyState = 3; // CLOSED
        this.onerror?.(new Error(`Failed to connect: ${describe(error)}`));
      });
  }

  get readyState(): number {
    return this._readyState;
  }

  send(data: string): void {
    if (!this.isConnected) {
      throw new Error("Socket is not connected");
    }

    invoke("send", { clientId: this.clientId, data }).catch(
      (error: unknown) => {
        this.onerror?.(new Error(`Failed to send data: ${describe(error)}`));
      },
    );
  }

  close(): void {
    if (this._readyState === 0) {
      this._readyState = 2; // CLOSING, finished once the connect returns
      return;
    }
    if (this.isConnected) this.disconnectNative();
  }

  private disconnectNative(): void {
    this._readyState = 2; // CLOSING
    invoke("disconnect", { clientId: this.clientId })
      .then(() => {
        this.isConnected = false;
        this._readyState = 3; // CLOSED
        this.onclose?.();
        this.unlisten?.();
        this.unlisten = undefined;
      })
      .catch((error: unknown) => {
        this.onerror?.(new Error(`Failed to disconnect: ${describe(error)}`));
      });
  }
}

export class WebSocketWrapper implements ISocket {
  private socket: WebSocket;

  public onopen: (() => void) | null = null;
  public onmessage: ((event: { data: string }) => void) | null = null;
  public onerror: ((error: Error) => void) | null = null;
  public onclose: (() => void) | null = null;

  constructor(url: string) {
    this.socket = new WebSocket(url);

    this.socket.onopen = () => {
      this.onopen?.();
    };

    this.socket.onmessage = (event) => {
      this.onmessage?.({ data: event.data });
    };

    // The browser tells a page nothing about why a WebSocket failed, so the
    // address is the only useful detail we can give.
    this.socket.onerror = () => {
      this.onerror?.(new Error(`WebSocket connection to ${url} failed`));
    };

    this.socket.onclose = () => {
      this.onclose?.();
    };
  }

  send(data: string): void {
    this.socket.send(data);
  }

  close(): void {
    this.socket.close();
  }
  get readyState(): number {
    return this.socket.readyState;
  }
}

// In the native apps every connection goes through the Rust side: a phone
// suspends the web view, and a socket held by it, as soon as the app leaves
// the screen, while a socket in the app process stays open.
export function createSocket(url: string): ISocket {
  if (url.startsWith("wss://")) {
    return isTauri() ? new TCPSocket(url) : new WebSocketWrapper(url);
  }
  if (url.startsWith("irc://") || url.startsWith("ircs://")) {
    return new TCPSocket(url);
  }
  throw new Error("Unsupported socket protocol");
}
