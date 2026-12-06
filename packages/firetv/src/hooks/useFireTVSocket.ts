import { useEffect, useState } from "react";
import { io, type Socket } from "socket.io-client";
import { WS_URL } from "../lib/constants";
import { api } from "../lib/api";
import { useAuthStore } from "../store/authStore";

/**
 * Single reconnecting socket for a signed-in TV session. The server rejects
 * unauthenticated sockets, so guests get `null` and screens fall back to polling.
 */
export function useFireTVSocket(): Socket | null {
  const signedIn = useAuthStore((s) => s.user !== null);
  const [socket, setSocket] = useState<Socket | null>(null);

  useEffect(() => {
    if (!signedIn) return;
    const s = io(WS_URL, {
      // Read the token per (re)connect — access tokens expire after 15 minutes.
      auth: (cb) => cb({ token: useAuthStore.getState().accessToken }),
      transports: ["websocket"],
      reconnection: true,
      reconnectionDelay: 2000,
      reconnectionDelayMax: 30000,
    });
    s.on("connect_error", (err) => {
      if (err.message === "unauthorized") void api.refreshAccessToken();
    });
    setSocket(s);
    return () => {
      s.disconnect();
      setSocket(null);
    };
  }, [signedIn]);

  return socket;
}
