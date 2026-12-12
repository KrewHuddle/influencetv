import type { Metadata } from "next";

export const metadata: Metadata = { title: "Help" };

const QA: Array<[string, string]> = [
  ["Is Transit TV free?", "Yes. Motivation, business, cooking and faith shows are free, and every drama's first episodes are free. Later drama episodes unlock with coins, a short ad in the app, or the Transit Pass."],
  ["Do coins expire?", "No. Coins stay in your account until you use them, on the web and in the app."],
  ["What does the Transit Pass include?", "Every episode of every show with no ads, for as long as the pass is active. Episodes you unlocked with coins stay yours after it ends."],
  ["How do I cancel the Transit Pass?", "Bought on the web: from your Influence TV account. Bought in the app: in your Apple ID or Google Play subscriptions."],
  ["Can I use my Influence TV account?", "Yes. It's the same account."],
  ["How do I delete my account?", "In the app, open Me and tap Delete my account. On the web, go to gettransittv.com/delete-account. Your sign-in and profile are removed right away."],
];

export default function SupportPage() {
  return (
    <div className="mx-auto max-w-2xl px-4 py-12">
      <h1 className="font-display text-3xl font-extrabold">Help</h1>
      <dl className="mt-8 space-y-6">
        {QA.map(([q, a]) => (
          <div key={q}>
            <dt className="font-semibold">{q}</dt>
            <dd className="mt-1 text-tt-muted">{a}</dd>
          </div>
        ))}
      </dl>
      <p className="mt-10 text-sm text-tt-muted">
        Still stuck? Email <a href="mailto:support@influencetvnetwork.com" className="font-semibold text-tt-amber">support@influencetvnetwork.com</a>.
      </p>
    </div>
  );
}
