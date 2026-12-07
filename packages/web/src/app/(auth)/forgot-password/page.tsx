"use client";
import { useState } from "react";
import Link from "next/link";
import { api } from "@/lib/api";
import { AuthShell } from "@/components/auth/AuthShell";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";

export default function ForgotPasswordPage() {
  const [email, setEmail] = useState("");
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState(false);
  const [error, setError] = useState("");

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      await api.post("/api/auth/forgot-password", { email: email.trim() });
      setSent(true);
    } catch (err) {
      const status = (err as { response?: { status?: number } }).response?.status;
      setError(status === 429 ? "Too many tries. Wait 15 minutes, then try once more." : "That didn’t go through. Check the email address and try again.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <AuthShell
      eyebrow="Password help"
      title="Reset your password."
      intro="Enter the email you signed up with and we’ll send a link to choose a new password."
      footer={<Link href="/login" className="font-semibold text-itv-text">Back to sign in</Link>}
    >
      {sent ? (
        <div className="space-y-3 text-[14px]">
          <p className="font-semibold">Check your inbox.</p>
          <p className="text-itv-muted">
            If {email.trim()} has an account, a reset link is on its way. It works for one hour. Look in spam if it isn&rsquo;t there in a few minutes.
          </p>
          <button type="button" onClick={() => setSent(false)} className="font-semibold text-itv-text underline">Use a different email</button>
        </div>
      ) : (
        <form onSubmit={submit} className="space-y-4">
          <Input label="Email" type="email" autoComplete="email" required value={email} onChange={(e) => setEmail(e.target.value)} />
          {error ? <p role="alert" className="text-[13px] text-itv-live">{error}</p> : null}
          <Button type="submit" disabled={busy} className="w-full">{busy ? "Sending…" : "Send reset link"}</Button>
        </form>
      )}
    </AuthShell>
  );
}
