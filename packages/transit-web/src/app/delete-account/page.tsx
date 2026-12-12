import type { Metadata } from "next";

export const metadata: Metadata = { title: "Delete your account" };

// The address Google Play and the App Store show for closing a Transit TV
// account, so it has to name the app and spell out the steps.
const MAIL = "support@influencetvnetwork.com";

export default function DeleteAccountPage() {
  return (
    <div className="mx-auto max-w-2xl px-4 py-12">
      <h1 className="font-display text-3xl font-extrabold">Delete your Transit TV account</h1>
      <p className="mt-4 text-tt-muted">
        Transit TV, made by Guru Boxz Technologies, uses your Influence TV account. Deleting it closes the account for Transit TV and
        Influence TV together.
      </p>

      <h2 className="mt-10 text-xl font-bold">How to delete it</h2>
      <ol className="mt-4 list-decimal space-y-3 pl-5 text-tt-muted">
        <li>
          <strong className="text-tt-ink">In the app:</strong> open Transit TV, tap <strong className="text-tt-ink">Me</strong>, then{" "}
          <strong className="text-tt-ink">Delete my account</strong>, and confirm.
        </li>
        <li>
          <strong className="text-tt-ink">On the web:</strong> sign in at{" "}
          <a href="https://influencetvnetwork.com/delete-account" className="font-semibold text-tt-amber">
            influencetvnetwork.com/delete-account
          </a>{" "}
          with the same email and password, and confirm.
        </li>
        <li>
          <strong className="text-tt-ink">By email:</strong> write to{" "}
          <a href={`mailto:${MAIL}?subject=Delete%20my%20Transit%20TV%20account`} className="font-semibold text-tt-amber">
            {MAIL}
          </a>{" "}
          from the address on your account. We close it within 30 days.
        </li>
      </ol>

      <h2 className="mt-10 text-xl font-bold">What is deleted</h2>
      <ul className="mt-4 list-disc space-y-2 pl-5 text-tt-muted">
        <li>Your sign-in, name, email address, profile picture and password, right away.</li>
        <li>Your coin balance and unlocked episodes.</li>
        <li>My List and Continue Watching are kept only on your phone; deleting the app removes them.</li>
        <li>Your sessions on every device, so you are signed out everywhere.</li>
      </ul>

      <h2 className="mt-10 text-xl font-bold">What is kept, and for how long</h2>
      <ul className="mt-4 list-disc space-y-2 pl-5 text-tt-muted">
        <li>Records of purchases and payments (coin and Transit Pass purchases), for as long as tax and accounting law requires (usually up to 7 years).</li>
        <li>Unused coins are not refunded. An active Transit Pass bought in the app keeps renewing until you cancel it in your Apple ID or Google Play subscriptions.</li>
      </ul>
    </div>
  );
}
