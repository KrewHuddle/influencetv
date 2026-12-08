"use client";
import { Suspense, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { api } from "@/lib/api";
import { AuthShell } from "@/components/auth/AuthShell";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";

function ResetForm() {
  const token = useSearchParams().get("token") ?? "";
  const [password, setPassword] = useState("");
  const [again, setAgain] = useState("");
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const [error, setError] = useState("");

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (password !== again) {
      setError("The two passwords don’t match.");
      return;
    }
    setBusy(true);
    setError("");
    try {
      await api.post("/api/auth/reset-password", { token, password });
      setDone(true);
    } catch (err) {
      const r = (err as { response?: { status?: number; data?: { error?: { code?: string; message?: string } } } }).response;
      setError(
        r?.data?.error?.code === "TOKEN_INVALID"
          ? "This reset link has expired or was already used. Ask for a new one."
          : r?.status === 429
            ? "Too many tries. Wait 15 minutes, then try once more."
            : r?.data?.error?.message ?? "That password wasn’t accepted. Use at least 8 characters with a capital letter and a number."
      );
    } finally {
      setBusy(false);
    }
  };

  if (!token) {
    return (
      <div className="space-y-3 text-[14px]">
        <p className="font-semibold">This link is missing its code.</p>
        <p className="text-itv-muted">Open the link from your email again, or ask for a new one.</p>
        <Link href="/forgot-password" className="font-semibold text-itv-text underline">Send a new link</Link>
      </div>
    );
  }
  if (done) {
    return (
      <div className="space-y-4 text-[14px]">
        <p className="font-semibold">Your password is changed.</p>
        <Link href="/login"><Button className="w-full">Sign in</Button></Link>
      </div>
    );
  }
  return (
    <form onSubmit={submit} className="space-y-4">
      <Input label="New password" type="password" autoComplete="new-password" required minLength={8} value={password} onChange={(e) => setPassword(e.target.value)} />
      <Input label="New password again" type="password" autoComplete="new-password" required minLength={8} value={again} onChange={(e) => setAgain(e.target.value)} />
      {error ? (
        <p role="alert" className="text-[13px] text-itv-live">
          {error} {error.includes("expired") ? <Link href="/forgot-password" className="underline">Send a new link</Link> : null}
        </p>
      ) : null}
      <Button type="submit" disabled={busy} className="w-full">{busy ? "Saving…" : "Save new password"}</Button>
    </form>
  );
}

export default function ResetPasswordPage() {
  return (
    <AuthShell eyebrow="Password help" title="Choose a new password." footer={<Link href="/login" className="font-semibold text-itv-text">Back to sign in</Link>}>
      <Suspense fallback={<p className="text-sm text-itv-faint">Loading…</p>}>
        <ResetForm />
      </Suspense>
    </AuthShell>
  );
}
