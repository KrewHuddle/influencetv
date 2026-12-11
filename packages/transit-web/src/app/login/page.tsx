"use client";
import { Suspense, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { ApiError, api } from "@/lib/api";
import type { User, Wallet } from "@/lib/types";
import { useAuth } from "@/store/auth";

function LoginForm() {
  const router = useRouter();
  const nextPath = useSearchParams().get("next") ?? "/";
  const [mode, setMode] = useState<"in" | "up">("in");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ kind: "error" | "note"; text: string } | null>(null);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setMsg(null);
    try {
      const d =
        mode === "in"
          ? await api.post<{ user: User; accessToken: string }>("/api/auth/login", { email: email.trim(), password })
          : await api.post<{ user: User; accessToken: string }>("/api/auth/register", { email: email.trim(), password, displayName: name.trim() || undefined });
      useAuth.getState().signedIn(d.accessToken, d.user);
      useAuth.getState().setWallet(await api.get<Wallet>("/api/transit/me").catch(() => null));
      router.push(nextPath.startsWith("/") && !nextPath.startsWith("//") ? nextPath : "/");
    } catch (err) {
      if (err instanceof ApiError && err.status === 403) setMsg({ kind: "note", text: err.message });
      else setMsg({ kind: "error", text: err instanceof Error ? err.message : "Something went wrong" });
    } finally {
      setBusy(false);
    }
  };

  const field = "w-full rounded-md border border-tt-line bg-tt-bg px-4 py-3 placeholder:text-tt-muted";
  return (
    <form onSubmit={submit} className="mx-auto mt-12 max-w-md rounded-lg border border-tt-line bg-tt-raised p-8">
      <h1 className="font-display text-3xl font-extrabold">{mode === "in" ? "Welcome back" : "Ride along"}</h1>
      <p className="mt-2 text-sm text-tt-muted">
        One free account for Transit TV on the web and in the app. Already on Influence TV? Use that account.
      </p>
      <div className="mt-6 space-y-3">
        {mode === "up" ? <input className={field} placeholder="Your name" value={name} onChange={(e) => setName(e.target.value)} autoComplete="name" /> : null}
        <input className={field} type="email" placeholder="Email" value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="email" required />
        <input
          className={field}
          type="password"
          placeholder="Password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          autoComplete={mode === "in" ? "current-password" : "new-password"}
          required
        />
        {mode === "up" ? <p className="text-xs text-tt-muted">At least 8 characters, with a capital letter and a number.</p> : null}
      </div>
      {msg ? <p className={`mt-3 text-sm ${msg.kind === "error" ? "text-tt-danger" : "text-tt-amber"}`}>{msg.text}</p> : null}
      <button disabled={busy} className="mt-6 min-h-[48px] w-full rounded-full bg-tt-amber font-bold text-tt-on-amber disabled:opacity-60">
        {busy ? "One moment…" : mode === "in" ? "Log in" : "Create free account"}
      </button>
      <div className="mt-4 flex flex-wrap justify-between gap-2 text-sm">
        <button type="button" onClick={() => setMode(mode === "in" ? "up" : "in")} className="font-semibold text-tt-amber">
          {mode === "in" ? "New here? Create an account" : "Have an account? Log in"}
        </button>
        {mode === "in" ? <a href="https://influencetvnetwork.com/forgot-password" className="font-semibold text-tt-amber">Forgot password?</a> : null}
      </div>
    </form>
  );
}

export default function LoginPage() {
  return (
    <div className="px-4 pb-12">
      <Suspense>
        <LoginForm />
      </Suspense>
    </div>
  );
}
