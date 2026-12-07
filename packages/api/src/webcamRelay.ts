/**
 * Webcam ingest relay (runs on the streaming server as pm2 "apex-webcam").
 *
 * A browser cannot send RTMP. The Go Live studio records the camera with
 * MediaRecorder and sends the pieces here over Socket.IO; this pipes them
 * into ffmpeg, which publishes to the channel's normal live input
 * (rtmp live/<stream key>). From there it is the same as OBS: preview,
 * connection status and going on air all work unchanged.
 *
 * The browser proves who it is with a short-lived token minted by the API
 * (POST /api/channels/:id/live-input/webcam-token).
 */
import { spawn, type ChildProcess } from "node:child_process";
import { createServer } from "node:http";
import jwt from "jsonwebtoken";
import { Server } from "socket.io";
import { env } from "./config/env";
import { query } from "./config/database";

const PORT = Number(process.env.WEBCAM_RELAY_PORT ?? 4010);
const http = createServer((_req, res) => {
  res.writeHead(404).end();
});
const io = new Server(http, {
  path: "/webcam-ingest/",
  maxHttpBufferSize: 8 * 1024 * 1024,
  cors: { origin: true, credentials: true },
});

io.on("connection", async (socket) => {
  let ff: ChildProcess | null = null;
  const stop = () => {
    if (ff) {
      ff.stdin?.end();
      const p = ff;
      setTimeout(() => p.kill("SIGKILL"), 3000).unref();
      ff = null;
    }
  };
  try {
    const claims = jwt.verify(String(socket.handshake.auth?.token ?? ""), env.JWT_ACCESS_SECRET) as { type?: string; channelId?: string };
    if (claims.type !== "webcam" || !claims.channelId) throw new Error("wrong token");
    const { rows } = await query<{ stream_key: string | null }>("SELECT stream_key FROM channels WHERE id = $1", [claims.channelId]);
    const key = rows[0]?.stream_key;
    if (!key) throw new Error("no stream key");

    ff = spawn(
      "ffmpeg",
      [
        "-hide_banner", "-loglevel", "error",
        "-fflags", "+genpts",
        "-i", "pipe:0",
        "-c:v", "libx264", "-preset", "veryfast", "-tune", "zerolatency",
        "-pix_fmt", "yuv420p", "-r", "30", "-g", "60", "-b:v", "2500k", "-maxrate", "2500k", "-bufsize", "5000k",
        "-c:a", "aac", "-b:a", "128k", "-ar", "44100",
        "-f", "flv", `rtmp://localhost/live/${key}`,
      ],
      { stdio: ["pipe", "ignore", "pipe"] }
    );
    ff.stdin?.on("error", () => undefined); // browser went away mid-write
    let lastErr = "";
    ff.stderr?.on("data", (d: Buffer) => {
      lastErr = d.toString().slice(-300);
    });
    ff.on("close", (code) => {
      if (ff) {
        socket.emit("relay-ended", { reason: code === 0 ? "ended" : "The camera feed stopped unexpectedly." });
        if (code) console.error("[webcam] ffmpeg exit", code, lastErr);
        ff = null;
        socket.disconnect(true);
      }
    });
    socket.emit("relay-ready");
  } catch {
    socket.emit("relay-ended", { reason: "Your session expired. Start the camera again." });
    socket.disconnect(true);
    return;
  }

  socket.on("chunk", (data: ArrayBuffer | Buffer) => {
    if (!ff?.stdin?.writable) return;
    ff.stdin.write(Buffer.isBuffer(data) ? data : Buffer.from(data));
  });
  socket.on("stop", stop);
  socket.on("disconnect", stop);
});

http.listen(PORT, "127.0.0.1", () => console.log(`[webcam] relay listening on 127.0.0.1:${PORT}`));
