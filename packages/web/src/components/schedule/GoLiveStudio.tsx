"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import Hls from "hls.js";
import { io, type Socket } from "socket.io-client";
import useSWR from "swr";
import { api, swrFetcher } from "@/lib/api";
import { API_URL } from "@/lib/constants";
import { useAuthStore } from "@/store/authStore";
import { useToast } from "@/components/ui/Toast";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";

interface Feed { connected: boolean; width?: number; height?: number; fps?: number; kbps?: number; seconds?: number }
interface Status {
  hasKey: boolean;
  streamingServerReachable: boolean;
  feed: Feed;
  onAir: boolean;
  liveSlot: { id: string; title: string; start_time: string; end_time: string } | null;
}
interface Replace { title: string; start: string; airingNow: boolean }
type Source = "software" | "webcam";

const select = "h-10 w-full border border-itv-border bg-itv-surface2 px-3 text-sm text-itv-text outline-none focus:border-itv-muted";
const label = "mb-1.5 block text-xs font-medium uppercase tracking-wide text-itv-muted";
const clock = (s: string) => new Date(s).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
const errMsg = (err: unknown) => (err as { response?: { data?: { error?: { message?: string } } } }).response?.data?.error?.message;

/**
 * Go Live: connect first, check the picture, then go on air.
 * Pick a source (streaming software such as OBS, or this device's camera),
 * watch it connect, see the preview, and only then put the channel live.
 */
export function GoLiveStudio({
  channelId,
  onChanged,
  stage,
}: {
  channelId: string;
  onChanged?: () => void;
  /** Haggle TV: the seller's turn on the shared channel (title and length come from it). */
  stage?: { title: string; minutes: number };
}) {
  const { toast } = useToast();
  const [source, setSource] = useState<Source>("software");
  const { data: status, mutate: recheck } = useSWR<Status>(`/api/channels/${channelId}/live-input/status`, swrFetcher, {
    refreshInterval: 2000,
    shouldRetryOnError: true,
    revalidateOnFocus: false,
  });
  const { data: input, mutate: reloadInput } = useSWR<{ server: string; streamKey: string | null }>(
    `/api/channels/${channelId}/live-input`,
    swrFetcher,
    { revalidateOnFocus: false, shouldRetryOnError: false }
  );
  const connected = Boolean(status?.feed.connected);
  const onAir = Boolean(status?.onAir);

  // ── stream key ──
  const [showKey, setShowKey] = useState(false);
  const [keyBusy, setKeyBusy] = useState(false);
  const makeKey = async () => {
    setKeyBusy(true);
    try {
      await api.post(`/api/channels/${channelId}/live-input/key`);
      await reloadInput();
      void recheck();
    } catch {
      toast({ title: "Couldn’t create a stream key", variant: "error" });
    } finally {
      setKeyBusy(false);
    }
  };
  const copy = async (text: string, what: string) => {
    try {
      await navigator.clipboard.writeText(text);
      toast({ title: `${what} copied` });
    } catch {
      toast({ title: "Couldn’t copy", variant: "error" });
    }
  };

  // ── preview of the feed as the server receives it ──
  const videoRef = useRef<HTMLVideoElement>(null);
  const [previewUp, setPreviewUp] = useState(false);
  useEffect(() => {
    const el = videoRef.current;
    if (!el || !connected || !Hls.isSupported()) {
      setPreviewUp(false);
      return;
    }
    let hls: Hls | null = null;
    let retry: ReturnType<typeof setTimeout>;
    const startPreview = () => {
      hls = new Hls({
        liveSyncDurationCount: 2,
        xhrSetup: (xhr) => {
          const t = useAuthStore.getState().accessToken;
          if (t) xhr.setRequestHeader("Authorization", `Bearer ${t}`);
        },
      });
      hls.loadSource(`${API_URL}/api/channels/${channelId}/live-input/preview/index.m3u8`);
      hls.attachMedia(el);
      hls.on(Hls.Events.MANIFEST_PARSED, () => {
        setPreviewUp(true);
        void el.play().catch(() => undefined);
      });
      hls.on(Hls.Events.ERROR, (_e, d) => {
        if (!d.fatal) return;
        // The first few seconds of a feed have no preview files yet.
        hls?.destroy();
        hls = null;
        setPreviewUp(false);
        retry = setTimeout(startPreview, 2500);
      });
    };
    startPreview();
    return () => {
      clearTimeout(retry);
      hls?.destroy();
    };
  }, [connected, channelId]);

  // ── webcam ──
  const camRef = useRef<HTMLVideoElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const recRef = useRef<MediaRecorder | null>(null);
  const sockRef = useRef<Socket | null>(null);
  const [devices, setDevices] = useState<MediaDeviceInfo[]>([]);
  const [camId, setCamId] = useState("");
  const [micId, setMicId] = useState("");
  const [camOn, setCamOn] = useState(false);
  const [sending, setSending] = useState(false);
  const [camError, setCamError] = useState("");

  const stopSending = useCallback(() => {
    try {
      if (recRef.current && recRef.current.state !== "inactive") recRef.current.stop();
    } catch {
      /* already stopped */
    }
    recRef.current = null;
    sockRef.current?.emit("stop");
    sockRef.current?.disconnect();
    sockRef.current = null;
    setSending(false);
  }, []);
  const stopCamera = useCallback(() => {
    stopSending();
    streamRef.current?.getTracks().forEach((t) => t.stop());
    streamRef.current = null;
    setCamOn(false);
  }, [stopSending]);
  useEffect(() => stopCamera, [stopCamera, channelId]);
  useEffect(() => {
    if (source !== "webcam") stopCamera();
  }, [source, stopCamera]);

  const startCamera = async (cam = camId, mic = micId) => {
    setCamError("");
    try {
      streamRef.current?.getTracks().forEach((t) => t.stop());
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { deviceId: cam ? { exact: cam } : undefined, width: { ideal: 1280 }, height: { ideal: 720 }, frameRate: { ideal: 30 } },
        audio: mic ? { deviceId: { exact: mic } } : true,
      });
      streamRef.current = stream;
      if (camRef.current) {
        camRef.current.srcObject = stream;
        void camRef.current.play().catch(() => undefined);
      }
      setDevices(await navigator.mediaDevices.enumerateDevices());
      setCamOn(true);
    } catch {
      setCamError("The browser couldn’t open the camera or microphone. Allow access when it asks, and make sure no other app is using them.");
    }
  };

  const connectCamera = async () => {
    const stream = streamRef.current;
    if (!stream) return;
    const mime = ["video/webm;codecs=h264,opus", "video/webm;codecs=vp8,opus", "video/webm", "video/mp4"].find(
      (m) => typeof MediaRecorder !== "undefined" && MediaRecorder.isTypeSupported(m)
    );
    if (!mime) {
      setCamError("This browser can’t send a camera feed. Use Chrome or Edge, or switch to streaming software.");
      return;
    }
    setCamError("");
    try {
      const r = await api.post(`/api/channels/${channelId}/live-input/webcam-token`);
      const { token, path } = r.data.data as { token: string; path: string };
      const socket = io(process.env.NEXT_PUBLIC_WEBCAM_INGEST_URL || API_URL || window.location.origin, { path, transports: ["websocket"], auth: { token }, reconnection: false });
      sockRef.current = socket;
      socket.on("relay-ready", () => {
        const rec = new MediaRecorder(stream, { mimeType: mime, videoBitsPerSecond: 2_500_000, audioBitsPerSecond: 128_000 });
        rec.ondataavailable = (e) => {
          if (e.data.size) void e.data.arrayBuffer().then((b) => socket.connected && socket.emit("chunk", b));
        };
        rec.start(500);
        recRef.current = rec;
        setSending(true);
      });
      socket.on("relay-ended", (m: { reason?: string }) => {
        if (m?.reason && m.reason !== "ended") setCamError(m.reason);
        stopSending();
      });
      socket.on("connect_error", () => {
        setCamError("Couldn’t reach the streaming server. Try again in a moment.");
        stopSending();
      });
      socket.on("disconnect", () => setSending(false));
    } catch (err) {
      setCamError(errMsg(err) ?? "Couldn’t connect the camera.");
    }
  };

  // ── go live / end ──
  const [title, setTitle] = useState(stage?.title ?? "");
  const [minutes, setMinutes] = useState(String(stage?.minutes ?? 60));
  const [busy, setBusy] = useState(false);
  const [replaces, setReplaces] = useState<Replace[] | null>(null);
  const goLive = async (replace = false) => {
    setBusy(true);
    try {
      const r = await api.post(`/api/channels/${channelId}/go-live`, { title: title.trim(), minutes: Number(minutes), replace });
      const d = r.data.data;
      if (d.needsConfirm) {
        setReplaces(d.replaces);
      } else {
        setReplaces(null);
        toast({ title: "You’re going live", description: "Viewers see your feed within a few seconds." });
        void recheck();
        onChanged?.();
      }
    } catch (err) {
      toast({ title: "Couldn’t go live", description: errMsg(err) ?? "Try again", variant: "error" });
    } finally {
      setBusy(false);
    }
  };
  const [confirmEnd, setConfirmEnd] = useState(false);
  const endLive = async () => {
    setBusy(true);
    try {
      await api.post(`/api/channels/${channelId}/end-live`);
      toast({ title: "Live show ended", description: stage ? "Haggle TV is open for the next seller." : "The channel is back on its schedule." });
      void recheck();
      onChanged?.();
    } catch (err) {
      toast({ title: "Couldn’t end the show", description: errMsg(err), variant: "error" });
    } finally {
      setBusy(false);
      setConfirmEnd(false);
    }
  };

  const f = status?.feed;
  const facts = connected ? [f?.width && f?.height ? `${f.width}×${f.height}` : null, f?.fps ? `${Math.round(f.fps)} fps` : null, f?.kbps ? `${f.kbps.toLocaleString()} kbps` : null].filter(Boolean).join(" · ") : "";
  const upcoming = status?.liveSlot && !onAir ? status.liveSlot : null;
  const cams = devices.filter((d) => d.kind === "videoinput");
  const mics = devices.filter((d) => d.kind === "audioinput");
  // With the webcam, show the camera itself: it is instant, and the status line
  // underneath says whether the server is receiving it.
  const showLocal = source === "webcam" && camOn;
  const showFeed = previewUp && !showLocal;

  return (
    <div className="grid gap-4 lg:grid-cols-[minmax(0,1.5fr)_minmax(320px,1fr)]">
      {/* preview */}
      <div className="border border-itv-border bg-itv-surface">
        <div className="relative aspect-video bg-black">
          <video ref={videoRef} muted playsInline className={`absolute inset-0 h-full w-full ${showFeed ? "" : "hidden"}`} />
          <video ref={camRef} muted playsInline className={`absolute inset-0 h-full w-full ${showLocal ? "" : "hidden"}`} />
          {!showFeed && !showLocal ? (
            <div className="absolute inset-0 grid place-items-center p-6 text-center">
              <div>
                <p className="font-display text-[22px] font-bold">{connected ? "Connected. Loading the preview…" : "Waiting for your feed"}</p>
                <p className="mt-1 text-[13px] text-itv-muted">
                  {connected
                    ? "The picture appears here in a few seconds."
                    : source === "software"
                      ? "Start streaming in your software. Nothing goes on air until you press Go live."
                      : "Start your camera, then connect it."}
                </p>
              </div>
            </div>
          ) : null}
          <span className={`absolute left-3 top-3 px-2 py-1 text-[11px] font-bold uppercase ${onAir ? "bg-itv-live text-white" : connected ? "bg-white text-black" : "bg-itv-surface3 text-itv-muted"}`}>
            {onAir ? "Live on air" : connected ? "Connected · not on air" : "Not connected"}
          </span>
          {showLocal ? <span className="absolute right-3 top-3 bg-black/70 px-2 py-1 text-[11px]">{sending && connected ? "Your camera · the server is receiving it" : "Camera check · not sent yet"}</span> : null}
        </div>
        <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 text-[12px]">
          <span className="flex items-center gap-2">
            <span className={`h-2 w-2 rounded-full ${connected ? "bg-green-500" : "bg-itv-faint"}`} aria-hidden />
            {status?.streamingServerReachable === false
              ? "The streaming server isn’t answering."
              : connected
                ? `Receiving your feed${facts ? ` · ${facts}` : ""}`
                : "No feed yet. Checking every 2 seconds."}
          </span>
          {showFeed ? <span className="text-itv-muted">Preview runs about 10 seconds behind.</span> : null}
        </div>
      </div>

      {/* setup */}
      <div className="space-y-4">
        <div className="border border-itv-border bg-itv-surface p-4">
          <p className="text-[13px] font-extrabold">1. Choose your source</p>
          <div className="mt-3 grid grid-cols-2 gap-2">
            {(["software", "webcam"] as const).map((s) => (
              <button
                key={s}
                type="button"
                onClick={() => setSource(s)}
                aria-pressed={source === s}
                className={`border px-3 py-3 text-left text-[13px] ${source === s ? "border-itv-accent bg-itv-surface3" : "border-itv-border hover:border-itv-muted"}`}
              >
                <span className="block font-bold">{s === "software" ? "Streaming software" : "Webcam"}</span>
                <span className="block text-[11px] text-itv-muted">{s === "software" ? "OBS, vMix, an encoder" : "This device’s camera and mic"}</span>
              </button>
            ))}
          </div>

          {status && !status.hasKey ? (
            <div className="mt-4 space-y-2 text-[12px]">
              <p className="text-itv-muted">This channel needs a stream key before anything can connect.</p>
              <Button type="button" variant="ghost" className="w-full" onClick={makeKey} disabled={keyBusy}>{keyBusy ? "Creating…" : "Create stream key"}</Button>
            </div>
          ) : source === "software" ? (
            <div className="mt-4 space-y-3 text-[12px]">
              <p className="text-itv-muted">In your software&rsquo;s stream settings, choose Custom and paste these. Then start streaming.</p>
              {stage ? (
                <p className="text-itv-muted">
                  On a phone: install Larix Broadcaster or PRISM Live, add a connection with this server and key, and hold the phone sideways. This key only works during your turn.
                </p>
              ) : null}
              <div className="flex items-center justify-between gap-2">
                <span className="min-w-0"><span className="block text-itv-muted">Server</span><span className="block truncate font-mono">{input?.server ?? "…"}</span></span>
                <button type="button" onClick={() => input && copy(input.server, "Server")} className="shrink-0 font-bold text-itv-accent">Copy</button>
              </div>
              <div className="flex items-center justify-between gap-2">
                <span className="min-w-0"><span className="block text-itv-muted">Stream key</span><span className="block truncate font-mono">{showKey ? input?.streamKey : "••••••••••••••••"}</span></span>
                <span className="flex shrink-0 gap-3">
                  <button type="button" onClick={() => setShowKey((v) => !v)} className="font-bold text-itv-muted">{showKey ? "Hide" : "Show"}</button>
                  <button type="button" onClick={() => input?.streamKey && copy(input.streamKey, "Stream key")} className="font-bold text-itv-accent">Copy</button>
                </span>
              </div>
            </div>
          ) : (
            <div className="mt-4 space-y-3 text-[12px]">
              {camOn ? (
                <>
                  <label className="block"><span className={label}>Camera</span>
                    <select value={camId} onChange={(e) => { setCamId(e.target.value); void startCamera(e.target.value, micId); }} disabled={sending} className={select}>
                      <option value="">Default camera</option>
                      {cams.map((d) => <option key={d.deviceId} value={d.deviceId}>{d.label || "Camera"}</option>)}
                    </select>
                  </label>
                  <label className="block"><span className={label}>Microphone</span>
                    <select value={micId} onChange={(e) => { setMicId(e.target.value); void startCamera(camId, e.target.value); }} disabled={sending} className={select}>
                      <option value="">Default microphone</option>
                      {mics.map((d) => <option key={d.deviceId} value={d.deviceId}>{d.label || "Microphone"}</option>)}
                    </select>
                  </label>
                  {sending ? (
                    <Button type="button" variant="ghost" className="w-full" onClick={stopSending}>Disconnect camera</Button>
                  ) : (
                    <Button type="button" className="w-full" onClick={connectCamera}>Connect camera</Button>
                  )}
                  <p className="text-itv-muted">{sending ? "Sending your camera. Keep this tab open while you’re live." : "Connecting sends the camera to the server so you can check it. It still isn’t on air."}</p>
                </>
              ) : (
                <Button type="button" variant="ghost" className="w-full" onClick={() => startCamera()}>Start camera</Button>
              )}
              {camError ? <p className="text-itv-live">{camError}</p> : null}
            </div>
          )}
        </div>

        <div className="border border-itv-border bg-itv-surface p-4">
          {onAir && status?.liveSlot ? (
            <div className="space-y-3">
              <p className="text-[13px] font-extrabold">You&rsquo;re live: {status.liveSlot.title}</p>
              <p className="text-[12px] text-itv-muted">Ends at {clock(status.liveSlot.end_time)}, then {stage ? "Haggle TV opens for the next seller" : "the channel returns to its schedule"}.{connected ? "" : " Your feed isn’t connected, so viewers see the holding screen."}</p>
              {confirmEnd ? (
                <div className="flex gap-2">
                  <Button type="button" className="flex-1" onClick={endLive} disabled={busy}>{busy ? "Ending…" : "Yes, end the show"}</Button>
                  <Button type="button" variant="ghost" onClick={() => setConfirmEnd(false)}>Keep going</Button>
                </div>
              ) : (
                <Button type="button" variant="ghost" className="w-full" onClick={() => setConfirmEnd(true)}>End live show</Button>
              )}
            </div>
          ) : (
            <form onSubmit={(e) => { e.preventDefault(); void goLive(false); }} className="space-y-3">
              <p className="text-[13px] font-extrabold">2. Go live</p>
              {upcoming ? <p className="text-[12px] text-itv-muted">A live show, {upcoming.title}, is already scheduled for {clock(upcoming.start_time)}. Stay connected and it starts on its own, or go live now below.</p> : null}
              <Input label="Show title" value={title} onChange={(e) => setTitle(e.target.value)} required maxLength={200} />
              <label className="block"><span className={label}>Length</span>
                <select value={minutes} onChange={(e) => setMinutes(e.target.value)} className={select}>
                  <option value="30">30 minutes</option><option value="60">1 hour</option><option value="90">1 hour 30 minutes</option>
                  <option value="120">2 hours</option><option value="180">3 hours</option>{stage ? null : <option value="240">4 hours</option>}
                  {stage && ![30, 60, 90, 120, 180].includes(stage.minutes) ? <option value={String(stage.minutes)}>{stage.minutes} minutes</option> : null}
                </select>
              </label>
              {replaces ? (
                <div className="space-y-2 border border-itv-live p-3 text-[12px]">
                  <p className="font-bold">Going live now replaces {replaces.length} scheduled item{replaces.length === 1 ? "" : "s"}:</p>
                  <ul className="max-h-28 space-y-0.5 overflow-y-auto text-itv-muted">
                    {replaces.map((r, i) => <li key={i}>{r.airingNow ? "On now" : clock(r.start)} · {r.title}{r.airingNow ? " (cut short)" : " (removed)"}</li>)}
                  </ul>
                  <div className="flex gap-2">
                    <Button type="button" className="flex-1" onClick={() => goLive(true)} disabled={busy}>{busy ? "Starting…" : "Replace and go live"}</Button>
                    <Button type="button" variant="ghost" onClick={() => setReplaces(null)}>Cancel</Button>
                  </div>
                </div>
              ) : (
                <Button type="submit" className="w-full" disabled={busy || !connected}>{busy ? "Starting…" : "Go live now"}</Button>
              )}
              {!connected ? <p className="text-[12px] text-itv-muted">Connect your source first. The button unlocks when the server is receiving your feed.</p> : null}
            </form>
          )}
        </div>
      </div>
    </div>
  );
}
