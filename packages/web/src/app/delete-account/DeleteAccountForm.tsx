"use client";
import Link from "next/link";
import { useState } from "react";
import { AxiosError } from "axios";
import { api } from "@/lib/api";
import { useAuth } from "@/hooks/useAuth";
import { useAuthStore } from "@/store/authStore";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";

export function DeleteAccountForm() {
  const { user, isLoading } = useAuth();
  const clearAuth = useAuthStore((s) => s.clearAuth);
  const [password, setPassword] = useState("");
  const [sure, setSure] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);

  if (done) return <p>Your account is closed. Thanks for watching.</p>;
  if (isLoading) return <p>Checking your sign-in…</p>;
  if (!user) {
    return (
      <p>
        <Link href="/login?next=/delete-account">Sign in</Link> to the account you want to delete, then come back to
        this page.
      </p>
    );
  }

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!sure) return;
    setBusy(true);
    setError(null);
    try {
      await api.delete("/api/users/me", { data: { password } });
      clearAuth();
      setDone(true);
    } catch (err) {
      const data = err instanceof AxiosError ? (err.response?.data as { error?: { message?: string } } | undefined) : undefined;
      const status = err instanceof AxiosError ? err.response?.status : undefined;
      setError(status === 401 ? "That password isn’t right." : data?.error?.message ?? "Something went wrong. Try again or email us.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <form onSubmit={submit} className="mt-3 max-w-sm space-y-4">
      <p>
        Signed in as <strong className="text-itv-text">{user.email}</strong>. This can&rsquo;t be undone.
      </p>
      <Input
        label="Password (leave blank if you sign in with Google)"
        type="password"
        autoComplete="current-password"
        value={password}
        onChange={(e) => setPassword(e.target.value)}
      />
      <label className="flex items-start gap-2 text-sm">
        <input type="checkbox" checked={sure} onChange={(e) => setSure(e.target.checked)} className="mt-1" />
        <span>I understand my account will be closed for good.</span>
      </label>
      {error && <p className="text-sm text-itv-live">{error}</p>}
      <Button type="submit" variant="live" disabled={!sure} isLoading={busy}>
        Delete my account
      </Button>
    </form>
  );
}
