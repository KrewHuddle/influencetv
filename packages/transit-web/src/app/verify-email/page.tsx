"use client";
import { Suspense, useEffect, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { api } from "@/lib/api";

// Where the "Confirm your Transit TV email" link lands. It confirms the
// address, then sends the person back to the app (or on to the website).

function VerifyInner() {
  const token = useSearchParams().get("token");
  const [state, setState] = useState<"loading" | "ok" | "error">("loading");

  useEffect(() => {
    if (!token) {
      setState("error");
      return;
    }
    api
      .get(`/api/auth/verify-email?token=${encodeURIComponent(token)}`)
      .then(() => setState("ok"))
      .catch(() => setState("error"));
  }, [token]);

  return (
    <div className="grid min-h-[60vh] place-items-center px-6 text-center">
      <div className="max-w-sm">
        {state === "loading" && <p className="text-tt-muted">Confirming your email…</p>}
        {state === "ok" && (
          <>
            <h1 className="font-display text-3xl font-extrabold">Email confirmed</h1>
            <p className="mt-3 text-tt-muted">You're all set. Head back to Transit TV and sign in to keep watching.</p>
            <a href="transittv://me" className="mt-6 inline-block rounded-full bg-tt-amber px-6 py-3 font-bold text-tt-on-amber">
              Open Transit TV
            </a>
            <p className="mt-4 text-sm text-tt-muted">
              On a computer?{" "}
              <Link href="/login" className="font-semibold text-tt-amber">
                Sign in on the web
              </Link>
            </p>
          </>
        )}
        {state === "error" && (
          <>
            <h1 className="font-display text-3xl font-extrabold">This link has expired</h1>
            <p className="mt-3 text-tt-muted">
              Open Transit TV and sign in with your email and password. We'll send you a fresh link right away.
            </p>
            <a href="transittv://me" className="mt-6 inline-block rounded-full bg-tt-amber px-6 py-3 font-bold text-tt-on-amber">
              Open Transit TV
            </a>
          </>
        )}
      </div>
    </div>
  );
}

export default function VerifyEmailPage() {
  return (
    <Suspense fallback={<div className="min-h-[60vh]" />}>
      <VerifyInner />
    </Suspense>
  );
}
