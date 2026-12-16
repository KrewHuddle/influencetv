"use client";
import { useEffect, useRef, useState } from "react";
import useSWR from "swr";
import { api, swrFetcher } from "@/lib/api";
import { useToast } from "@/components/ui/Toast";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";

interface Status { chatEnabled: boolean; mcpUrl: string; tools: { name: string; description: string; writes: boolean }[] }
type Area = "schedule" | "content" | "ads";
interface Key { id: string; name: string; key_hint: string; areas: Area[]; created_at: string; last_used_at: string | null }
interface NewKey extends Key { key: string; mcpUrl: string; mcpUrlWithKey: string }
interface Action { id: string; source: string; tool: string; ok: boolean; created_at: string; by: string | null }
interface Msg { role: "user" | "assistant"; content: string; actions?: { tool: string; ok: boolean; writes: boolean }[] }

const IDEAS = [
  "How is the network running right now?",
  "What's empty on every channel tomorrow?",
  "Fill tomorrow on Dreamers & Winners TV with its newest videos, with an ad break every 30 minutes.",
  "Schedule a live show called Good Morning Dreamers at 7am every weekday next week.",
];
const AREAS: { id: Area; name: string; what: string }[] = [
  { id: "schedule", name: "Scheduling", what: "Programs, live slots and ad breaks" },
  { id: "content", name: "Videos and shows", what: "Import from Google Drive, file episodes, release videos, Transit TV" },
  { id: "ads", name: "Ad sales", what: "Add advertisers, prepare deals and invoices for you to turn on and send" },
];
const words = (tool: string) => tool.replace(/_/g, " ");
const when = (s: string) => new Date(s).toLocaleString([], { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
const swr = { shouldRetryOnError: false, revalidateOnFocus: false } as const;

export default function AssistantPage() {
  const { toast } = useToast();
  const { data: status } = useSWR<Status>("/api/assistant/status", swrFetcher, swr);
  const { data: keyData, mutate: reloadKeys } = useSWR<{ keys: Key[] }>("/api/assistant/keys", swrFetcher, swr);
  const { data: actData, mutate: reloadActions } = useSWR<{ actions: Action[] }>("/api/assistant/actions", swrFetcher, swr);

  // ── chat ──
  const [msgs, setMsgs] = useState<Msg[]>([]);
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(false);
  const end = useRef<HTMLDivElement>(null);
  useEffect(() => {
    end.current?.scrollIntoView({ block: "nearest" });
  }, [msgs, busy]);

  const send = async (text: string) => {
    const content = text.trim();
    if (!content || busy) return;
    const next: Msg[] = [...msgs, { role: "user", content }];
    setMsgs(next);
    setDraft("");
    setBusy(true);
    try {
      const r = await api.post("/api/assistant/chat", {
        messages: next.map(({ role, content: c }) => ({ role, content: c })),
        timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
      });
      const d = r.data?.data ?? {};
      setMsgs([...next, { role: "assistant", content: d.reply ?? "", actions: d.actions }]);
      void reloadActions();
    } catch (err) {
      const msg = (err as { response?: { data?: { error?: { message?: string } } } }).response?.data?.error?.message;
      setMsgs([...next, { role: "assistant", content: msg ?? "I couldn't answer just now. Try again." }]);
    } finally {
      setBusy(false);
    }
  };

  // ── keys ──
  const [name, setName] = useState("");
  const [areas, setAreas] = useState<Area[]>(["schedule"]);
  const [fresh, setFresh] = useState<NewKey | null>(null);
  const [making, setMaking] = useState(false);
  const [confirmOff, setConfirmOff] = useState<string | null>(null);
  const make = async (e: React.FormEvent) => {
    e.preventDefault();
    setMaking(true);
    try {
      const r = await api.post("/api/assistant/keys", { name, areas });
      setFresh(r.data.data);
      setName("");
      setAreas(["schedule"]);
      void reloadKeys();
    } catch (err) {
      const msg = (err as { response?: { data?: { error?: { message?: string } } } }).response?.data?.error?.message;
      toast({ title: "Couldn’t make the key", description: msg, variant: "error" });
    } finally {
      setMaking(false);
    }
  };
  const turnOff = async (id: string) => {
    try {
      await api.delete(`/api/assistant/keys/${id}`);
      if (fresh?.id === id) setFresh(null);
      void reloadKeys();
      toast({ title: "Key switched off" });
    } catch {
      toast({ title: "Couldn’t switch it off", variant: "error" });
    } finally {
      setConfirmOff(null);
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

  const box = "border border-itv-border bg-itv-surface";
  return (
    <div className="px-6 py-6">
      <h1 className="mb-1 text-[22px] font-black">Assistant</h1>
      <p className="mb-5 max-w-3xl text-[12px] text-itv-muted">
        Schedule and check the network by asking. The assistant can do what you can do in Programming, and nothing more. It asks
        before removing slots or changing more than a day.
      </p>

      <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_380px]">
        <section className={`${box} flex h-[70vh] min-h-[420px] flex-col`}>
          <div className="min-h-0 flex-1 space-y-4 overflow-y-auto p-4">
            {msgs.length === 0 ? (
              <div>
                <p className="text-[13px] font-bold">{status?.chatEnabled === false ? "The assistant isn’t switched on yet" : "Try asking"}</p>
                {status?.chatEnabled === false ? (
                  <p className="mt-1 max-w-xl text-[13px] text-itv-muted">
                    It needs an Anthropic API key in the server settings: add a line <span className="font-mono">ANTHROPIC_API_KEY=</span> to{" "}
                    <span className="font-mono">/root/apex/.env</span> on the platform server, then restart the platform. Until then you can
                    still connect an outside assistant with an access key.
                  </p>
                ) : (
                  <div className="mt-3 flex flex-col items-start gap-2">
                    {IDEAS.map((i) => (
                      <button key={i} type="button" onClick={() => send(i)} className="border border-itv-border px-3 py-2 text-left text-[13px] hover:border-itv-muted">
                        {i}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            ) : null}
            {msgs.map((m, i) => (
              <div key={i} className={m.role === "user" ? "ml-auto max-w-[85%] bg-itv-surface3 px-3 py-2 text-[14px]" : "max-w-[92%] text-[14px]"}>
                <p className="whitespace-pre-wrap leading-relaxed">{m.content}</p>
                {m.actions?.some((a) => a.writes) ? (
                  <p className="mt-2 text-[11px] text-itv-muted">
                    Changed: {m.actions.filter((a) => a.writes).map((a) => `${words(a.tool)}${a.ok ? "" : " (didn’t go through)"}`).join(", ")}
                  </p>
                ) : null}
              </div>
            ))}
            {busy ? <p className="text-[13px] text-itv-muted">Working on it…</p> : null}
            <div ref={end} />
          </div>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void send(draft);
            }}
            className="flex gap-2 border-t border-itv-border p-3"
          >
            <input
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              placeholder="Ask about the schedule, or tell it what to schedule"
              aria-label="Message"
              disabled={status?.chatEnabled === false}
              className="h-11 min-w-0 flex-1 border border-itv-border bg-itv-surface2 px-3 text-[14px] outline-none placeholder:text-itv-faint focus:border-itv-muted disabled:opacity-50"
            />
            <Button type="submit" disabled={busy || !draft.trim() || status?.chatEnabled === false}>Send</Button>
          </form>
        </section>

        <div className="space-y-6">
          <section className={`${box} space-y-3 p-4`}>
            <h2 className="text-[13px] font-extrabold">Connect an outside assistant</h2>
            <p className="text-[12px] text-itv-muted">
              Use Claude, Grok or another assistant that supports MCP connectors. Make a key, then add the address below as a custom connector.
              A key acts as you, so keep it private.
            </p>
            <form onSubmit={make} className="space-y-3">
              <Input label="Key name" value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Uploader bot" required maxLength={120} />
              <fieldset className="space-y-2">
                <legend className="mb-1 text-[12px] text-itv-muted">What this key can do. Give each bot its own key.</legend>
                {AREAS.map((a) => (
                  <label key={a.id} className="flex items-start gap-2 text-[12px]">
                    <input
                      type="checkbox"
                      className="mt-0.5"
                      checked={areas.includes(a.id)}
                      onChange={(e) => setAreas(e.target.checked ? [...areas, a.id] : areas.filter((x) => x !== a.id))}
                    />
                    <span><span className="font-semibold">{a.name}</span><span className="block text-itv-muted">{a.what}</span></span>
                  </label>
                ))}
              </fieldset>
              <Button type="submit" variant="ghost" disabled={making || !areas.length}>{making ? "Making…" : "Make key"}</Button>
            </form>

            {fresh ? (
              <div className="space-y-2 border border-itv-accent p-3 text-[12px]">
                <p className="font-bold">Copy this now. It won&rsquo;t be shown again.</p>
                <div>
                  <p className="text-itv-muted">Connector address (key included)</p>
                  <p className="break-all font-mono">{fresh.mcpUrlWithKey}</p>
                  <button type="button" onClick={() => copy(fresh.mcpUrlWithKey, "Address")} className="mt-1 font-bold text-itv-accent">Copy address</button>
                </div>
                <div>
                  <p className="text-itv-muted">Or, for apps that take a header: address {fresh.mcpUrl} with header Authorization: Bearer</p>
                  <button type="button" onClick={() => copy(fresh.key, "Key")} className="mt-1 font-bold text-itv-accent">Copy key only</button>
                </div>
              </div>
            ) : null}

            <div className="border border-itv-border">
              {(keyData?.keys ?? []).map((k) => (
                <div key={k.id} className="flex items-center justify-between gap-2 border-b border-itv-border px-3 py-2 text-[12px] last:border-b-0">
                  <span className="min-w-0">
                    <span className="block truncate font-semibold">{k.name}</span>
                    <span className="block text-itv-muted">
                      {k.areas.map((a) => AREAS.find((x) => x.id === a)?.name).join(", ")} · {k.key_hint} · {k.last_used_at ? `last used ${when(k.last_used_at)}` : "never used"}
                    </span>
                  </span>
                  {confirmOff === k.id ? (
                    <button type="button" onClick={() => turnOff(k.id)} className="shrink-0 font-bold text-itv-live">Confirm switch off?</button>
                  ) : (
                    <button type="button" onClick={() => setConfirmOff(k.id)} className="shrink-0 text-itv-muted hover:text-itv-live">Switch off</button>
                  )}
                </div>
              ))}
              {keyData && keyData.keys.length === 0 ? <p className="p-3 text-[12px] text-itv-muted">No keys yet.</p> : null}
            </div>
          </section>

          <section className={`${box} p-4`}>
            <h2 className="text-[13px] font-extrabold">What the AI changed</h2>
            <div className="mt-3 space-y-1.5 text-[12px]">
              {(actData?.actions ?? []).slice(0, 12).map((a) => (
                <p key={a.id} className="flex justify-between gap-3">
                  <span className="min-w-0 truncate">
                    {words(a.tool)}
                    {a.ok ? "" : " · didn’t go through"}
                    <span className="text-itv-muted"> · {a.source === "mcp" ? "outside assistant" : "assistant"}{a.by ? ` · ${a.by}` : ""}</span>
                  </span>
                  <span className="shrink-0 text-itv-faint">{when(a.created_at)}</span>
                </p>
              ))}
              {actData && actData.actions.length === 0 ? <p className="text-itv-muted">Nothing yet.</p> : null}
            </div>
          </section>
        </div>
      </div>
    </div>
  );
}
