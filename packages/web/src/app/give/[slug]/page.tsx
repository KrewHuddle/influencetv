"use client";
import { Suspense, useEffect, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import useSWR from "swr";
import { loadStripe } from "@stripe/stripe-js";
import { Elements, PaymentElement, useElements, useStripe } from "@stripe/react-stripe-js";
import { CheckCircle2 } from "lucide-react";
import { apiPost, swrFetcher } from "@/lib/api";
import { useAuth } from "@/hooks/useAuth";
import { useToast } from "@/components/ui/Toast";
import { Button } from "@/components/ui/Button";

const pk = process.env.NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY;
const stripePromise = pk ? loadStripe(pk) : null;
const AMOUNTS = [10, 25, 50, 100, 250];
const UUID = /^[0-9a-f-]{36}$/i;

interface GiveInfo {
  channel: { id: string; name: string; slug: string; thumbnailUrl: string | null };
  enabled: boolean;
  ready: boolean;
  message: string | null;
}

const errMsg = (e: unknown, fallback: string) =>
  (e as { response?: { data?: { error?: { message?: string } } } })?.response?.data?.error?.message ?? fallback;

function PayForm({ slug, amountCents }: { slug: string; amountCents: number }) {
  const stripe = useStripe();
  const elements = useElements();
  const { toast } = useToast();
  const [busy, setBusy] = useState(false);
  const pay = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!stripe || !elements) return;
    setBusy(true);
    const { error } = await stripe.confirmPayment({
      elements,
      confirmParams: { return_url: `${window.location.origin}/give/${slug}?thanks=1` },
    });
    if (error) {
      toast({ title: "Payment didn't go through", description: error.message, variant: "error" });
      setBusy(false);
    }
  };
  return (
    <form onSubmit={pay} className="space-y-4">
      <PaymentElement />
      <Button type="submit" disabled={!stripe || busy} className="w-full">
        {busy ? "Processing…" : `Give $${(amountCents / 100).toFixed(2)}`}
      </Button>
    </form>
  );
}

function GiveContent({ slug }: { slug: string }) {
  const q = useSearchParams();
  const { user } = useAuth();
  const { toast } = useToast();
  const { data, error } = useSWR<GiveInfo>(`/api/giving/${slug}`, swrFetcher, { shouldRetryOnError: false });
  const [amount, setAmount] = useState<number>(25);
  const [custom, setCustom] = useState("");
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [note, setNote] = useState("");
  const [secret, setSecret] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (user?.email) setEmail(user.email);
    if (user?.displayName) setName(user.displayName);
  }, [user]);

  const thanks = q.get("thanks") === "1" && q.get("redirect_status") !== "failed";
  const cents = Math.round((custom ? Number(custom) : amount) * 100);
  const valid = Number.isFinite(cents) && cents >= 100 && cents <= 1_000_000 && /\S+@\S+\.\S+/.test(email);

  if (error) return <p className="p-8 text-sm text-itv-muted">This channel wasn&apos;t found.</p>;
  if (!data) return <p className="p-8 text-sm text-itv-muted">Loading…</p>;

  const header = (
    <div className="mb-6 flex items-center gap-3">
      {data.channel.thumbnailUrl && (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={data.channel.thumbnailUrl} alt="" className="h-14 w-14 rounded object-cover" />
      )}
      <div>
        <p className="itv-eyebrow text-itv-accent">Give</p>
        <h1 className="font-display text-2xl">{data.channel.name}</h1>
      </div>
    </div>
  );

  if (thanks)
    return (
      <div className="mx-auto max-w-md px-6 py-12 text-center">
        <CheckCircle2 className="mx-auto mb-3 h-12 w-12 text-itv-accent" />
        <h1 className="font-display text-2xl">Thank you for your gift</h1>
        <p className="mt-2 text-sm text-itv-muted">A receipt is on its way to your email.</p>
        <Link href={`/live/${data.channel.slug}`} className="mt-6 inline-block">
          <Button variant="subtle">Back to {data.channel.name}</Button>
        </Link>
      </div>
    );

  if (!data.ready)
    return (
      <div className="mx-auto max-w-md px-6 py-12">
        {header}
        <p className="text-sm text-itv-muted">{data.channel.name} isn&apos;t taking gifts here yet.</p>
      </div>
    );

  const start = async () => {
    setBusy(true);
    try {
      const v = q.get("v");
      const src = q.get("src");
      const r = await apiPost<{ clientSecret: string }>(`/api/giving/${slug}/intent`, {
        amountCents: cents,
        email: email.trim(),
        ...(name.trim() ? { name: name.trim() } : {}),
        ...(note.trim() ? { note: note.trim() } : {}),
        ...(v && UUID.test(v) ? { videoId: v } : {}),
        ...(src && ["tv", "firetv", "roku", "mobile"].includes(src) ? { source: src } : {}),
      });
      setSecret(r.clientSecret);
    } catch (e) {
      toast({ title: "Couldn't start your gift", description: errMsg(e, "Try again."), variant: "error" });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="mx-auto max-w-md px-6 py-10">
      {header}
      {data.message && <p className="mb-6 text-sm">{data.message}</p>}
      {!secret ? (
        <div className="space-y-4">
          <div className="grid grid-cols-3 gap-2">
            {AMOUNTS.map((a) => (
              <button
                key={a}
                onClick={() => { setAmount(a); setCustom(""); }}
                className={`rounded border px-3 py-3 text-sm font-bold ${!custom && amount === a ? "border-itv-accent bg-itv-accent text-itv-on-accent" : "border-itv-border bg-itv-surface"}`}
              >
                ${a}
              </button>
            ))}
            <input
              inputMode="decimal"
              placeholder="Other $"
              value={custom}
              onChange={(e) => setCustom(e.target.value.replace(/[^0-9.]/g, ""))}
              className="rounded border border-itv-border bg-itv-bg px-3 py-3 text-sm"
            />
          </div>
          <input placeholder="Your name (optional)" value={name} onChange={(e) => setName(e.target.value)} className="w-full rounded border border-itv-border bg-itv-bg px-3 py-2 text-sm" />
          <input type="email" placeholder="Email for your receipt" value={email} onChange={(e) => setEmail(e.target.value)} className="w-full rounded border border-itv-border bg-itv-bg px-3 py-2 text-sm" />
          <input placeholder="Note to the ministry (optional)" value={note} onChange={(e) => setNote(e.target.value)} maxLength={500} className="w-full rounded border border-itv-border bg-itv-bg px-3 py-2 text-sm" />
          <Button className="w-full" disabled={!valid || busy} onClick={start}>
            {busy ? "One moment…" : `Continue with $${(cents / 100 || 0).toFixed(2)}`}
          </Button>
          <p className="text-center text-[11px] text-itv-faint">Gifts are processed securely by Stripe for {data.channel.name}.</p>
        </div>
      ) : stripePromise ? (
        <Elements stripe={stripePromise} options={{ clientSecret: secret }}>
          <PayForm slug={slug} amountCents={cents} />
        </Elements>
      ) : (
        <p className="text-sm text-itv-muted">Payments aren&apos;t set up on this site yet.</p>
      )}
    </div>
  );
}

export default function GivePage({ params }: { params: { slug: string } }) {
  return (
    <Suspense fallback={<p className="p-8 text-sm text-itv-muted">Loading…</p>}>
      <GiveContent slug={params.slug} />
    </Suspense>
  );
}
