"use client";
import { useMemo, useState, useEffect } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Eye, EyeOff } from "lucide-react";
import { AxiosError } from "axios";
import { useAuth } from "@/hooks/useAuth";
import { useToast } from "@/components/ui/Toast";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import { keepNextFromUrl, takeNext } from "@/lib/nextPath";
import { AuthShell } from "@/components/auth/AuthShell";

function strength(pw: string): { label: string; cls: string } {
  let score = 0;
  if (pw.length >= 8) score++;
  if (/[A-Z]/.test(pw)) score++;
  if (/[0-9]/.test(pw)) score++;
  if (/[^A-Za-z0-9]/.test(pw)) score++;
  if (score <= 1) return { label: "Weak", cls: "text-itv-accent" };
  if (score === 2) return { label: "Medium", cls: "text-itv-gold" };
  return { label: "Strong", cls: "text-itv-success" };
}

export default function RegisterPage() {
  const { register } = useAuth();
  const router = useRouter();
  const { toast } = useToast();
  const [displayName, setName] = useState("");
  const [email, setEmail] = useState("");
  // Channel invites link here with ?email= so the invited address is prefilled.
  useEffect(() => {
    const invited = new URLSearchParams(window.location.search).get("email");
    if (invited) setEmail(invited);
    keepNextFromUrl();
  }, []);
  const [password, setPassword] = useState("");
  const [agree, setAgree] = useState(false);
  const [showPw, setShowPw] = useState(false);
  const [busy, setBusy] = useState(false);
  const pw = useMemo(() => strength(password), [password]);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!agree) return;
    setBusy(true);
    try {
      await register(email, password, displayName);
      // Back to where they were headed (e.g. /sell to apply), else home.
      router.push(takeNext("/"));
    } catch (err) {
      const status = err instanceof AxiosError ? err.response?.status : undefined;
      if (status === 429) {
        toast({ title: "Too many attempts", description: "Registration is temporarily locked — wait 15 minutes and try once.", variant: "error" });
      } else if (status === 409) {
        toast({ title: "Registration failed", description: "That email is already taken", variant: "error" });
      } else {
        toast({ title: "Registration failed", description: "Something went wrong — try again.", variant: "error" });
      }
    } finally {
      setBusy(false);
    }
  };

  return (
    <AuthShell
      eyebrow="Free to watch"
      title="Create your account."
      intro="Save your place, follow channels, and pick up on any screen."
      footer={<>Already have an account? <Link href="/login" className="font-semibold text-itv-text">Sign in</Link></>}
    >
        <form onSubmit={submit} className="space-y-4">
          <Input label="Name" autoComplete="name" value={displayName} onChange={(e) => setName(e.target.value)} />
          <Input label="Email" type="email" autoComplete="email" required value={email} onChange={(e) => setEmail(e.target.value)} />
          <div>
            <div className="relative">
              <Input
                label="Password"
                type={showPw ? "text" : "password"}
                autoComplete="new-password"
                required
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                className="pr-10"
              />
              <button
                type="button"
                aria-label={showPw ? "Hide password" : "Show password"}
                onClick={() => setShowPw((v) => !v)}
                className="absolute bottom-3 right-3 text-itv-muted hover:text-itv-text"
              >
                {showPw ? <EyeOff size={16} /> : <Eye size={16} />}
              </button>
            </div>
            {password && <p className={`mt-1 text-xs ${pw.cls}`}>{pw.label}</p>}
          </div>
          <label className="flex items-start gap-2 text-xs text-itv-muted">
            <input type="checkbox" checked={agree} onChange={(e) => setAgree(e.target.checked)} className="mt-0.5" />
            <span>I agree to the <Link href="/terms" target="_blank" className="text-itv-text underline">Terms of Service</Link> and <Link href="/privacy" target="_blank" className="text-itv-text underline">Privacy Policy</Link>.</span>
          </label>
          <Button type="submit" disabled={busy || !agree} className="w-full">
            {busy ? "Creating…" : "Create Account"}
          </Button>
        </form>
    </AuthShell>
  );
}
