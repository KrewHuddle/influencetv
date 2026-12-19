"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { api, apiGet } from "@/lib/api";
import { useAuth } from "@/hooks/useAuth";

/** Follow a seller: get a phone alert and an email when their show goes live. */
export function FollowSellerButton({ sellerId, initial }: { sellerId: string; initial?: { following: boolean; followers: number } }) {
  const { user } = useAuth();
  const router = useRouter();
  const [state, setState] = useState(initial ?? null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (initial) return;
    apiGet<{ following: boolean; followers: number }>(`/api/shop/sellers/${sellerId}/follow`)
      .then(setState)
      .catch(() => undefined);
  }, [sellerId, initial]);

  if (user?.id === sellerId) return null;
  const following = state?.following ?? false;

  const toggle = async () => {
    if (!user) {
      router.push(`/login?returnTo=${encodeURIComponent(window.location.pathname)}`);
      return;
    }
    setBusy(true);
    try {
      if (following) await api.delete(`/api/shop/sellers/${sellerId}/follow`);
      else await api.post(`/api/shop/sellers/${sellerId}/follow`);
      setState({ following: !following, followers: Math.max(0, (state?.followers ?? 0) + (following ? -1 : 1)) });
    } finally {
      setBusy(false);
    }
  };

  return (
    <button
      type="button"
      onClick={() => void toggle()}
      disabled={busy}
      aria-pressed={following}
      className={`px-3 py-1.5 text-[11px] font-extrabold uppercase tracking-[1px] disabled:opacity-60 ${
        following ? "border border-itv-border text-itv-text" : "bg-itv-accent text-itv-on-accent"
      }`}
    >
      {following ? "Following" : "Follow"}
      {state?.followers ? <span className="ml-1 font-normal opacity-80">· {state.followers}</span> : null}
    </button>
  );
}
