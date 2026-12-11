export type RealtimeEventHandler = (event: Record<string, unknown>) => void;

class PeerGroupRealtimeClient {
  private ws: WebSocket | null = null;
  private listeners = new Set<RealtimeEventHandler>();
  private identity: { userId: string; userName: string; userPhotoUrl: string } | null =
    null;
  private reconnectTimer: number | null = null;
  private intentionallyClosed = false;

  connect(identity: { userId: string; userName: string; userPhotoUrl: string }) {
    this.identity = identity;
    this.intentionallyClosed = false;

    if (
      this.ws &&
      (this.ws.readyState === WebSocket.OPEN ||
        this.ws.readyState === WebSocket.CONNECTING)
    ) {
      if (this.ws.readyState === WebSocket.OPEN) {
        this.send({ type: 'auth:identify', ...identity });
      }
      return;
    }

    const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const url = `${protocol}//${window.location.host}/ws`;

    try {
      const socket = new WebSocket(url);
      this.ws = socket;

      socket.addEventListener('open', () => {
        if (this.identity) {
          this.send({ type: 'auth:identify', ...this.identity });
        }
      });

      socket.addEventListener('message', (msgEvent) => {
        try {
          const parsed = JSON.parse(String(msgEvent.data)) as Record<
            string,
            unknown
          >;
          for (const handler of this.listeners) {
            handler(parsed);
          }
        } catch {
          // Ignore malformed frame
        }
      });

      socket.addEventListener('close', () => {
        this.ws = null;
        if (!this.intentionallyClosed && this.identity) {
          if (this.reconnectTimer !== null) {
            window.clearTimeout(this.reconnectTimer);
          }
          this.reconnectTimer = window.setTimeout(() => {
            if (this.identity && !this.intentionallyClosed) {
              this.connect(this.identity);
            }
          }, 2500);
        }
      });
    } catch {
      // Ignore connection startup errors in offline mode
    }
  }

  disconnect() {
    this.intentionallyClosed = true;
    this.identity = null;
    if (this.reconnectTimer !== null) {
      window.clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    if (this.ws) {
      try {
        this.ws.close();
      } catch {
        // Ignore
      }
      this.ws = null;
    }
  }

  send(payload: Record<string, unknown>) {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify(payload));
    }
  }

  subscribe(handler: RealtimeEventHandler): () => void {
    this.listeners.add(handler);
    return () => {
      this.listeners.delete(handler);
    };
  }
}

export const realtimeClient = new PeerGroupRealtimeClient();
