"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { api, apiGet } from "@/lib/api";
import { useSocket } from "@/hooks/useSocket";
import { useAuth } from "@/hooks/useAuth";

interface ChatMessage {
  id: string;
  body: string;
  created_at: string;
  user_id: string;
  name: string;
  avatar_url?: string | null;
}

const errMsg = (e: unknown, fallback: string) =>
  (e as { response?: { data?: { error?: { message?: string } } } })?.response?.data?.error?.message ?? fallback;

/**
 * Live chat for a channel. The host and the channel team can remove a
 * message, mute someone for 10 minutes, or block them from the chat.
 */
export function LiveChat({ channelId }: { channelId: string }) {
  const { user } = useAuth();
  const socket = useSocket();
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [canModerate, setCanModerate] = useState(false);
  const [muted, setMuted] = useState<string | null>(null);
  const [text, setText] = useState("");
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [menu, setMenu] = useState<string | null>(null);
  const listRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let cancelled = false;
    apiGet<{ messages: ChatMessage[]; canModerate: boolean; muted: { until: string | null } | null }>(
      `/api/channels/${channelId}/chat`
    )
      .then((r) => {
        if (cancelled) return;
        setMessages(r.messages);
        setCanModerate(r.canModerate);
        if (r.muted) setMuted(r.muted.until ? `You're muted until ${new Date(r.muted.until).toLocaleTimeString()}` : "You can't chat on this channel");
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [channelId]);

  useEffect(() => {
    if (!socket) return;
    socket.emit("join-channel", channelId);
    const onMsg = (p: { channelId: string; message: ChatMessage }) => {
      if (p.channelId !== channelId) return;
      setMessages((m) => (m.some((x) => x.id === p.message.id) ? m : [...m.slice(-199), p.message]));
    };
    const onRemoved = (p: { channelId: string; messageIds: string[] }) => {
      if (p.channelId !== channelId) return;
      setMessages((m) => m.filter((x) => !p.messageIds.includes(x.id)));
    };
    const onMuted = (p: { channelId: string; minutes: number | null }) => {
      if (p.channelId !== channelId) return;
      setMuted(p.minutes ? `You're muted for ${p.minutes} minutes` : "You can't chat on this channel");
    };
    socket.on("chat-message", onMsg);
    socket.on("chat-removed", onRemoved);
    socket.on("chat-muted", onMuted);
    return () => {
      socket.off("chat-message", onMsg);
      socket.off("chat-removed", onRemoved);
      socket.off("chat-muted", onMuted);
    };
  }, [socket, channelId]);

  // Keep the newest message in view.
  useEffect(() => {
    const el = listRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [messages.length]);

  const send = useCallback(async () => {
    const body = text.trim();
    if (!body || sending) return;
    setSending(true);
    setError(null);
    try {
      const r = await api.post<{ data: { message: ChatMessage } }>(`/api/channels/${channelId}/chat`, { body });
      const m = r.data.data.message;
      setMessages((list) => (list.some((x) => x.id === m.id) ? list : [...list, m]));
      setText("");
    } catch (e) {
      setError(errMsg(e, "Couldn't send. Try again."));
    } finally {
      setSending(false);
    }
  }, [text, sending, channelId]);

  const moderate = async (m: ChatMessage, action: "remove" | "mute" | "block") => {
    setMenu(null);
    try {
      if (action === "remove") await api.post(`/api/channels/${channelId}/chat/${m.id}/remove`);
      else await api.post(`/api/channels/${channelId}/chat/ban`, { userId: m.user_id, minutes: action === "mute" ? 10 : null });
      if (action !== "mute") setMessages((list) => list.filter((x) => (action === "block" ? x.user_id !== m.user_id : x.id !== m.id)));
    } catch (e) {
      setError(errMsg(e, "That didn't work."));
    }
  };

  return (
    <>
      <div ref={listRef} className="flex-1 space-y-2 overflow-y-auto px-4 py-3" aria-live="polite">
        {messages.length === 0 && <p className="text-xs text-itv-faint">Say hi to start the chat.</p>}
        {messages.map((m) => (
          <div key={m.id} className="group relative text-[13px] leading-snug">
            <span className="font-bold text-itv-cyan">{m.name}</span> <span className="break-words">{m.body}</span>
            {canModerate && m.user_id !== user?.id && (
              <span className="absolute right-0 top-0">
                <button
                  type="button"
                  aria-label={`Moderate ${m.name}'s message`}
                  onClick={() => setMenu(menu === m.id ? null : m.id)}
                  className="px-1 text-itv-faint opacity-0 hover:text-itv-text focus:opacity-100 group-hover:opacity-100"
                >
                  ⋯
                </button>
                {menu === m.id && (
                  <span className="absolute right-0 z-20 mt-1 flex w-36 flex-col border border-itv-border bg-itv-surface text-left text-xs shadow-lg">
                    <button type="button" className="px-3 py-2 text-left hover:bg-itv-surface2" onClick={() => void moderate(m, "remove")}>
                      Remove message
                    </button>
                    <button type="button" className="px-3 py-2 text-left hover:bg-itv-surface2" onClick={() => void moderate(m, "mute")}>
                      Mute 10 minutes
                    </button>
                    <button type="button" className="px-3 py-2 text-left text-itv-accent hover:bg-itv-surface2" onClick={() => void moderate(m, "block")}>
                      Block from chat
                    </button>
                  </span>
                )}
              </span>
            )}
          </div>
        ))}
      </div>
      <div className="border-t border-itv-border p-3">
        {muted ? (
          <p className="text-xs text-itv-muted">{muted}</p>
        ) : (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void send();
            }}
          >
            <input
              value={text}
              onChange={(e) => setText(e.target.value)}
              maxLength={300}
              aria-label="Chat message"
              placeholder="Say something…"
              className="w-full bg-itv-surface2 px-3 py-2 text-sm text-itv-text outline-none placeholder:text-itv-faint"
            />
          </form>
        )}
        {error && <p className="mt-1 text-xs text-itv-accent">{error}</p>}
      </div>
    </>
  );
}
